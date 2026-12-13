import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import {createMetricsHistory} from '../core/metrics-history.js';
import {normalizeStatus} from '../core/game-contract.js';

const minute = 60_000;
const day = 1440 * minute;
const ready = (cpu = 2) =>
  normalizeStatus(
    {id: 'factorio'},
    {
      cpu,
      memory: 0,
      fps: 60,
      ready: true,
      players: ['Private player'],
      activeJob: {actor: 'Private owner'},
    },
  );
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'metrics-history-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  let at = Date.parse('2026-12-01T12:00:00Z'),
    calls = 0;
  const jobs = [];
  const now = () => at;
  return {
    jobs,
    now,
    file: path.join(root, 'metrics-history.json'),
    next: (ms) => (at += ms),
    calls: () => calls,
    open: (
      sample = async () => {
        calls++;
        return ready();
      },
    ) => createMetricsHistory(root, {now, getJobs: () => jobs, sample}),
  };
}

test('controller history keeps peak readings per bucket and anonymous markers across restart', async (t) => {
  const f = await fixture(t);
  const h = await f.open();
  h.observe(ready(0));
  f.next(5000);
  h.observe(ready(8));
  h.observe(ready(4));
  f.jobs.push({
    state: 'failed',
    actor: 'Private owner',
    message: 'secret',
    action: 'backup',
    finished: new Date(f.now()).toISOString(),
  });
  f.next(minute);
  h.observe({...ready(2), ready: false, memory: 17});
  f.jobs.push({
    state: 'succeeded',
    action: 'restart',
    finished: new Date(f.now()).toISOString(),
  });
  await h.tick();
  assert.equal(f.calls(), 0);
  const loaded = await f.open();
  for (const range of ['1h', '24h', '7d']) {
    const result = loaded.read(range);
    assert.deepEqual(result, h.read(range));
    assert.deepEqual(result.markers, [
      [f.now() - minute, 'failure'],
      [f.now(), 'restart'],
    ]);
    assert.equal(result.samples.length, range === '1h' ? 2 : 1);
    assert.equal(result.samples[0].cpu, 8);
    assert.equal(result.samples[0].players, 1);
    assert.equal(result.samples[0].memory, range === '1h' ? 0 : 17);
  }
  assert.equal(loaded.read('1h').samples[1].players, null);
  assert.equal(loaded.read('1h').samples[1].fps, null);
  assert.doesNotMatch(
    await fs.readFile(f.file, 'utf8'),
    /Private|secret|backup/,
  );
  assert.throws(() => loaded.read('__proto__'), /history range/);
});

test('history coalesces background reads, throttles persistence and leaves gaps on failed probes', async (t) => {
  const f = await fixture(t);
  let finish,
    calls = 0;
  const h = await f.open(async () => {
    calls++;
    if (calls === 2) throw new Error('offline');
    return new Promise((resolve) => (finish = resolve));
  });
  const first = h.tick();
  await h.tick();
  assert.equal(calls, 1);
  await assert.rejects(
    h.configure({days: 0, previousDays: 7, confirm: true}),
    /busy/,
  );
  finish(ready());
  await first;
  const file = await fs.readFile(f.file, 'utf8');
  f.next(minute);
  await h.tick();
  f.next(minute);
  h.observe(ready(10));
  await h.tick();
  assert.equal(await fs.readFile(f.file, 'utf8'), file);
  assert.deepEqual(
    h.read('1h').samples.map((row) => row.cpu),
    [2, 10],
  );
  f.next(3 * minute);
  h.observe(ready(20));
  await h.tick();
  assert.notEqual(await fs.readFile(f.file, 'utf8'), file);
});

test('background probe time does not suppress the next scheduled reading', async (t) => {
  const f = await fixture(t);
  const h = await f.open(async () => {
    f.next(100);
    return ready();
  });
  await h.tick();
  f.next(minute - 100);
  await h.tick();
  assert.equal(h.read('1h').samples.length, 2);
});

test('7-day history stays bounded and retention changes prune older readings and job markers permanently', async (t) => {
  const f = await fixture(t);
  let h = await f.open();
  f.jobs.push({
    state: 'interrupted',
    actor: 'Private owner',
    finished: new Date(f.now()).toISOString(),
  });
  for (let i = 0; i < 7 * 1440; i++) {
    h.observe(ready(i));
    f.next(minute);
  }
  h.observe(ready(99));
  for (const [range, count] of Object.entries({
    '1h': 60,
    '24h': 144,
    '7d': 168,
  })) {
    assert.equal(h.read(range).samples.length, count);
  }
  assert.deepEqual(h.read('7d').markers, []);
  for (let i = 0; i < 150; i++)
    f.jobs.push({
      state: 'failed',
      finished: new Date(f.now() - day - i - 1).toISOString(),
    });
  assert.equal(h.read('7d').markers.length, 128);
  await h.tick();
  assert.ok((await fs.stat(f.file)).size < 128 * 1024);
  await assert.rejects(h.configure({days: 0, previousDays: 7}), /Confirm/);
  await assert.rejects(
    h.configure({days: 42, previousDays: 7, confirm: true}),
    /Confirm/,
  );
  await assert.rejects(
    h.configure({days: 0, previousDays: 1, confirm: true}),
    /changed/,
  );
  await h.configure({days: 1, previousDays: 7, confirm: true});
  await h.configure({days: 7, previousDays: 1, confirm: true});
  h = await f.open();
  assert.equal(h.read('7d').samples.length, 24);
  assert.deepEqual(h.read('7d').markers, []);
  await h.configure({days: 0, previousDays: 7, confirm: true});
  h = await f.open();
  h.observe(ready());
  await h.tick();
  assert.equal(h.read('1h').days, 0);
  assert.equal(f.calls(), 0);
  f.next(minute);
  await h.configure({days: 7, previousDays: 0, confirm: true});
  assert.deepEqual(h.read('7d').samples, []);
  assert.deepEqual(h.read('7d').markers, []);
});

test('invalid history is preserved and cannot prevent normal server operation', async (t) => {
  const f = await fixture(t);
  await fs.writeFile(f.file, 'unexpected');
  const h = await f.open();
  await h.tick();
  h.observe(ready());
  assert.throws(() => h.read('1h'), /needs review/);
  await assert.rejects(
    h.configure({days: 7, previousDays: 0, confirm: true}),
    /needs review/,
  );
  assert.equal(await fs.readFile(f.file, 'utf8'), 'unexpected');
  assert.equal(f.calls(), 0);
});
