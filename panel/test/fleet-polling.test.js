import test from 'node:test';
import assert from 'node:assert/strict';
import {pollEvery} from '../public/client.js';
import {createFleetModel} from '../public/fleet/model.js';
import {fleetAttention} from '../public/fleet/attention.js';
import {measure} from './fleet-polling-benchmark.mjs';

function fixture(t, role = 'admin') {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const calls = [],
    readings = [],
    user = {role};
  const status = {running: true, ready: true, attention: {backupFailed: true}};
  const host = {id: 'h', name: 'Home', local: true, connected: true};
  const state = {read: () => status, jobs: []};
  const model = createFleetModel({
    getSession: () => user,
    includeWorkflows: true,
    request: async (route) => {
      calls.push(route);
      if (route === '/assigned-servers') return {servers: []};
      if (route === '/hosts') return {hosts: [host]};
      if (route === '/servers')
        return {
          servers: [
            {name: 'World', game: 'factorio', state: 'installed', id: 'one'},
          ],
        };
      if (route === '/snapshots')
        return {snapshots: [{id: state.snapshot || 'copy'}]};
      if (route.startsWith('/jobs?')) return {jobs: state.jobs, active: null};
      throw Error(route);
    },
    fetchStatus: async (url) => {
      readings.push(url);
      return state.read();
    },
  });
  const poll = (ms = 5000, visible = true, options = {}) => {
    now += ms;
    return model.refresh({
      library: false,
      visible: new Set(visible ? ['h:one'] : []),
      ...options,
    });
  };
  return {model, readings, calls, status, state, host, poll};
}

test('fleet timer prioritizes current rows, retains scoped attention, slows confirmed stops and refreshes on demand', async (t) => {
  const {model, readings, calls, status, state, poll} = fixture(t);
  await model.refresh();
  assert.deepEqual(readings, ['/servers/one/api/status?attention=1']);
  state.read = () => ({ready: true, running: true});
  await poll(5000, false);
  await poll(20000, false);
  assert.equal(readings.length, 1);
  await poll(5000, false);
  assert.equal(readings.at(-1), '/servers/one/api/status');
  assert.equal(model.snapshot.live.get('h:one').attention.backupFailed, true);
  assert.equal(calls.filter((route) => route === '/snapshots').length, 1);
  assert.equal(model.snapshot.snapshots.length, 1);
  state.read = () => ({
    ...status,
    state: 'exited',
    ready: false,
    running: false,
  });
  await poll();
  await poll();
  const reads = readings.length;
  await poll(55000);
  assert.equal(readings.length, reads);
  await poll();
  assert.equal(readings.length, reads + 1);
  assert.match(readings.at(-1), /attention=1/);
  await model.refresh();
  assert.equal(readings.length, reads + 2);
  assert.equal(calls.filter((route) => route === '/snapshots').length, 2);
  assert.equal(calls.filter((route) => route.startsWith('/jobs?')).length, 9);
});

test('viewer gets no additional attention requests and a failed status does not appear healthy', async (t) => {
  const {model, readings, state, poll} = fixture(t, 'viewer');
  await model.refresh();
  assert.deepEqual(readings, ['/servers/one/api/status']);
  assert.equal(fleetAttention(model.snapshot, false), '');
  state.read = () => null;
  await poll();
  assert.equal(model.snapshot.unreachable.has('h:one'), true);
  assert.equal(model.snapshot.live.size, 0);
  model.reset();
  assert.equal(model.snapshot.unreachable.size, 0);
});

test('a slow status request does not delay job settlement or resurrect a reading after reconnect', async (t) => {
  const {model, readings, calls, host, state, poll} = fixture(t);
  const blocked = Promise.withResolvers();
  state.read = () => blocked.promise;
  await model.refresh({waitForStatus: false});
  let completed = '';
  model.trackJob('h', 'publish', (job) => {
    completed = job.id;
  });
  state.jobs = [{id: 'publish', state: 'succeeded'}];
  await poll(2500, true, {waitForStatus: false});
  assert.equal(completed, 'publish');
  assert.equal(model.tracking, false);
  assert.equal(calls.filter((route) => route === '/snapshots').length, 2);
  host.connected = false;
  await poll(5000, true, {waitForStatus: false});
  assert.match(fleetAttention(model.snapshot, true), /Host unavailable/);
  host.connected = true;
  await poll(5000, true, {waitForStatus: false});
  assert.equal(readings.length, 1);
  blocked.resolve({running: true, ready: true});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(model.snapshot.live.size, 0);
  state.read = () => null;
  await poll();
  assert.match(fleetAttention(model.snapshot, true), /Status unavailable/);
  state.read = () => ({ready: true});
  await poll();
  assert.equal(fleetAttention(model.snapshot, true), '');
});

test('attention uses scoped links, merges backup concerns and excludes untrusted diagnostics and limited accounts', async (t) => {
  const {model, status} = fixture(t);
  Object.assign(status.attention, {
    storageLow: true,
    backupUnknown: true,
    backupInvalid: true,
    updatePending: true,
    repeatedStarts: true,
    recoveryRequired: true,
    error: 'Private detail',
  });
  await model.refresh();
  const snapshot = model.snapshot;
  Object.assign(snapshot.servers[0], {
    name: '<crew>',
    updates: {target: 'settings/updates'},
  });
  const html = fleetAttention(snapshot, true);
  assert.match(html, /&lt;crew&gt;/);
  for (const section of ['logs', 'operations', 'settings/updates', 'backups'])
    assert.ok(html.includes('/servers/one/#' + section));
  assert.equal(html.match(/#backups/g).length, 1);
  assert.match(html, /Backup status unavailable/);
  assert.match(html, /Low storage/);
  status.attention = {backupMissing: true};
  const missing = fleetAttention(snapshot, true);
  assert.match(missing, /No backups yet/);
  assert.doesNotMatch(missing, /Backup overdue/);
  assert.doesNotMatch(html, /<crew>|Private detail/);
  assert.equal(fleetAttention(snapshot, false), '');
  assert.equal(fleetAttention({...snapshot, assigned: true}, true), '');
});

test('10, 50 and 100-server synthetic fleets reduce request volume while retaining every host and job refresh', async (t) => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  for (const size of [10, 50, 100]) {
    const advance = (ms) => {
      now += ms;
    };
    const before = await measure(size, false, advance);
    const after = await measure(size, true, advance);
    assert.equal(before.status, size * 61);
    assert.equal(after.inventory, before.inventory);
    assert.equal(after.jobs, before.jobs);
    assert.equal(after.snapshots, 1);
    assert.equal(after.peak, 4);
    assert.ok(after.status < before.status);
  }
});

test('an assigned user makes only the scoped inventory request on every poll', async (t) => {
  const {model, calls, readings, poll} = fixture(t, 'member');
  await model.refresh();
  await poll();
  assert.deepEqual(calls, ['/assigned-servers', '/assigned-servers']);
  assert.deepEqual(readings, []);
  assert.equal(fleetAttention(model.snapshot, true), '');
});

test('a library mount during a lightweight poll still reads the latest manifests', async (t) => {
  const {model, state, calls, poll} = fixture(t);
  await model.refresh();
  state.snapshot = 'fresh';
  await Promise.all([poll(), model.refresh({waitForStatus: false})]);
  assert.equal(model.snapshot.snapshots[0].id, 'fresh');
  assert.equal(calls.filter((path) => path === '/snapshots').length, 2);
});

test('adaptive polling accelerates work, backs off when hidden and never overlaps', async (t) => {
  t.mock.timers.enable({apis: ['setInterval', 'Date']});
  const idle = 5000,
    busy = 2500,
    hidden = 30000;
  let delay = idle,
    calls = 0;
  const blocked = Promise.withResolvers();
  const timer = pollEvery(
    () => {
      calls++;
      if (calls === 2) return blocked.promise;
    },
    2500,
    () => delay,
  );
  async function tick(ms) {
    t.mock.timers.tick(ms);
    await Promise.resolve();
  }
  await tick(2500);
  assert.equal(calls, 0);
  await tick(2500);
  assert.equal(calls, 1);
  delay = busy;
  await tick(2500);
  assert.equal(calls, 2);
  await tick(5000);
  assert.equal(calls, 2);
  blocked.resolve();
  await Promise.resolve();
  delay = hidden;
  await tick(22500);
  assert.equal(calls, 2);
  await tick(2500);
  assert.equal(calls, 3);
  clearInterval(timer);
});
