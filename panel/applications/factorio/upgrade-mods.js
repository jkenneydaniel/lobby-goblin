import path from 'node:path';
import {assert, HttpError} from '../../common.js';
import {zipEntries} from '../../core/archive.js';
import {digest, versionMatches} from '../../core/mod-downloads.js';
import {createModStore} from '../../core/mod-store.js';
import {dependency} from './mod-catalog.js';

const builtinNames = ['base', 'space-age', 'quality', 'elevated-rails'];

// Read the same bounded, local mod set for the library and version changes.
// Never rely on a newer release from the catalogue to describe installed bytes.
export function modInventory(files, version) {
  const list = files.get('mod-list.json'),
    configuration = list ? JSON.parse(list.data) : {mods: []};
  assert(
    Array.isArray(configuration.mods),
    'Invalid Factorio mod-list.json.',
    409,
  );
  const configured = new Map();
  for (const mod of configuration.mods) {
    assert(
      typeof mod?.name === 'string' &&
        !configured.has(mod.name) &&
        typeof mod.enabled === 'boolean',
      'Invalid or duplicate entry in Factorio mod-list.json.',
      409,
    );
    configured.set(mod.name, mod.enabled);
  }
  const builtins = Object.fromEntries(
    builtinNames.map((name) => [
      name,
      name === 'base' || configured.get(name) === true ? version : null,
    ]),
  );
  const items = [];
  for (const [name, file] of files) {
    if (!name.toLowerCase().endsWith('.zip')) continue;
    const info = zipEntries(file.data).filter((entry) =>
      /^[^/]+\/info\.json$/.test(entry.name),
    );
    assert(
      info.length === 1 && info[0].size < 128 * 1024,
      'Installed mod ZIP needs one info.json: ' + name,
      409,
    );
    const value = JSON.parse(info[0].read().toString());
    assert(
      typeof value.name === 'string' &&
        /^\d+(\.\d+){1,2}$/.test(value.version || '') &&
        Array.isArray(value.dependencies ?? []),
      'Installed mod has invalid metadata.',
      409,
    );
    assert(
      !items.some((item) => item.id === value.name),
      'Multiple versions of ' +
        value.name +
        ' are present. Remove duplicates before using the library.',
      409,
    );
    items.push({
      id: value.name,
      name,
      title: value.title || value.name,
      version: value.version,
      series: value.factorio_version,
      dependencies: value.dependencies || ['base'],
      enabled: configured.get(value.name) !== false,
      sha256: digest(file.data),
    });
  }
  return {scope: 'factorio', version, items, files, builtins, configuration};
}

export function assertDependencies(enabled, builtins) {
  const versions = new Map(enabled.map((item) => [item.id, item.version]));
  for (const item of enabled)
    for (const text of item.dependencies) {
      const dep = dependency(text),
        target = Object.hasOwn(builtins, dep.name)
          ? builtins[dep.name]
          : versions.get(dep.name);
      if (dep.kind === '!')
        assert(
          !target ||
            (dep.version && !versionMatches(target, dep.operator, dep.version)),
          item.title + ' conflicts with ' + dep.name + '.',
          409,
        );
      else if (!['?', '(?)'].includes(dep.kind) || target)
        assert(
          target && versionMatches(target, dep.operator, dep.version),
          item.title + ' requires ' + dep.name + '.',
          409,
        );
    }
}

export async function assertUpgradeMods(data, version) {
  assert(
    typeof version === 'string' && /^2\.\d{1,3}\.\d{1,4}$/.test(version),
    'Choose an exact Factorio version.',
  );
  const series = version.split('.').slice(0, 2).join('.');
  let inventory;
  try {
    inventory = modInventory(
      await createModStore(path.join(data, 'mods')).list(),
      version,
    );
  } catch {
    throw new HttpError(
      409,
      'Could not verify the local mod inventory. Review installed ZIP files and mod-list.json before changing versions.',
    );
  }
  const {items, builtins, configuration} = inventory;
  const enabled = items.filter((item) => item.enabled);
  const missing = configuration.mods.some(
    (mod) =>
      mod.enabled &&
      !Object.hasOwn(builtins, mod.name) &&
      !enabled.some((item) => item.id === mod.name),
  );
  assert(
    !missing,
    'An enabled mod is missing. Review Mods before changing versions.',
    409,
  );
  const mismatched = enabled.filter((item) => item.series !== series);
  assert(
    !mismatched.length,
    mismatched.length +
      ' enabled mod(s) do not declare Factorio ' +
      series +
      ' support. Check Mods before changing versions.',
    409,
  );
  try {
    assertDependencies(enabled, builtins);
  } catch {
    throw new HttpError(
      409,
      'Enabled mod dependencies conflict with Factorio ' +
        version +
        '. Review Mods before changing versions.',
    );
  }
  return {checked: enabled.length, version};
}
