import path from 'node:path';
import {assert, HttpError, writeJSON} from '../common.js';
import {parseStorageJSON, regularFile} from './storage/files.js';

const minute = 60_000,
  day = 1440 * minute;
const windows = {
  '1h': {step: minute, count: 60},
  '24h': {step: 10 * minute, count: 144},
  '7d': {step: 60 * minute, count: 168},
};
const validDays = (value) => [0, 1, 7].includes(value);
const reading = (value) =>
  Number.isFinite(value) && value >= 0 ? value : null;
const markerTypes = new Set(['restart', 'failure']);
const maxMarkers = 128;

function empty(days, since) {
  return {version: 1, days, since, '1h': [], '24h': [], '7d': [], markers: []};
}

// Rebuildable, private controller data. Only timestamps, anonymous job markers
// and fixed tuples [time, CPU, memory, online, FPS] may cross this boundary.
function valid(data) {
  return (
    data?.version === 1 &&
    validDays(data.days) &&
    Number.isSafeInteger(data.since) &&
    Array.isArray(data.markers) &&
    data.markers.length <= maxMarkers &&
    data.markers.every(
      (row) =>
        Array.isArray(row) &&
        row.length === 2 &&
        Number.isSafeInteger(row[0]) &&
        markerTypes.has(row[1]),
    ) &&
    Object.entries(windows).every(
      ([key, {step, count}]) =>
        Array.isArray(data[key]) &&
        data[key].length <= count &&
        data[key].every(
          (row, i, rows) =>
            Array.isArray(row) &&
            row.length === 5 &&
            Number.isSafeInteger(row[0]) &&
            row[0] % step === 0 &&
            (!i || row[0] > rows[i - 1][0]) &&
            row.slice(1).every((value) => reading(value) === value),
        ),
    )
  );
}

function trim(data, now) {
  const cutoff = now - data.days * day;
  let removed = false;
  for (const [key, {step, count}] of Object.entries(windows)) {
    const start = Math.max(cutoff, now - count * step);
    const rows = data[key];
    data[key] = rows.filter(([time]) => time > start && time <= now);
    if (rows.length !== data[key].length) removed = true;
  }
  const markers = data.markers;
  data.markers = markers.filter(([time]) => time > cutoff && time <= now);
  return removed || markers.length !== data.markers.length;
}

export async function createMetricsHistory(
  root,
  {now = Date.now, getJobs, sample},
) {
  const file = path.join(root, 'metrics-history.json');
  let data,
    changed = false,
    storageWarning = false;
  try {
    const bytes = await regularFile(file, {optional: true, max: 128 * 1024});
    const saved = bytes ? parseStorageJSON(bytes) : empty(7, now());
    if (valid(saved)) {
      data = {...empty(saved.days, saved.since), markers: saved.markers};
      for (const key of Object.keys(windows)) data[key] = saved[key];
      changed = trim(data, now());
    }
  } catch {
    // Damaged telemetry must neither take down the controller nor be overwritten.
  }
  const available = () =>
    assert(data, 'Performance history storage needs review.', 503);
  let lastForeground = -Infinity,
    savedAt = -Infinity,
    ticking = false,
    saving = false;

  function observe(value, background = false) {
    if (!data?.days || saving) return;
    const at = now();
    if (!background) lastForeground = at;
    const readings = [
      value.cpu,
      value.memory,
      value.ready ? value.summary?.players?.online : null,
      value.ready ? value.fps : null,
    ].map(reading);
    if (readings.every((value) => value === null)) return;
    // Compact each range independently so a spike survives downsampling.
    for (const [key, {step, count}] of Object.entries(windows)) {
      const rows = data[key],
        time = Math.floor(at / step) * step;
      const last = rows.at(-1);
      if (last?.[0] === time) {
        for (let i = 0; i < readings.length; i++) {
          const value = readings[i];
          if (value !== null && (last[i + 1] === null || value > last[i + 1])) {
            last[i + 1] = value;
            changed = true;
          }
        }
      } else if (!last || last[0] < time) {
        rows.push([time, ...readings]);
        if (rows.length > count) rows.shift();
        changed = true;
      }
    }
  }
  function reconcile(at) {
    if (trim(data, at)) changed = true;
    if (!data.days) return;
    const seen = new Set(data.markers.map((row) => row.join('/')));
    for (const job of getJobs()) {
      if (typeof job.finished !== 'string') continue;
      const time = Date.parse(job.finished);
      if (!(time >= data.since && time > at - data.days * day && time <= at))
        continue;
      const kind = ['failed', 'interrupted'].includes(job.state)
        ? 'failure'
        : job.action === 'restart' && job.state === 'succeeded'
          ? 'restart'
          : null;
      if (!kind || seen.has(time + '/' + kind)) continue;
      seen.add(time + '/' + kind);
      data.markers.push([time, kind]);
      changed = true;
    }
    data.markers.sort((a, b) => a[0] - b[0]);
    if (data.markers.length > maxMarkers)
      data.markers = data.markers.slice(-maxMarkers);
  }
  return {
    observe,
    async tick() {
      if (ticking || saving || !data?.days) return;
      ticking = true;
      try {
        // Idle probes run on a minute timer. Probe latency must not suppress the next tick.
        if (now() - lastForeground >= minute) {
          const value = await sample().catch(() => null);
          if (value) observe(value, true);
        }
        const at = now();
        reconcile(at);
        if (!changed || at - savedAt < 5 * minute) return;
        changed = false;
        savedAt = at;
        try {
          await writeJSON(file, structuredClone(data));
          storageWarning = false;
        } catch {
          storageWarning = changed = true;
        }
      } finally {
        ticking = false;
      }
    },
    read(key) {
      available();
      assert(Object.hasOwn(windows, key), 'Choose a history range.');
      const {step, count} = windows[key],
        at = now();
      reconcile(at);
      const start = Math.floor(at / step) * step - (count - 1) * step;
      return {
        days: data.days,
        step,
        start,
        end: at,
        storageWarning,
        markers: data.markers.filter(([time]) => time >= start),
        samples: data[key].map(([time, cpu, memory, players, fps]) => ({
          time,
          cpu,
          memory,
          players,
          fps,
        })),
      };
    },
    async configure(input) {
      available();
      assert(
        validDays(input?.days) && input.confirm === true,
        'Confirm a valid retention period.',
      );
      assert(
        input.previousDays === data.days,
        'Retention changed. Reload performance history.',
        409,
      );
      assert(
        !saving && !ticking,
        'Performance history is busy. Please retry.',
        409,
      );
      saving = true;
      try {
        const at = now();
        const next =
          !data.days || !input.days
            ? empty(input.days, at)
            : structuredClone(data);
        next.days = input.days;
        next.since = Math.max(next.since, at - input.days * day + 1);
        trim(next, at);
        try {
          await writeJSON(file, next);
        } catch {
          throw new HttpError(
            503,
            'Could not save performance history settings.',
          );
        }
        data = next;
        savedAt = at;
        storageWarning = changed = false;
        return {days: data.days};
      } finally {
        saving = false;
      }
    },
  };
}
