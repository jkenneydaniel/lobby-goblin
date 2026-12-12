import {managedApplications} from '../applications/index.js';
import {gameCatalog, validateManagedCreation} from '../core/managed-game.js';
import {assert} from '../common.js';
export {validId, labels, resources} from '../core/instance.js';

export function createCatalog(modules) {
  return Object.freeze(
    Object.fromEntries(
      modules.map((module) => [module.id, gameCatalog(module)]),
    ),
  );
}
export const catalog = createCatalog(managedApplications());

// Send only the local panel's display metadata with the existing host read.
// The selected host still supplies its own creation constraints and ports.
export const fleetApplications = Object.values(catalog).map(
  ({id, name, kind, snapshotHelp, icon, updates}) => ({
    id,
    name,
    kind,
    snapshotHelp,
    icon,
    updates,
  }),
);
export function serverApplication(item, entries = catalog) {
  const app = Object.hasOwn(entries, item.game)
    ? entries[item.game]
    : undefined;
  return {
    applicationName: app?.name || item.applicationName || item.game,
    applicationKind: app?.kind || 'game',
    webProtocol: app?.webProtocol,
  };
}

export function validateCreation(input, modules = managedApplications()) {
  const module = modules.find((module) => module.id === input?.game);
  assert(module, 'Choose a supported game.');
  return validateManagedCreation(input, module);
}
export {noManagedUpdater} from '../core/managed-updater.js';
