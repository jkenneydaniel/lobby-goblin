import {assert, HttpError} from '../../common.js';
import {readScopedFile} from '../../core/helper-workspace.js';
import {zipEntries} from '../../core/archive.js';
import {digest} from '../../core/mod-downloads.js';

const limit = 128 * 1024 ** 2;
async function inventory(root, name) {
  assert(
    typeof name === 'string' && /^[^/\\\0]{1,255}\.zip$/.test(name),
    'Choose a saved backup archive.',
  );
  let result;
  try {
    const {bytes} = await readScopedFile(root, name, limit);
    const entries = zipEntries(bytes);
    const files = new Map();
    let active = null;
    for (const entry of entries) {
      if (entry.name === 'panel-manifest.json') {
        assert(entry.size <= 128 * 1024, 'Oversized backup manifest.');
        const value = JSON.parse(entry.read()).activeSave;
        if (
          typeof value === 'string' &&
          value.length <= 255 &&
          entries.some((e) => e.name === 'saves/' + value)
        )
          active = value;
      }
      if (
        !/^(?:saves\/.+\.zip|mods\/.+)$/i.test(entry.name) ||
        entry.name.endsWith('/')
      )
        continue;
      assert(
        entry.size <= limit && entry.name.length <= 512,
        'Oversized entry.',
      );
      files.set(entry.name, digest(entry.read()));
    }
    assert(
      [...files.keys()].some((file) => file.startsWith('saves/')),
      'Missing saves.',
    );
    result = {files, active};
  } catch {
    throw new HttpError(
      409,
      'Cannot compare this archive. Refresh the list and check its integrity. Comparison supports archives and individual files up to 128 MiB.',
    );
  }
  return result;
}

// Keep at most one comparison per controller. Only the file names and change
// types leave this scope. Never extract configuration or return raw ZIP data.
export function createBackupComparison(root) {
  let reading = false;
  return async (from, to) => {
    assert(from !== to, 'Choose two different archives.');
    assert(!reading, 'A backup comparison is already running.', 409);
    reading = true;
    try {
      const a = await inventory(root, from);
      const b = await inventory(root, to);
      const rows = [];
      let total = 0;
      for (const file of [
        ...new Set([...a.files.keys(), ...b.files.keys()]),
      ].sort()) {
        if (a.files.get(file) === b.files.get(file)) continue;
        total++;
        if (rows.length < 100)
          rows.push({
            file,
            change: !a.files.has(file)
              ? 'Added'
              : !b.files.has(file)
                ? 'Removed'
                : 'Changed',
          });
      }
      return {previous: a.active, current: b.active, total, rows};
    } finally {
      reading = false;
    }
  };
}
