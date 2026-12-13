import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  assert,
  existingFile,
  HttpError,
  inside,
  readJSON,
  writeJSON,
} from '../../common.js';
import {readScopedFile} from '../../core/helper-workspace.js';
import {publishJSON, syncDirectory} from '../../core/storage/files.js';
import {zipEntries} from '../../core/archive.js';
import {validateBackup} from './backup.js';
import {installedRuntime, releaseKey, runtimeIdentity} from './runtime.js';

const directories = ['saves', 'config', 'mods'];
const digest = (bytes) =>
  crypto.createHash('sha256').update(bytes).digest('hex');
const conflict = 'The restore target changed. Review the archive again.';
async function identity(dir) {
  const stat = await fs.lstat(dir, {bigint: true}).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!stat) return null;
  assert(
    stat.isDirectory(),
    'Restore paths must be ordinary directories.',
    409,
  );
  return String(stat.dev) + '/' + String(stat.ino);
}

// Store the transaction outside the game mount. Directory identities let us
// reconcile a crash on either side of a rename without guessing or replaying.
export function factorioRestore({
  data,
  state,
  backupDir,
  info,
  control,
  backup,
  ready,
  activeSave,
  prepare,
  stageMessage,
}) {
  const journal = path.join(state, 'factorio-restore.json');
  const workspace = (id) => inside(data, '.panel-restore-' + id);
  async function pending() {
    const plan = await readJSON(journal, null);
    if (plan)
      assert(
        /^[0-9a-f-]{36}$/.test(plan.id) &&
          plan.version === 1 &&
          typeof plan.running === 'boolean' &&
          directories.every((key) => plan.old?.[key] && plan.next?.[key]),
        'Invalid restore record. Preserve the files for review.',
        409,
      );
    return plan;
  }
  async function review(name) {
    assert(
      typeof name === 'string' &&
        name.endsWith('.zip') &&
        path.basename(name) === name,
      'Choose a backup archive.',
    );
    const file = await existingFile(backupDir, name);
    assert(
      (await fs.stat(file)).size <= 512 * 1024 ** 2,
      'Backup exceeds the ZIP size limit.',
    );
    const bytes = await fs.readFile(file);
    const details = validateBackup(bytes);
    const entries = zipEntries(bytes).filter(
      (entry) => !entry.name.endsWith('/'),
    );
    const manifestFile = entries.find((e) => e.name === 'panel-manifest.json');
    const manifest = manifestFile ? JSON.parse(manifestFile.read()) : {};
    assert(
      manifest && typeof manifest === 'object' && !Array.isArray(manifest),
      'Invalid backup manifest.',
    );
    assert(
      entries.every((entry) =>
        entry.name.split('/').every((part) => part && part !== '.'),
      ),
      'Restore paths must be canonical.',
    );
    const server = await info(),
      software = await installedRuntime(data, server);
    assert(
      (!software && !manifest.software) ||
        (software &&
          manifest.software &&
          releaseKey(software) === releaseKey(manifest.software)),
      'Restore requires the matching Factorio release. Check software recovery.',
      409,
    );
    const disk = await fs.statfs(data);
    const worlds = entries.filter(
      (e) => e.name.startsWith('saves/') && e.name.endsWith('.zip'),
    );
    const world =
      manifest.activeSave ||
      (worlds.length === 1 ? worlds[0].name.slice(6) : null);
    assert(
      world &&
        path.basename(world) === world &&
        worlds.some((e) => e.name === 'saves/' + world),
      'This archive has no unambiguous active save.',
      409,
    );
    const target = {
      name,
      world,
      sha256: digest(bytes),
      running: server.State.Running,
      current: await activeSave(),
      runtime: await runtimeIdentity(data, server),
    };
    const settings = JSON.parse(
      entries.find((e) => e.name === 'config/server-settings.json').read(),
    );
    const packaged = entries.filter(
      (e) => e.name.startsWith('mods/') && e.name.endsWith('.zip'),
    );
    const preview = {
      name,
      world,
      current: target.current,
      running: target.running,
      version: software?.softwareVersion || server.Config.Image,
      worlds: details.worlds,
      bytes: details.uncompressedBytes,
      free: disk.bavail * disk.bsize,
      mods: packaged.slice(0, 8).map((e) => e.name.slice(5)),
      modCount: packaged.length,
      settings: Object.fromEntries(
        ['max_players', 'autosave_interval', 'autosave_slots']
          .filter((key) => Number.isInteger(settings?.[key]))
          .map((key) => [key, settings[key]]),
      ),
      configuration: entries.filter((e) => e.name.startsWith('config/')).length,
      review: digest(JSON.stringify(target)),
    };
    return {preview, entries};
  }
  async function stop(clean = true) {
    if ((await info()).State.Running) await control('stop');
    const {State: s} = await info();
    assert(
      s.Running === false &&
        !s.Restarting &&
        (!clean || (!s.OOMKilled && !s.ExitCode)),
      'Cannot verify a clean stop. No further files were moved.',
      409,
    );
  }
  async function rollback(plan) {
    const root = workspace(plan.id);
    assert(
      (await identity(root)) === plan.workspace,
      'Restore workspace changed. Preserve all files.',
      409,
    );
    await stop(false);
    for (const key of directories) {
      const live = path.join(data, key),
        old = path.join(root, 'old-' + key),
        replacement = path.join(root, key);
      const current = await identity(live);
      if (current === plan.old[key]) continue;
      assert(
        (await identity(old)) === plan.old[key] &&
          (current === null || current === plan.next[key]),
        'Cannot confirm original directory ownership. Review the retained files.',
        409,
      );
      if (current) {
        assert(
          !(await identity(replacement)),
          'Replacement directory is occupied.',
          409,
        );
        await fs.rename(live, replacement);
      }
      await fs.rename(old, live);
    }
    await syncDirectory(root);
    await syncDirectory(data);
    if (plan.running) {
      await control('start');
      await ready();
      if (plan.previous)
        assert(
          (await activeSave()) === plan.previous,
          'Previous world readiness is unconfirmed.',
          409,
        );
    }
    await fs.unlink(journal);
  }
  async function run(params, job) {
    assert(params.confirm === true, 'Confirm the backup restore first.');
    const interrupted = await pending();
    if (interrupted) {
      assert(
        params.rollback === interrupted.id && params.name === interrupted.name,
        'Recover the previous restore in Backups first.',
        409,
      );
      await rollback(interrupted);
      return interrupted.running
        ? 'Previous data restored and server readiness verified.'
        : 'Previous data restored. Server remains stopped.';
    }
    assert(!params.rollback, conflict, 409);
    const {preview, entries} = await review(params.name);
    assert(params.review === preview.review, conflict, 409);
    assert(
      preview.free > preview.bytes,
      'Insufficient free space to stage a restore.',
      409,
    );
    const id = crypto.randomUUID(),
      root = workspace(id);
    await fs.mkdir(root, {mode: 0o700});
    const plan = {
      version: 1,
      id,
      name: params.name,
      running: preview.running,
      previous: preview.current,
      old: {},
      next: {},
      workspace: await identity(root),
    };
    try {
      for (const key of directories) {
        plan.old[key] = await identity(path.join(data, key));
        assert(plan.old[key], 'A required game directory is missing.', 409);
        const dir = path.join(root, key);
        await fs.mkdir(dir);
        plan.next[key] = await identity(dir);
      }
      for (const entry of entries) {
        if (
          [
            'panel-manifest.json',
            'config/rconpw',
            'config/server-id.json',
          ].includes(entry.name)
        )
          continue;
        const target = inside(root, entry.name);
        await fs.mkdir(path.dirname(target), {recursive: true});
        await fs.writeFile(target, entry.read(), {flag: 'wx'});
      }
      // A retained server may have been rebound since the backup was taken.
      // Its current management identity must survive a world restore.
      for (const key of ['config/rconpw', 'config/server-id.json']) {
        const source = await readScopedFile(data, key, 65536).catch((error) => {
          if (error.code !== 'ENOENT') throw error;
          return null;
        });
        if (source)
          await fs.writeFile(inside(root, key), source.bytes, {
            mode: 0o600,
            flag: 'wx',
          });
      }
      await fs.utimes(
        inside(path.join(root, 'saves'), preview.world),
        new Date(),
        new Date(),
      );
      await stageMessage(job, 'Saving the current state before restoring…');
      assert((await info()).State.Running === plan.running, conflict, 409);
      await syncDirectory(root);
      await syncDirectory(data);
      await fs.mkdir(state, {recursive: true, mode: 0o700});
      await prepare();
      // Never replace a concurrent recovery record. The publish may have
      // succeeded even if flushing the state directory reports an error.
      await publishJSON(journal, plan);
    } catch (error) {
      if ((await pending())?.id !== id && (await identity(root)) === plan.workspace)
        await fs.rm(root, {recursive: true, force: true});
      throw error;
    }
    try {
      await stop();
      plan.backup = await backup('before-backup-restore', {save: false});
      await writeJSON(journal, plan);
      await syncDirectory(state);
      for (const key of directories) {
        const live = path.join(data, key),
          next = path.join(root, key);
        assert(
          (await identity(live)) === plan.old[key] &&
            (await identity(next)) === plan.next[key],
          conflict,
          409,
        );
        await fs.rename(live, path.join(root, 'old-' + key));
        await fs.rename(next, live);
      }
      await syncDirectory(root);
      await syncDirectory(data);
      await control('start');
      await ready();
      assert(
        (await activeSave()) === preview.world,
        'The reviewed save did not load.',
        409,
      );
      await fs.unlink(journal);
      return (
        'Backup restored and server readiness verified. Previous backup: ' +
        plan.backup
      );
    } catch (error) {
      try {
        await rollback(plan);
      } catch (cause) {
        throw Object.assign(
          new HttpError(
            409,
            'Restore recovery incomplete. Preserve the files and review Backups before continuing.',
          ),
          {cause},
        );
      }
      throw Object.assign(
        new HttpError(
          409,
          plan.running
            ? 'Restore failed. Previous data restored and server readiness verified.'
            : 'Restore failed. Previous data restored and server kept stopped.',
        ),
        {cause: error},
      );
    }
  }
  return {pending, review, run};
}
