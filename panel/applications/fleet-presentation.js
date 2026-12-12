import {validateDisplayFields} from '../core/application-presentation.js';
import {assert} from '../common.js';
import {freezeDefinition} from '../core/definition-data.js';

// Public hints live outside the fingerprinted runtime definition. Only the
// registered package can select a screen, never a remote inventory response.
export function checkFleetPresentation(definition, data) {
  const {icon, webProtocol, updates} = data ?? {};
  assert(
    data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      Object.keys(data).every((key) =>
        ['icon', 'webProtocol', 'updates', 'overview'].includes(key),
      ) &&
      (icon === undefined ||
        ['server', 'grid-dots', 'shield-check'].includes(icon)),
    'Invalid fleet presentation.',
  );
  if (data.overview !== undefined) {
    const screen = definition.presentation.screens.find(s=>s.component==='overview');
    assert(screen && Array.isArray(data.overview), 'Invalid dashboard fields.');
    validateDisplayFields([...screen.options.fields,...data.overview]);
  }
  if (webProtocol !== undefined)
    assert(
      ['http', 'https'].includes(webProtocol) &&
        definition.kind === 'application' &&
        definition.services.find((service) => service.id === definition.primary)
          ?.role === 'web',
      'Invalid fleet web presentation declaration.',
    );
  if (updates !== undefined)
    assert(
      updates &&
        Object.keys(updates).every((key) => ['view', 'target'].includes(key)) &&
        ['news', 'versions'].includes(updates.view) &&
        typeof updates.target === 'string' &&
        /^[a-z][a-z0-9-]{0,63}(?:\/[a-z][a-z0-9-]{0,63})?$/.test(
          updates.target,
        ) &&
        definition.presentation.screens.some(
          (screen) => screen.id === updates.target.split('/')[0],
        ),
      'Invalid fleet update presentation.',
    );
  return freezeDefinition(data);
}

export function fleetPresentation(module) {
  if (!module?.fleet || module.id !== module.definition?.id) return {};
  if (module.fleet.webProtocol)
    assert(
      module.definition.kind === 'application' &&
        module.managed?.ports.some(
          (port) => port.key === 'gamePort' && port.protocol === 'tcp',
        ),
      'Invalid fleet web presentation declaration.',
    );
  return module.fleet;
}
