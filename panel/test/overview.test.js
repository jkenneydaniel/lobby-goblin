import test from 'node:test';
import assert from 'node:assert/strict';
import {createObservations} from '../public/application/overview.js';
import {selectedApplication} from '../applications/index.js';
import {checkFleetPresentation} from '../applications/fleet-presentation.js';
import {publicContract} from '../core/game-contract.js';

test('dashboard samples expire and record aggregate changes without retaining identities', () => {
  const readings = createObservations();
  const ready = {ready: true, players: ['Private name'], cpu: 8, memory: 100};
  readings.record(ready, 0);
  readings.record(
    {...ready, players: [], lastSaveAt: '2026-01-01T00:00:00Z'},
    5000,
  );
  assert.equal(readings.events.length, 2);
  assert.equal(readings.samples[0]['players.length'], 1);
  assert.ok(!JSON.stringify(readings).includes('Private name'));
  for (let i = 2; i <= 70; i++) readings.record(ready, i * 5000);
  assert.equal(readings.samples.length, 61);
  assert.equal(readings.events.length, 0);
  readings.record({running: false}, 900000);
  assert.equal(readings.samples.length, 1);
  assert.equal(readings.events.length, 0);
  readings.reset();
  assert.deepEqual(readings.samples, []);
});

test('scoped dashboard fields come from validated package hints without changing the installed definition', () => {
  for (const [id, key] of [
    ['laravel', 'services.0.ready'],
    ['status-page', 'memory'],
    ['rust', 'uptime'],
    ['factorio', 'autosaveMinutes'],
  ]) {
    const module = selectedApplication(id);
    const contract = publicContract(module);
    assert.ok(contract.overview.some((f) => f.key === key));
    for (const invalid of [
      {key: '__proto__', label: 'unsafe'},
      {key: 'memory', label: 'unsupported', format: 'html'},
      contract.presentation.screens[0].options.fields[0],
    ])
      assert.throws(() =>
        checkFleetPresentation(module.definition, {overview: [invalid]}),
      );
  }
});
