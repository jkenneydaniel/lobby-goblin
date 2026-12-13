import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {selectedApplication} from '../applications/index.js';
import {catalog, validateCreation} from '../fleet/catalog.js';
import {publishSnapshot} from '../fleet/snapshots.js';
import {runWorker} from '../fleet/worker.js';
import {termsField} from '../public/fleet/creation.js';
import {containerFixture} from './container-application-fixture.js';

const game = 'minecraft-java',
  application = selectedApplication(game),
  terms = catalog[game].creation.terms,
  base = {game, name: 'Blocks'},
  snapshotId = 'c'.repeat(32);

// These values only exercise in-memory policy and a fake engine. Never pass
// acceptance or a game download request to an actual container from tests.
test('Vanilla creation and clones require fresh release-specific terms', async () => {
  assert.equal(terms.id, 'minecraft-java@26.4');
  assert.match(
    termsField(terms),
    /type="checkbox" name="acceptedTerms" value="minecraft-java@26.4" required/,
  );
  assert.doesNotMatch(termsField(terms), /checked/);
  assert.throws(() => termsField({...terms, url: 'javascript:alert(1)'}));
  assert.doesNotMatch(termsField({...terms, label: '<b>unsafe</b>'}), /<b>/);
  for (const acceptedTerms of [
    undefined,
    true,
    'true',
    'minecraft-java@old',
    [terms.id],
  ]) {
    for (const id of [null, snapshotId])
      assert.throws(
        () => validateCreation({...base, snapshotId: id, acceptedTerms}),
        /Minecraft EULA/,
      );
    await assert.rejects(
      application.managed.prepareStorage({
        config: {acceptedTerms, retainedRecovery: true},
      }),
      /required terms/,
    );
  }
  const request = {...base, acceptedTerms: terms.id};
  assert.throws(
    () => validateCreation({...request, maxPlayers: 21}),
    /Player limit/,
  );
  assert.throws(() => validateCreation({...request, memoryGiB: 2}), /GiB/);
  const options = validateCreation({
    ...request,
    maxPlayers: 6,
    seed: 2,
    JAVA_TOOL_OPTIONS: 'unsupported',
    image: 'other',
  });
  assert.equal(options.seed, undefined);
  assert.equal(options.image, undefined);
  assert.equal(catalog[game].webProtocol, undefined);
  assert.deepEqual(application.managed.gameEnvironment(options), {
    ACCEPTED_TERMS: terms.id,
    MAX_PLAYERS: '6',
  });
  assert.equal(
    validateCreation({name: 'Other', game: 'factorio', acceptedTerms: terms.id})
      .acceptedTerms,
    undefined,
  );
});

test('Vanilla controller starts, stops and copies only initialized world data', async (t) => {
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'java-world-')),
  );
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const f = await containerFixture(root, {
    application: game,
    acceptedTerms: terms.id,
  });
  t.after(() => f.close());
  const {request, job} = f;
  const content = path.join(f.instance, 'data/content');
  assert.deepEqual(await fs.readdir(content), []);
  assert.equal((await job('start')).state, 'succeeded');
  assert.equal((await request('/status')).value.ready, true);
  assert.equal((await job('backup')).state, 'failed');
  assert.equal((await job('stop', {confirm: true})).state, 'succeeded');
  assert.equal((await job('backup')).state, 'failed');
  await fs.unlink(path.join(f.instance, 'data/initialize/fresh'));
  const player = 'world/playerdata/player.dat';
  await fs.mkdir(path.join(content, 'world/playerdata'), {recursive: true});
  await fs.writeFile(path.join(content, player), 'player');
  assert.equal((await job('backup')).state, 'failed');
  await fs.writeFile(path.join(content, 'world/level.dat'), 'level');
  const backup = await job('backup');
  assert.equal(backup.state, 'succeeded');
  const archive = path.join(
    f.instance,
    'backups/archives',
    backup.result.match(/([A-Za-z0-9_.-]+\.zip)$/)[1],
  );
  const library = path.join(root, 'snapshots'),
    image = application.imagePolicy.defaultImage;
  await fs.mkdir(library);
  const published = await publishSnapshot({
    library,
    backup: archive,
    module: application,
    record: {id: snapshotId, sourceId: 'b'.repeat(32), game, image},
  });
  const instance = path.join(root, 'clone');
  await fs.mkdir(instance);
  await runWorker(
    {
      action: 'provision',
      fleet: 'a'.repeat(32),
      id: 'd'.repeat(32),
      game,
      image,
      acceptedTerms: terms.id,
      controllerToken: 'fixture-token',
      snapshotId,
      snapshotHash: published.manifestSha256,
    },
    {instance, library},
  );
  await assert.rejects(fs.stat(path.join(instance, 'data/initialize')), {
    code: 'ENOENT',
  });
  await fs.writeFile(path.join(content, player), 'changed');
  assert.equal(
    await fs.readFile(path.join(instance, 'data/content', player), 'utf8'),
    'player',
  );
  assert.deepEqual(await fs.readdir(path.join(instance, 'data/content')), [
    'world',
  ]);
});
