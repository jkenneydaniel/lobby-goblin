import {registeredDefinitions, fleetFor} from './registry.js';
import {assert} from '../common.js';
import {validateApplicationModule} from '../core/application-module.js';
import {createContainerApplication} from '../core/container-application.js';

import {laravelTools} from './laravel/operations.js';

// Only built-in packages can extend the shared container controller.
const containerTools = new Map([['laravel', laravelTools]]);
const modules = new Map();
for (const definition of registeredDefinitions()) {
  // The profile is checked installed data. Generic packages need no executable
  // adapter; unsupported profiles retain the explicit reviewed module path.
  const adapter = definition.services.every(
    (service) => service.profile === 'managed-container-v1',
  )
    ? createContainerApplication(definition, containerTools.get(definition.id))
    : (await import('./' + definition.id + '/index.js')).default;
  const module = {...adapter, fleet: fleetFor(definition.id)};
  validateApplicationModule(module);
  assert(
    module.definition === definition,
    'Application adapter must use its registered package definition.',
  );
  if (
    definition.services.some((service) =>
      ['managed-container-v1', 'managed-game-v1'].includes(service.profile),
    )
  )
    assert(module.managed, 'Managed packages require a provisioning adapter.');
  modules.set(definition.id, module);
}
// Registration also supports controller-only packages. Only validated provisioning
// adapters can enter the fleet catalogue, broker allowlist and image checks.
const provisionable = Object.freeze(
  [...modules.values()].filter((module) => module.managed),
);
export const managedApplications = () => provisionable;
export const registeredApplications = () =>
  [...modules.values()].map(validateApplicationModule);
export function selectedApplication(id = 'factorio') {
  const module = modules.get(id);
  if (!module) throw new Error('Unsupported application: ' + id);
  return validateApplicationModule(module);
}
