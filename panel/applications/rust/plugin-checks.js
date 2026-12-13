import {assert} from '../../common.js';

// Required directives are different from optional [PluginReference] fields.
// An unrecognized C# header is not evidence for or against runtime compatibility.
const baseName = (name) => name.replace(/\.cs(?:\.disabled)?$/, '');
function inspect(name, data) {
  if (data.length > 512 * 1024)
    return {name, requires: [], warning: 'Too large for source checks.'};
  const source = data.toString('utf8'),
    requires = new Set();
  for (const match of source.matchAll(
    /^[ \t]*\/\/[ \t]*Requires?[ \t]*:[ \t]*([A-Za-z][A-Za-z0-9_]{0,79})(?:\.cs)?[ \t]*$/gim,
  )) {
    requires.add(match[1]);
    if (requires.size > 64)
      return {name, requires: [], warning: 'Too many dependency declarations.'};
  }
  const carbon =
    /\bclass\s+\w+\s*:\s*(?:Carbon\.Plugins\.)?CarbonPlugin\b/.test(source);
  return {name, requires: [...requires], carbon};
}

export function pluginChecks(scope, files) {
  const enabled = new Set(
    [...files.keys()].filter((name) => name.endsWith('.cs')).map(baseName),
  );
  return [...files]
    .filter(([name]) => name.endsWith('.cs'))
    .map(([name, file]) => {
      const entry = inspect(name, file.data);
      const missing = entry.requires.filter(
        (required) => !enabled.has(required),
      );
      const warning =
        entry.warning ||
        (scope === 'oxide' && entry.carbon
          ? 'CarbonPlugin needs Carbon.'
          : null);
      return {name, missing, warning};
    });
}

// Only reject newly introduced problems. Operators can repair an already
// incomplete set one dependency at a time without disabling unrelated plugins.
export function checkChanges(scope, files, changes) {
  const before = new Map(
    pluginChecks(scope, files).map((entry) => [entry.name, entry]),
  );
  const next = new Map(files);
  for (const {name, data} of changes) {
    if (data === null) next.delete(name);
    else next.set(name, {data});
  }
  for (const {name, missing, warning} of pluginChecks(scope, next)) {
    const previous = before.get(name);
    const dependency = missing.find((key) => !previous?.missing.includes(key));
    assert(
      !dependency,
      name +
        ' requires ' +
        dependency +
        '. Enable the dependency or disable its dependent first.',
      409,
    );
    assert(
      !warning || previous?.warning === warning,
      name + ' ' + warning,
      409,
    );
  }
}
