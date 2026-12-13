// An administrator reviews the procedural world and policy, not a list of
// paths. Save rotations and SQLite sidecars may change during a graceful stop.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {assert, readJSON} from '../../common.js';
import {syncDirectory} from '../../core/storage/files.js';
import {workflowJournal} from '../../core/workflow-journal.js';

const digest = (value) =>
  crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const save = /^proceduralmap\.(\d+)\.(\d+)\.(\d+)\.sav$/;
const blueprints = /^player\.blueprints\.\d+\.db(?:-(?:wal|shm|journal))?$/;
const policy = (mode) => {
  assert(['map', 'map-blueprints'].includes(mode), 'Choose a map wipe policy.');
  return mode === 'map-blueprints';
};
const metadata = async (file) =>
  fs.lstat(file).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
const cleanStop = (info) =>
  info.State?.Running === false &&
  !info.State.Restarting &&
  info.State.ExitCode === 0 &&
  !info.State.OOMKilled;
function targets(names, world, mode) {
  const match = world.match(save);
  assert(match, 'Select a procedural Rust map.', 409);
  const map = 'proceduralmap.' + match[1] + '.' + match[2] + '.map',
    include = policy(mode);
  return names
    .filter(
      (name) =>
        name === world ||
        name === map ||
        (name.startsWith(world + '.') &&
          /^\d+$/.test(name.slice(world.length + 1))) ||
        (include && blueprints.test(name)),
    )
    .sort();
}

export function rustWipes(ctx, {owned, stop, start, available}) {
  const {config} = ctx,
    identity = path.join(config.data, config.identity);
  const file = path.join(config.state, 'rust-wipe.json');
  const journal = workflowJournal({
    file,
    history: path.join(config.state, 'rust-wipes'),
    source: 'rust-wipes',
    label: 'Rust map wipes',
    describe(record, parent) {
      const active =
        (parent?.id || record.operationRecord?.parentId) === ctx.active?.id &&
        !!ctx.active;
      const done = record.phase === 'complete',
        recovered = record.phase === 'recovered';
      return {
        source: 'rust-wipes',
        action: 'wipe',
        kind: 'lifecycle',
        phase: record.phase,
        state: done
          ? 'succeeded'
          : recovered
            ? 'failed'
            : active
              ? 'running'
              : 'interrupted',
        message: done
          ? 'Wipe files retired. Check the scheduled operation for startup readiness.'
          : recovered
            ? 'Interrupted wipe rolled back. Rust remains stopped.'
            : 'Rust wipe pending. Inspect Software before starting Rust.',
        recovery: {
          required: !done && !recovered && !active,
          message: 'Inspect the retained files in Software.',
          actions: [{id: 'open', label: 'Review wipe', href: '#software'}],
        },
      };
    },
  });
  async function record() {
    const stat = await metadata(file);
    if (!stat) return null;
    assert(
      stat.isFile() && stat.size <= 128 * 1024,
      'Invalid Rust wipe journal.',
      409,
    );
    const value = await readJSON(file, null);
    assert(
      value?.format === 1 &&
        save.test(value.world) &&
        ['map', 'map-blueprints'].includes(value.mode) &&
        typeof value.backup === 'string' &&
        Array.isArray(value.files) &&
        value.files.length <= 128 &&
        value.files.every((name) => typeof name === 'string') &&
        new Set(value.files).size === value.files.length &&
        value.files.includes(value.world) &&
        targets(value.files, value.world, value.mode).length ===
          value.files.length &&
        value.instance === config.instance &&
        /^[0-9a-f-]{36}$/.test(value.id) &&
        ['moving', 'complete', 'recovered'].includes(value.phase),
      'Check the Rust wipe journal before proceeding.',
      409,
    );
    return value;
  }
  async function pending() {
    const last = await record();
    return last?.phase === 'moving' ? last : null;
  }
  async function assertReady() {
    assert(
      !(await pending()),
      'Recover the interrupted map wipe from Rust Software first.',
      409,
    );
  }
  async function stopped() {
    assert(
      cleanStop(await owned()),
      'Rust must be cleanly stopped before touching world files.',
      409,
    );
  }
  async function inspect(mode, originalRunning) {
    await assertReady();
    const info = await owned();
    assert(
      !info.State?.Restarting && (info.State?.Running || cleanStop(info)),
      'Review the last Rust shutdown before scheduling a wipe.',
      409,
    );
    assert(
      await available(),
      'Finish software and framework recovery before scheduling a wipe.',
      409,
    );
    const directoryStat = await fs.lstat(identity);
    assert(
      directoryStat.isDirectory() && (await fs.realpath(identity)) === identity,
      'Rust identity must be an owned directory.',
      409,
    );
    const names = await fs.readdir(identity);
    const saves = names.filter((name) => name.endsWith('.sav'));
    assert(
      saves.length === 1 && save.test(saves[0]),
      'A single existing procedural Rust save is required. Preserve and review other worlds first.',
      409,
    );
    const world = saves[0],
      include = policy(mode),
      running = originalRunning ?? info.State.Running;
    const selected = targets(names, world, mode);
    assert(
      selected.length <= 128,
      'Too many map or blueprint files. Review the identity first.',
      409,
    );
    const databases = selected.filter((name) => name.endsWith('.db'));
    if (include) {
      assert(
        selected.every(
          (name) =>
            !blueprints.test(name) ||
            databases.some((db) => name === db || name.startsWith(db + '-')),
        ),
        'Review orphan blueprint database files first.',
        409,
      );
      assert(
        databases.length > 0,
        'No supported blueprint database was found.',
        409,
      );
    }
    for (const name of selected) {
      const item = await metadata(path.join(identity, name));
      assert(
        item?.isFile() && item.nlink === 1 && (name !== world || item.size > 0),
        'A wipe target is missing, empty or linked. Review the world first.',
        409,
      );
    }
    // Exclude transient save rotations, WALs and journals from the review key.
    const review = digest({
      instance: config.instance,
      identity: [directoryStat.dev, directoryStat.ino],
      container: info.Id,
      image: info.Image,
      mode,
      world,
      databases,
      running,
      previous: (await record())?.id,
    });
    const label =
      (include ? 'Map and blueprint wipe' : 'Map wipe · keep blueprints') +
      ' · ' +
      world;
    return {review, mode, world, running, label, selected};
  }
  async function schedule({mode, review} = {}) {
    const plan = await inspect(mode);
    assert(
      plan.review === review,
      'The world, running state or wipe policy changed. Review it again.',
      409,
    );
    return {
      params: {mode, review, confirm: true},
      label: plan.label,
      allowStopped: !plan.running,
    };
  }
  const directory = (id) => path.join(config.data, '.lobby-goblin-wipe-' + id);
  async function execute(params, job, {guard} = {}) {
    assert(
      job.actor === 'maintenance window' &&
        typeof guard === 'function' &&
        params.confirm === true,
      'Wipes require a confirmed maintenance window.',
      409,
    );
    const {mode, review} = params,
      plan = await inspect(mode);
    assert(
      plan.review === review,
      'The reviewed Rust world or policy changed.',
      409,
    );
    await guard();
    if (plan.running) await stop();
    await stopped();
    await ctx.stageMessage(
      job,
      'Creating and verifying the complete pre-wipe archive…',
    );
    const backup = await ctx.backups.create('before-wipe');
    await stopped();
    const checked = await inspect(mode, plan.running);
    assert(
      checked.review === review,
      'The reviewed world changed during backup. Rust remains stopped.',
      409,
    );
    const id = crypto.randomUUID(),
      staging = directory(id);
    const transaction = {
      format: 1,
      id,
      phase: 'moving',
      instance: config.instance,
      mode,
      world: plan.world,
      backup,
      files: checked.selected,
    };
    // The controller holds the job lock. Retire only the reviewed files on
    // the same mount. A failure after journaling always requires inspection.
    await fs.mkdir(staging, {mode: 0o700});
    await syncDirectory(config.data);
    await journal.write(transaction, job);
    for (const name of transaction.files) {
      await stopped();
      const source = path.join(identity, name),
        destination = path.join(staging, name);
      const item = await metadata(source);
      assert(
        item?.isFile() &&
          item.nlink === 1 &&
          (await fs.realpath(staging)) === staging &&
          !(await metadata(destination)),
        'Rust wipe target changed. Inspect recovery.',
        409,
      );
      await fs.rename(source, destination);
    }
    await syncDirectory(identity);
    await syncDirectory(staging);
    await stopped();
    transaction.phase = 'complete';
    await journal.write(transaction, job);
    if (plan.running) await start();
    return (
      plan.label +
      '. Backup: ' +
      backup +
      '. ' +
      (plan.running ? 'Rust is ready.' : 'Rust remains stopped.')
    );
  }
  async function recovery() {
    const current = await pending();
    if (!current) return null;
    await owned();
    return {
      id: current.id,
      world: current.world,
      mode: current.mode,
      backup: current.backup,
    };
  }
  async function recover({id, confirm}) {
    const current = await pending();
    assert(
      confirm === true && current && current.id === id,
      'Review the current interrupted wipe first.',
      409,
    );
    await stopped();
    const staging = directory(id);
    const files = targets(current.files, current.world, current.mode);
    assert(
      files.includes(current.world) &&
        files.length === current.files.length &&
        (await fs.realpath(staging)) === staging,
      'The retained wipe set needs manual review.',
      409,
    );
    for (const name of files) {
      await stopped();
      const source = path.join(staging, name),
        destination = path.join(identity, name);
      const from = await metadata(source),
        to = await metadata(destination);
      assert(
        !!from !== !!to && (from || to).isFile() && (from || to).nlink === 1,
        'A retained or live file changed. Preserve both copies for manual review.',
        409,
      );
      if (from) await fs.rename(source, destination);
    }
    await syncDirectory(identity);
    await syncDirectory(staging);
    current.phase = 'recovered';
    await journal.write(current);
    return 'Original files restored. Rust remains stopped.';
  }
  return {
    inspect,
    schedule,
    execute,
    recovery,
    recover,
    pending,
    assertReady,
    operationSource: journal.operationSource,
  };
}
