import {assert} from '../common.js';
import {registeredDefinitions, fleetFor} from './registry.js';

// Only explicit local package IDs select code. A missing provider is a package
// error at startup, not a silent fallback to another application's releases.
const providers = Object.create(null);
const policies = Object.create(null);
for (const definition of registeredDefinitions()) {
  const {id, primary, services} = definition;
  if (!fleetFor(id).updates) continue;
  const {default: provider} = await import('./' + id + '/releases.js');
  assert(typeof provider === 'function', 'Invalid release provider for ' + id);
  providers[id] = provider;
  policies[id] = services.find((service) => service.id === primary).software;
}

export const applicationReleaseProviders = Object.freeze(providers);
export const applicationReleasePolicies = Object.freeze(policies);
