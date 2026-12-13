import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {makeZip} from '../core/archive.js';
import {factorioRestore} from '../applications/factorio/restore.js';
import {attentionReader} from '../core/attention.js';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'restore-fixture-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const data = path.join(root, 'data'),
    state = path.join(root, 'state'),
    backupDir = path.join(root, 'archives');
  const game = {running: true, actions: []},
    name = 'snapshot.zip';
  for (const key of ['saves', 'config', 'mods']) {
    await fs.mkdir(path.join(data, key), {recursive: true});
    await fs.writeFile(path.join(data, key, 'original'), key);
  }
  await fs.mkdir(backupDir);
  const store = async (version) =>
    fs.writeFile(
      path.join(backupDir, name),
      makeZip([
        {
          name: 'saves/W.zip',
          data: makeZip([{name: 'w/level.dat', data: Buffer.from(version)}]),
        },
        {name: 'mods/mod-list.json', data: Buffer.from('{}')},
        {name: 'config/server-settings.json', data: Buffer.from('{}')},
      ]),
    );
  await store('world-a');
  const dependencies = {
    state,
    data,
    backupDir,
    activeSave: async () => 'current.zip',
    info: async () => ({
      Config: {Image: 'test'},
      State: {Running: game.running},
    }),
    control: async (action) => {
      game.actions.push(action);
      game.running = action === 'start';
    },
    ready: async () => {},
    backup: async () => 'safety.zip',
    prepare: async () => {},
    stageMessage: async () => {},
  };
  const {preview} = await factorioRestore(dependencies).review(name);
  const params = {name, confirm: true, review: preview.review};
  const verifyOriginal = async () => {
    for (const key of ['saves', 'config', 'mods'])
      assert.equal(
        await fs.readFile(path.join(data, key, 'original'), 'utf8'),
        key,
      );
  };
  return {game, data, store, dependencies, params, verifyOriginal};
}

test('archive digest and live state bind review before downtime', async (t) => {
  const {game, store, dependencies, params} = await fixture(t);
  const restores = factorioRestore(dependencies);
  game.running = false;
  await assert.rejects(restores.run(params), /target changed/);
  game.running = true;
  await store('world-b');
  await assert.rejects(restores.run(params), /target changed/);
  assert.deepEqual(game.actions, []);
  assert.equal(await restores.pending(), null);
});

test('recovery cannot report success or release its record before previous server is ready', async (t) => {
  const {dependencies, game, params, verifyOriginal} = await fixture(t);
  const controller = factorioRestore({
    ...dependencies,
    ready: async () => {
      throw Error('unavailable');
    },
  });
  await assert.rejects(controller.run(params), /recovery incomplete/);
  await verifyOriginal();
  const next = factorioRestore(dependencies);
  const pending = await next.pending();
  assert.equal(pending.backup, 'safety.zip');
  await assert.rejects(
    next.run({...params, rollback: 'stale'}),
    /Recover the previous/,
  );
  assert.match(
    await next.run({...params, rollback: pending.id}),
    /readiness verified/,
  );
  assert.equal(await next.pending(), null);
  assert.equal(game.running, true);
  await assert.rejects(
    next.run({...params, rollback: pending.id}),
    /target changed/,
  );
});

test('failed preparation leaves a running server untouched and creates no recovery hold', async (t) => {
  const {dependencies, game, params, verifyOriginal} = await fixture(t);
  const controller = factorioRestore({
    ...dependencies,
    prepare: async () => {
      throw Error('before stop');
    },
  });
  await assert.rejects(controller.run(params), /before stop/);
  await verifyOriginal();
  assert.deepEqual(game.actions, []);
  assert.equal(await controller.pending(), null);
});

test('a fresh controller reconciles both sides of an interrupted directory swap without replay', async (t) => {
  const {dependencies, game, params, data, verifyOriginal} = await fixture(t);
  let pending;
  let notify;
  const checkpoint = new Promise((resolve) => (notify = resolve));
  const controller2 = factorioRestore({
    ...dependencies,
    backup: async () => {
      pending = await controller2.pending();
      const root = path.join(data, '.panel-restore-' + pending.id);
      await fs.rename(path.join(data, 'saves'), path.join(root, 'old-saves'));
      await fs.rename(path.join(root, 'saves'), path.join(data, 'saves'));
      await fs.rename(path.join(data, 'config'), path.join(root, 'old-config'));
      notify();
      return new Promise(() => {});
    },
  });
  await Promise.race([controller2.run(params), checkpoint]);
  const next = factorioRestore(dependencies);
  assert.deepEqual(game.actions, ['stop']);
  await next.run({...params, rollback: pending.id});
  await verifyOriginal();
  assert.deepEqual(game.actions, ['stop', 'start']);
  assert.equal(await next.pending(), null);
});

test('attention reuses archive observations and clears consecutive failed starts after success', async () => {
  const jobs = Array.from({length: 2}, (_, i) => ({
    id: i,
    started: new Date().toISOString(),
    state: 'failed',
    action: 'start',
  }));
  let requests = 0;
  const read = attentionReader({
    getJobs: () => jobs,
    getSchedule: () => ({enabled: true, hours: 1}),
    game: {},
    updater: {},
    operations: {blocked: true},
    backups: {
      list: async () => {
        requests++;
        return [];
      },
      health: async () => ({
        overdue: true,
        invalid: true,
        lastAttempt: {state: 'failed', message: 'private'},
        storage: {freeBytes: 100},
      }),
    },
  });
  const [result] = await Promise.all([read({}), read({})]);
  assert.equal(requests, 1);
  assert.equal(result.repeatedStarts, true);
  assert.equal(result.storageLow, true);
  assert.equal(result.backupFailed, true);
  assert.equal(result.recoveryRequired, true);
  assert.ok(Object.values(result).every((value) => typeof value === 'boolean'));
  jobs.unshift({id: 2, state: 'succeeded', action: 'restart'});
  assert.equal((await read({})).repeatedStarts, false);
  assert.equal(requests, 2);
});
