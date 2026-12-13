import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import {maintenanceWindows} from '../core/maintenance-window.js';
import {contract} from '../applications/rust/contract.js';
import {rustWipes} from '../applications/rust/wipes.js';
import {parseSettings, startSettings} from '../applications/rust/settings.js';

const world = 'proceduralmap.4000.42.123.sav',
  map = 'proceduralmap.4000.42.map',
  blueprints = 'player.blueprints.5.db';
async function fixture(t, running = true) {
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'rust-wipe-test-')),
  );
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const config = {
    data: path.join(root, 'server'),
    identity: 'private',
    instance: 'b'.repeat(32),
    state: path.join(root, 'state'),
  };
  const identity = path.join(config.data, config.identity),
    file = (name) => path.join(identity, name);
  await fs.mkdir(identity, {recursive: true});
  await fs.mkdir(config.state);
  const names = [
    world,
    world + '.1',
    map,
    blueprints,
    blueprints + '-wal',
    'player.identities.5.db',
    'server.cfg',
    'unrelated.map',
  ];
  for (const name of names) await fs.writeFile(file(name), name);
  const active = {
      id: crypto.randomUUID(),
      actor: 'maintenance window',
      action: 'wipe',
    },
    events = [];
  const ctx = {
    config,
    active,
    stageMessage: async () => {},
    backups: {
      create: async (label) => {
        assert.equal(running, false);
        events.push(label);
        return 'before-wipe.tar.gz';
      },
    },
  };
  const ops = {
    owned: async () => ({
      State: {Running: running, ExitCode: 0},
      Id: 'container',
      Image: 'image',
    }),
    stop: async () => {
      events.push('stop');
      running = false;
    },
    start: async () => {
      events.push('start');
      running = true;
    },
    available: async () => true,
  };
  const build = () => rustWipes(ctx, ops);
  const wipes = build();
  const review = async (mode = 'map') =>
    wipes.schedule(await wipes.inspect(mode));
  const run = (params, guard = async () => events.push('guard')) =>
    wipes.execute(params, active, {guard});
  return {
    config,
    ctx,
    ops,
    build,
    wipes,
    review,
    run,
    names,
    file,
    events,
    remaining: async () => new Set(await fs.readdir(identity)),
  };
}

test('reviewed map wipe retires only the save, matching map and rotations after backup and restarts a running server', async (t) => {
  const f = await fixture(t),
    plan = await f.review();
  assert.equal(plan.allowStopped, false);
  await fs.writeFile(f.file(world + '.2'), 'new save rotation');
  await f.run(plan.params);
  assert.deepEqual(f.events, ['guard', 'stop', 'before-wipe', 'start']);
  assert.deepEqual(await f.remaining(), new Set(f.names.slice(3)));
  assert.equal(await f.wipes.pending(), null);
  await fs.writeFile(f.file(world), 'new generation');
  await assert.rejects(f.wipes.schedule(plan.params), /changed/);
});
test('blueprint wipe includes SQLite sidecars only with explicit policy and keeps stopped servers stopped', async (t) => {
  const f = await fixture(t, false),
    plan = await f.review('map-blueprints');
  assert.equal(plan.allowStopped, true);
  await assert.rejects(
    f.wipes.schedule({...plan.params, mode: 'map'}),
    /changed/,
  );
  await f.run(plan.params);
  assert.deepEqual(f.events, ['guard', 'before-wipe']);
  assert.deepEqual(await f.remaining(), new Set(f.names.slice(5)));
});
test('a scheduled wipe fails closed before effect on expiration, ambiguous saves and linked targets', async (t) => {
  const f = await fixture(t),
    plan = await f.review();
  await assert.rejects(
    f.wipes.execute(plan.params, f.ctx.active),
    /maintenance window/,
  );
  await assert.rejects(
    f.run(plan.params, async () => {
      throw Error('expired');
    }),
    /expired/,
  );
  await fs.writeFile(f.file('custom.sav'), 'custom');
  await assert.rejects(f.run(plan.params), /single existing/);
  await fs.unlink(f.file('custom.sav'));
  await fs.symlink(f.file(world), f.file(world + '.2'));
  await assert.rejects(f.run(plan.params), /linked/);
  assert.deepEqual(f.events, []);
});
test('a failed backup or changed world after backup leaves Rust stopped and original files intact', async (t) => {
  const f = await fixture(t),
    plan = await f.review();
  f.ctx.backups.create = async () => {
    throw Error('verification failed');
  };
  await assert.rejects(f.run(plan.params), /verification failed/);
  assert.deepEqual(f.events, ['guard', 'stop']);
  assert.deepEqual(await f.remaining(), new Set(f.names));
  f.ctx.backups.create = async () => {
    await fs.writeFile(f.file('other.sav'), 'unexpected');
    return 'backup.tar.gz';
  };
  await assert.rejects(f.run((await f.review()).params), /single existing/);
  assert.equal(await fs.readFile(f.file(world), 'utf8'), world);
  assert.equal(await f.wipes.pending(), null);
});
test('interrupted moves survive a controller restart, block startup and reject conflicting recovery files', async (t) => {
  const f = await fixture(t),
    plan = await f.review();
  const owned = f.ops.owned;
  f.ops.owned = async () => {
    if (!(await f.remaining()).has(map)) throw Error('interrupted');
    return owned();
  };
  await assert.rejects(
    f.build().execute(plan.params, f.ctx.active, {guard: async () => {}}),
    /interrupted/,
  );
  f.ops.owned = owned;
  const restarted = f.build();
  await assert.rejects(restarted.assertReady(), /Recover/);
  const {id, backup} = await restarted.recovery();
  assert.equal(backup, 'before-wipe.tar.gz');
  await assert.rejects(
    restarted.recover({id: crypto.randomUUID(), confirm: true}),
    /Review/,
  );
  await fs.writeFile(f.file(map), 'different');
  await assert.rejects(restarted.recover({id, confirm: true}), /Preserve both/);
  await fs.unlink(f.file(map));
  await restarted.recover({id, confirm: true});
  await restarted.assertReady();
  assert.deepEqual(await f.remaining(), new Set(f.names));
  assert.equal(await fs.readFile(f.file(map), 'utf8'), map);
  assert.deepEqual(f.events, ['stop', 'before-wipe']);
});
test('start comparisons retain only panel settings and distinguish pending from applied changes', async (t) => {
  const f = await fixture(t),
    history = startSettings(f.config.state);
  const {values} = parseSettings(
    'server.hostname "Earlier"\nrcon.password "secret"',
  );
  const newer = {...values, 'server.hostname': 'New'};
  assert.deepEqual(await history.compare(values), {});
  await history.remember(values);
  assert.match(
    (await history.compare(newer))['server.hostname'],
    /Earlier.*pending/,
  );
  await history.remember(newer);
  assert.match(
    (await startSettings(f.config.state).compare(newer))['server.hostname'],
    /Previous panel start: Earlier/,
  );
  assert.doesNotMatch(
    await fs.readFile(
      path.join(f.config.state, 'rust-start-settings.json'),
      'utf8',
    ),
    /secret|password/,
  );
});

test('blueprint wipes reject ambiguous sidecars, replaced identities and malformed recovery journals', async (t) => {
  const f = await fixture(t);
  await fs.writeFile(f.file('player.blueprints.9.db-wal'), 'unknown WAL');
  await assert.rejects(f.review('map-blueprints'), /orphan/);
  const plan = await f.review('map');
  const identity = path.join(f.config.data, f.config.identity);
  await fs.rename(identity, identity + '.retained');
  await fs.cp(identity + '.retained', identity, {recursive: true});
  await assert.rejects(f.run(plan.params), /changed/);
  await fs.writeFile(path.join(f.config.state, 'rust-wipe.json'), 'null');
  await assert.rejects(f.wipes.assertReady(), /journal/);
  assert.deepEqual(f.events, []);
});

test('maintenance dispatches a reviewed Rust map wipe once and records the result', async (t) => {
  const f = await fixture(t);
  let time = Date.now(), result;
  const {ctx, wipes} = f;
  const game = {
    maintenancePolicy: () => ({players: true, actions: {wipe: wipes.schedule}}),
    validateAction: (body, options) => {
      assert.equal(options.scheduled, true);
      assert.equal(body.action, 'wipe');
    },
    status: async () => ({running: true, ready: true, players: 0}),
    invalidate() {},
  };
  Object.assign(ctx, {
    jobs: [], env: {}, updater: {}, backgroundAvailable: true,
    async runJob(action, params, actor, {requestId, window}) {
      const job = {...ctx.active, action, actor, requestId};
      ctx.jobs.push(job);
      await window.before(job);
      result = await wipes.execute(params, job, window);
      job.state = 'succeeded';
      ctx.active = null;
      return job;
    },
  });
  const windows = maintenanceWindows({game, ctx, module: {id: 'rust', contract}, now: () => time});
  const {params} = await f.review();
  await windows.mutate({
    operation: 'schedule', action: 'wipe', params, confirm: true,
    startAt: new Date(time + 60000).toISOString(), windowMinutes: 15,
    waitEmpty: true, countdown: 0, backup: false,
  }, 'Owner');
  time += 61000;
  await windows.tick();
  await windows.tick();
  assert.equal(ctx.jobs.length, 1);
  assert.match(result, /Rust is ready/);
  assert.deepEqual(f.events, ['stop', 'before-wipe', 'start']);
  assert.equal((await windows.read()).history[0].state, 'succeeded');
});
