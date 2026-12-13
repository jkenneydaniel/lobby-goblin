import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {containerFixture} from './container-application-fixture.js';
import {selectedApplication} from '../applications/index.js';
import {laravelProbe} from '../applications/laravel/operations.js';

const app = selectedApplication('laravel');
const current = app.imagePolicy.defaultImage;
const previous = current.replace(/lg\.2$/, 'lg.1');
const id = 'deadbeef-0000-4444-aaaa-000000000000';
const failure = {
  uuid: id,
  failed_at: '2026-10-01 12:00:00',
  payload: 'private body',
  exception: 'private trace',
};
const checks = {web: true, worker: true, scheduler: false, completed: true};
const probe = (overrides = {}, now = Date.now()) => ({
  Config: {Image: current + '@sha256:' + 'a'.repeat(64)},
  State: {
    Running: true,
    StartedAt: new Date(now - 20000).toISOString(),
    Health: {
      Status: 'unhealthy',
      Log: [
        {
          End: new Date(now).toISOString(),
          Output: JSON.stringify({
            version: 1,
            boot: 'a'.repeat(32),
            checks: {...checks, extra: 'private'},
            failures: [failure],
            schema: 1,
            ...overrides,
          }),
        },
      ],
    },
  },
});

async function fixture(t) {
  const base = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'laravel-tools-')),
  );
  t.after(() => fs.rm(base, {recursive: true, force: true}));
  const config = app.configuration({
    LARAVEL_ROOT: base,
    LARAVEL_CONTAINER: 'demo',
  });
  for (const dir of [
    config.data,
    config.library,
    config.state,
    config.backupDir,
  ])
    await fs.mkdir(dir, {recursive: true});
  const root = path.dirname(config.data);
  const key = path.join(root, 'instance.key');
  await fs.writeFile(key, Buffer.alloc(32, 1), {mode: 0o640});
  const host = {info: async () => probe()};
  const ctl = await app.createController({
    config,
    host,
    env: {},
    stageMessage: async () => {},
  });
  const read = async (route) => {
    let json;
    await ctl.handle(
      {},
      {
        writeHead: (status) => assert.equal(status, 200),
        end: (body) => {
          json = JSON.parse(body);
        },
      },
      {pathname: '/laravel/' + route},
    );
    return json;
  };
  return {root, config, key, host, ctl, read};
}

test('Laravel projects only fresh role checks and strictly filtered failure metadata', async (t) => {
  const {ctl, read, host} = await fixture(t);
  const lagging = probe();
  lagging.State.Health.Status = 'healthy';
  host.info = async () => lagging;
  const status = await ctl.status();
  assert.equal(status.ready, false);
  assert.deepEqual(status.services[0].checks, checks);
  assert.doesNotMatch(JSON.stringify(status), /deadbeef|private/);
  assert.deepEqual(await read('failures'), {
    available: true,
    failed: [{uuid: id, name: 'Counter increment', at: failure.failed_at}],
  });
  assert.match(JSON.stringify(await read('deployment')), /schema 1 → 1/);
  const stopped = probe();
  stopped.State.Running = false;
  const changed = probe();
  changed.State.StartedAt = new Date(Date.now() + 5000).toISOString();
  const malformed = probe();
  malformed.State.Health.Log[0].Output = 'private';
  for (const info of [
    stopped,
    changed,
    malformed,
    probe({}, Date.now() - 16000),
    probe({version: 2}),
    probe({checks: {web: true}}),
  ])
    assert.equal(laravelProbe(info), null);
  for (const failures of [
    [{...failure, uuid: 'bad'}],
    Array(11).fill(failure),
    null,
  ]) {
    host.info = async () => probe({failures});
    assert.equal((await read('failures')).available, false);
  }
});

test('healthy Docker status requires fresh role checks except on the reviewed legacy image', async (t) => {
  const {ctl, host} = await fixture(t);
  const report = {checks: {...checks, scheduler: true}};
  const info = probe(report);
  host.info = async () => info;
  info.State.Health.Status = 'healthy';
  assert.equal((await ctl.status()).ready, true);
  const log = info.State.Health.Log[0];
  for (const sample of [
    [],
    [{...log, Output: 'malformed'}],
    probe(report, Date.now() - 16000).State.Health.Log,
    probe({checks: {web: true}}).State.Health.Log,
  ]) {
    info.State.Health.Log = sample;
    const status = await ctl.status();
    assert.equal(status.ready, false);
    assert.equal(status.services[0].checks, undefined);
  }
  for (const Image of [previous, previous + '@sha256:' + 'b'.repeat(64)]) {
    info.Config.Image = Image;
    assert.equal((await ctl.status()).ready, true);
  }
  info.State.Health.Status = 'unhealthy';
  assert.equal((await ctl.status()).ready, false);
  info.State.Health.Status = 'healthy';
  info.Config.Image = previous + '@invalid';
  assert.equal((await ctl.status()).ready, false);
});

test('Laravel admin actions are confirmed, write-only and restricted to a stopped reviewed image', async (t) => {
  const {ctl, read, host, root, key} = await fixture(t);
  for (const route of ['deployment', 'environment', 'failures']) {
    assert.deepEqual(app.contract.routes['/laravel/' + route], {GET: 'admin'});
    assert.deepEqual(app.contract.policy.routes['/laravel/' + route], {
      GET: null,
    });
  }
  for (const action of ['rotate-key', 'site-origin', 'retry-tick']) {
    assert.equal(app.contract.actions[action].permission, null);
    assert.throws(() => ctl.validateAction({action, params: {}}), /Confirm/);
    assert.throws(
      () =>
        ctl.validateAction({
          action,
          params: {confirm: true, key: 'client supplied'},
        }),
      /overrides/,
    );
  }
  const rotate = () => ctl.actions['rotate-key']({confirm: true});
  const apply = (origin) => ctl.actions['site-origin']({confirm: true, origin});
  for (const url of [
    'http://example.org',
    'https://example.org/p',
    'https://user@example.org',
    'https://example.org:443',
    'https://example.org\nDEBUG=1',
    'https://127.0.0.1',
    null,
  ])
    await assert.rejects(apply(url), /HTTPS domain/);
  const origin = 'https://public.example.com';
  const original = await fs.readFile(key);
  await assert.rejects(rotate(), /Stop the application/);
  for (const Image of [previous, 'unknown']) {
    host.info = async () => ({Config: {Image}, State: {Running: false}});
    await assert.rejects(apply(origin), /Stop the application/);
  }
  assert.deepEqual(await fs.readdir(root), ['content', 'instance.key']);
  host.info = async () => ({Config: {Image: current}, State: {Running: false}});
  await apply(origin);
  await rotate();
  const fresh = await fs.readFile(key);
  assert.notDeepEqual(fresh, original);
  assert.equal(fresh.length, 32);
  for (const file of [key, path.join(root, 'origin.json')])
    assert.equal((await fs.stat(file)).mode & 0o777, 0o640);
  const settings = JSON.stringify(await read('environment'));
  assert.ok(settings.includes(origin));
  assert.ok(!settings.includes(fresh.toString('base64')));
  await apply('');
  assert.ok(!JSON.stringify(await read('environment')).includes(origin));
  const alias = path.join(root, 'alias');
  await fs.link(key, alias);
  await assert.rejects(rotate(), /original private key/);
  assert.deepEqual(await fs.readFile(alias), fresh);
});

test('retry dispatch rechecks the selected UUID and boot, waits for its receipt and removes the request', async (t) => {
  const {root, host, ctl} = await fixture(t);
  const file = path.join(root, 'retry.json');
  const retry = (uuid) => ctl.actions['retry-tick']({confirm: true, uuid}, {});
  await assert.rejects(retry('all'), /Choose a failed/);
  await assert.rejects(retry(id.replace('dead', 'beef')), /unavailable/);
  let seen = 0;
  host.info = async () => probe({boot: (seen++ ? 'b' : 'a').repeat(32)});
  await assert.rejects(retry(id), /failure changed/);
  await assert.rejects(fs.access(file), {code: 'ENOENT'});
  for (const state of ['queued', 'unavailable', 'uncertain']) {
    host.info = async () => {
      const request = await fs.readFile(file, 'utf8').catch(() => null);
      if (!request) return probe();
      const {expires, boot, uuid, nonce} = JSON.parse(request);
      assert.equal(boot, 'a'.repeat(32));
      assert.equal(uuid, id);
      assert.ok(
        expires > Date.now() / 1000 && expires <= Date.now() / 1000 + 12,
      );
      assert.match(nonce, /^[0-9a-f]{32}$/);
      assert.doesNotMatch(request, /private/);
      return probe({failures: [], receipt: {nonce, state}});
    };
    if (state === 'queued') assert.match(await retry(id), /queued/);
    else
      await assert.rejects(retry(id), /no longer available|outcome is unknown/);
    await assert.rejects(fs.access(file), {code: 'ENOENT'});
  }
});

test('the reviewed predecessor can clone only to the current Laravel release with a compatible schema', async (t) => {
  const {config, host, read, root} = await fixture(t);
  const marker = path.join(config.state, 'application-definition.json');
  const original = {
    id: 'laravel',
    revision: 1,
    sha256: '179543314d492454b80eba4e0fb8db6964cada678af3c7a24a3e284b1afa8892',
  };
  await fs.writeFile(marker, JSON.stringify(original));
  await app.validateInstallation(config);
  for (const extra of [
    {revision: 2},
    {id: 'other'},
    {sha256: '0'.repeat(64)},
  ]) {
    await fs.writeFile(marker, JSON.stringify({...original, ...extra}));
    await assert.rejects(
      app.validateInstallation(config),
      /definition revision/,
    );
  }
  const snapshots = app.managed.snapshots;
  const digest = '@sha256:' + 'f'.repeat(64);
  assert.equal(snapshots.compatible(previous + digest, current + digest), true);
  assert.equal(snapshots.compatible(current, previous), false);
  assert.equal(
    snapshots.compatible(previous.replace('lg.1', 'lg.3'), current),
    false,
  );
  assert.equal(
    snapshots.compatible(
      current + digest,
      current + digest.replaceAll('f', 'e'),
    ),
    false,
  );
  host.info = async () => ({
    Config: {Image: previous},
    State: {Running: false},
  });
  const header = Buffer.alloc(100);
  header.write('SQLite format 3\0');
  const database = path.join(config.data, 'database.sqlite');
  const data = path.join(root, 'target');
  await fs.mkdir(path.join(data, 'content'), {recursive: true});
  await fs.writeFile(path.join(config.data, 'settings.json'), '{}');
  const manifest = {
    image: previous + digest,
    files: [
      {name: 'database.sqlite', size: 100},
      {name: 'settings.json', size: 2},
    ],
  };
  const restore = () => snapshots.restore({root: config.data, data, manifest});
  await assert.rejects(restore(), /schema 1/);
  header.writeUInt32BE(2, 60);
  await fs.writeFile(database, header);
  assert.match(
    JSON.stringify(await read('deployment')),
    /Incompatible SQLite schema 2/,
  );
  await assert.rejects(restore(), /schema 1/);
  header.writeUInt32BE(1, 60);
  await fs.writeFile(database, header);
  assert.match(JSON.stringify(await read('deployment')), /schema 1 → 1/);
  await restore();
  assert.deepEqual(
    await fs.readFile(path.join(data, 'content/database.sqlite')),
    header,
  );
});

test('settings and log readers cannot inspect or operate Laravel deployment controls', async (t) => {
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'laravel-access-')),
  );
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const f = await containerFixture(root, {application: 'laravel'});
  t.after(() => f.close());
  const origin = 'http://127.0.0.1:' + f.web.address().port;
  const login = await fetch(origin + '/api/login', {
    method: 'POST',
    headers: {origin, 'content-type': 'application/json'},
    body: JSON.stringify({
      username: 'Read',
      password: 'container-preview-password',
    }),
  });
  assert.equal(login.status, 200);
  const headers = {
    origin,
    cookie: login.headers.get('set-cookie').split(';')[0],
    'x-csrf-token': (await login.json()).csrf,
    'content-type': 'application/json',
  };
  for (const route of ['environment', 'failures', 'deployment']) {
    const response = await fetch(origin + '/api/laravel/' + route, {headers});
    assert.equal(response.status, 403);
  }
  for (const [action, params] of [
    ['site-origin', {origin: 'https://example.org'}],
    ['retry-tick', {uuid: id}],
    ['rotate-key', {}],
  ]) {
    const response = await fetch(origin + '/api/jobs', {
      method: 'POST',
      headers,
      body: JSON.stringify({action, params: {...params, confirm: true}}),
    });
    assert.equal(response.status, 403);
  }
});
