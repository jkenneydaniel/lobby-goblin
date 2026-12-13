import {randomBytes} from 'node:crypto';
import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {assert, sleep} from '../../common.js';
import {action} from '../../core/game-contract.js';
import {imageMatch} from '../../core/image-policy.js';
import {
  parseStorageJSON,
  regularFile,
  syncDirectory,
} from '../../core/storage/files.js';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const roleNames = ['web', 'worker', 'scheduler', 'completed'];
const token = /^[a-f0-9]{32}$/;
const row = (label, value) => ({label, value});

// Docker retains old probe text on a stopped container. Reject old boots,
// stale samples, malformed JSON and arbitrary log output at this boundary.
export function laravelProbe(info, now = Date.now()) {
  const state = info.State,
    logs = state?.Health?.Log;
  const sample = Array.isArray(logs) && logs.at(-1);
  if (
    state?.Running !== true ||
    state.Restarting ||
    state.Paused ||
    state.Dead ||
    !sample ||
    typeof sample.Output !== 'string' ||
    sample.Output.length > 4096
  )
    return null;
  const end = Date.parse(sample.End);
  if (!(
    end >= Date.parse(state.StartedAt) &&
    end <= now + 2000 &&
    now - end <= 15000
  ))
    return null;
  let report;
  try {
    report = JSON.parse(sample.Output);
  } catch {
    return null;
  }
  if (
    report?.version !== 1 ||
    typeof report.boot !== 'string' ||
    !token.test(report.boot) ||
    !roleNames.every((key) => typeof report.checks?.[key] === 'boolean')
  )
    return null;
  const failures = report.failures;
  return {
    boot: report.boot,
    checks: Object.fromEntries(
      roleNames.map((key) => [key, report.checks[key]]),
    ),
    failed:
      Array.isArray(failures) &&
      failures.length <= 10 &&
      failures.every(
        (item) =>
          typeof item?.uuid === 'string' &&
          uuid.test(item.uuid) &&
          typeof item.failed_at === 'string' &&
          /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(item.failed_at),
      )
        ? failures.map((item) => ({
            name: 'Counter increment',
            uuid: item.uuid,
            at: item.failed_at,
          }))
        : null,
    schema: Number.isInteger(report.schema) ? report.schema : null,
    receipt:
      typeof report.receipt?.nonce === 'string' &&
      token.test(report.receipt.nonce) &&
      ['queued', 'unavailable', 'uncertain'].includes(report.receipt.state)
        ? {nonce: report.receipt.nonce, state: report.receipt.state}
        : null,
  };
}

function checkedOrigin(value) {
  assert(
    typeof value === 'string' &&
      value.length <= 253 &&
      (value === '' ||
        /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(
          value,
        )),
    'Enter a lowercase HTTPS domain without credentials, port or path, or leave it empty.',
  );
  return value;
}

function validate({action, params}) {
  const fields = {
    'rotate-key': [],
    'site-origin': ['origin'],
    'retry-tick': ['uuid'],
  }[action];
  assert(
    params?.confirm === true &&
      fields &&
      Object.keys(params).every(
        (key) => key === 'confirm' || fields.includes(key),
      ),
    'Confirm the Laravel operation without overrides.',
  );
  if (action === 'site-origin') checkedOrigin(params.origin);
  if (action === 'retry-tick')
    assert(
      typeof params.uuid === 'string' && uuid.test(params.uuid),
      'Choose a failed job.',
    );
}

// The parent directory is controller-owned and read-only for the app. Never
// write to the writable content tree traversed for backups and clones.
async function publish(file, bytes, check) {
  const temporary = file + '.' + randomBytes(16).toString('hex') + '.tmp';
  const handle = await fs.open(temporary, 'wx', 0o600);
  try {
    await handle.writeFile(bytes);
    await check();
    await handle.chmod(0o640);
    await handle.sync();
    await handle.close();
    await fs.rename(temporary, file);
    await syncDirectory(path.dirname(file));
  } finally {
    await handle.close();
    await fs.unlink(temporary).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

// Inspect the fixed SQLite header only on stopped installations and staged
// snapshots. Never load an application database into the privileged panel.
async function schemaVersion(data) {
  const file = path.join(data, 'database.sqlite');
  const status = await fs.lstat(file).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!status?.isFile() || status.nlink !== 1 || status.size < 100) return null;
  const handle = await fs.open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const opened = await handle.stat();
    if (
      !opened.isFile() ||
      opened.ino !== status.ino ||
      opened.dev !== status.dev
    )
      return null;
    const bytes = Buffer.alloc(100);
    if (
      (await handle.read(bytes, 0, bytes.length, 0)).bytesRead !==
        bytes.length ||
      bytes.toString('latin1', 0, 16) !== 'SQLite format 3\0'
    )
      return null;
    return bytes.readUInt32BE(60);
  } finally {
    await handle.close();
  }
}

function create(ctx, definition) {
  const root = path.dirname(ctx.config.data);
  const keyFile = path.join(root, 'instance.key'),
    originFile = path.join(root, 'origin.json');
  const retryFile = path.join(root, 'retry.json');
  const policy = definition.services[0].configuration.imagePolicy;
  const image = (info) =>
    imageMatch(policy, info.Config?.Image) ? info.Config.Image : null;
  async function keyPresent() {
    const stat = await fs.lstat(keyFile);
    assert(
      stat.isFile() && stat.size === 32 && stat.nlink === 1,
      'Review the original private key before making changes.',
      409,
    );
  }
  async function writable() {
    const info = await ctx.host.info();
    assert(
      info.State?.Running === false &&
        !info.State.Restarting &&
        !info.State.Paused &&
        image(info)?.split('@')[0] === policy.defaultImage,
      'Stop the application on the current reviewed image before changing its private configuration.',
      409,
    );
    await keyPresent();
  }
  async function origin() {
    const buffer = await regularFile(originFile, {max: 512, optional: true});
    if (!buffer) return '';
    return checkedOrigin(parseStorageJSON(buffer)?.origin);
  }
  async function retry(params, job) {
    validate({action: 'retry-tick', params});
    const read = async () => {
      const info = await ctx.host.info();
      return image(info)?.split('@')[0] === policy.defaultImage
        ? laravelProbe(info)
        : null;
    };
    const snapshot = await read();
    const eligible = (report) =>
      report?.checks.worker &&
      report.failed?.some((item) => item.uuid === params.uuid);
    assert(
      eligible(snapshot),
      'The worker or selected failure is unavailable. Refresh failed jobs.',
      409,
    );
    const nonce = randomBytes(16).toString('hex');
    await ctx.stageMessage(
      job,
      'Waiting for the Laravel worker to accept the selected job…',
    );
    await publish(
      retryFile,
      JSON.stringify({
        nonce,
        uuid: params.uuid,
        boot: snapshot.boot,
        expires: Math.floor(Date.now() / 1000) + 12,
      }),
      async () => {
        const current = await read();
        assert(
          eligible(current) && current.boot === snapshot.boot,
          'Worker or failure changed. Refresh failed jobs.',
          409,
        );
      },
    );
    try {
      for (let attempt = 0; attempt < 16; attempt++) {
        const report = await read();
        if (report && report.boot !== snapshot.boot) break;
        if (report?.receipt?.nonce === nonce) {
          if (report.receipt.state === 'queued')
            return 'A fresh counter increment was queued.';
          if (report.receipt.state === 'unavailable')
            assert(false, 'This failure is no longer available.', 409);
          break;
        }
        await sleep(1000);
      }
      assert(
        false,
        'The queue outcome is unknown. Inspect failed jobs before another attempt.',
        409,
      );
    } finally {
      await fs.unlink(retryFile);
    }
  }
  return {
    validate,
    actions: {
      'retry-tick': retry,
      'site-origin': async (params) => {
        validate({action: 'site-origin', params});
        await publish(
          originFile,
          JSON.stringify({origin: params.origin}),
          writable,
        );
        return 'The Laravel application URL will apply on next start.';
      },
      'rotate-key': async (params) => {
        validate({action: 'rotate-key', params});
        await publish(keyFile, randomBytes(32), writable);
        return 'A new private instance key will apply on next start.';
      },
    },
    async read(route) {
      const info = await ctx.host.info();
      const installed = image(info);
      if (route === '/laravel/failures') {
        const report =
          installed?.split('@')[0] === policy.defaultImage
            ? laravelProbe(info)
            : null;
        if (!report?.checks.worker || !report.failed)
          return {
            available: false,
            failed: [],
            message:
              'Start the current image and wait for the worker and queue checks.',
          };
        return {available: true, failed: report.failed};
      }
      if (route === '/laravel/environment') {
        await keyPresent();
        return {
          settings: [
            row(
              'Application key',
              'Present · excluded from backups and clones',
            ),
            row('HTTPS origin', (await origin()) || 'Default · no override'),
            row(
              'Changes',
              installed?.split('@')[0] === policy.defaultImage
                ? 'Stop the site before editing.'
                : 'Requires the current image. See Deployment.',
            ),
          ],
        };
      }
      const current = installed?.split('@')[0] === policy.defaultImage;
      const schema =
        info.State?.Running === false
          ? await schemaVersion(ctx.config.data)
          : laravelProbe(info)?.schema;
      const preview = !installed
        ? 'Unknown image · compatibility unconfirmed.'
        : schema == null
          ? 'Schema not verified. Stop the initialized site to inspect the SQLite header.'
          : schema === 1
            ? 'SQLite schema 1 → 1 · no migrations. Startup verifies integrity before serving.'
            : 'Incompatible SQLite schema ' +
              schema +
              '. Preserve this installation and inspect the source.';
      return {
        checks: [
          row('Installed image', installed || 'Unknown · check host inventory'),
          row('Reviewed target', policy.defaultImage),
          row('Migration preview', preview),
          row(
            'Recovery point',
            'Stop the site and publish a snapshot in Servers to copy SQLite, application files and public settings.',
          ),
          row(
            current ? 'Restore a copy' : 'Stage upgrade',
            'In Library, create a separate instance from the snapshot. Check its web, worker and scheduler health before switching traffic.',
          ),
          row(
            'Cutover',
            'Reapply the HTTPS origin and switch your proxy only after checking the copy. Clones have a fresh application key.',
          ),
          row(
            'Rollback',
            'Stop the copy, start the retained original and point traffic back. Changes made after cutover stay on the copy.',
          ),
        ],
      };
    },
  };
}

export const laravelTools = {
  endpoints: [
    '/laravel/deployment',
    '/laravel/environment',
    '/laravel/failures',
  ],
  actions: {
    'retry-tick': action('Retry scheduled job', true),
    'site-origin': action('Apply HTTPS origin', true),
    'rotate-key': action('Rotate instance key', true),
  },
  create,
  checks: (info) => laravelProbe(info)?.checks,
  // Only the reviewed lg.1 predecessor predates structured health reports.
  dockerHealthOnly(info, policy) {
    const image = imageMatch(policy, info.Config?.Image);
    return !!image && this.previousImages(policy).includes(image[0]);
  },
  // Revision 1 and 2 use the same data layout and SQLite schema. Retire this
  // exception when lg.1 is no longer a supported retained recovery source.
  predecessors: [
    {
      revision: 1,
      sha256:
        '179543314d492454b80eba4e0fb8db6964cada678af3c7a24a3e284b1afa8892',
      target:
        '91fff26970404392949e1749f56f8e5f4384c9014e106a7773431b0188343cf4',
    },
  ],
  previousImages: (policy) =>
    policy.defaultImage === 'ghcr.io/jkenneydaniel/laravel:13.46.0-lg.2'
      ? ['ghcr.io/jkenneydaniel/laravel:13.46.0-lg.1']
      : [],
  async verifyUpgrade(root) {
    assert(
      (await schemaVersion(root)) === 1,
      'Expected a Laravel schema 1 database before upgrading a snapshot.',
      409,
    );
  },
};
