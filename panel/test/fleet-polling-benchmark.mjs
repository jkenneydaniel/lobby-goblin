// Deterministic request-count benchmark. No network, wall-clock timing or Docker.
// Compare the same model using full refreshes versus page-aware timer refreshes.
import {createFleetModel} from '../public/fleet/model.js';
import {slicePage} from '../public/shared/list-pages.js';
import {serverKey} from '../public/fleet/host-paths.js';

export async function measure(size, adaptive, advance) {
  const session = {role: 'admin'};
  const servers = Array.from({length: size}, (_, i) => ({
    id: String(i),
    game: 'factorio',
    state: 'installed',
  }));
  let status = 0,
    snapshots = 0,
    inventory = 0,
    jobs = 0,
    concurrent = 0,
    peak = 0;
  const model = createFleetModel({
    includeWorkflows: true,
    getSession: () => session,
    request: async (route) => {
      if (route === '/hosts') {
        inventory++;
        return {hosts: [{id: 'one', local: true, connected: true}]};
      }
      if (route === '/servers') {
        inventory++;
        return {servers};
      }
      if (route === '/snapshots') {
        snapshots++;
        return {snapshots: []};
      }
      if (route.startsWith('/jobs?')) {
        jobs++;
        return {jobs: [], active: null};
      }
      throw Error(route);
    },
    fetchStatus: async (url) => {
      status++;
      peak = Math.max(peak, ++concurrent);
      const stopped = Number(url.split('/')[2]) % 5 === 0;
      await Promise.resolve();
      concurrent--;
      return {
        running: !stopped,
        ready: !stopped,
        state: stopped ? 'exited' : 'running',
      };
    },
  });
  await model.refresh();
  const visible = new Set(
    slicePage(model.snapshot.servers).items.map(serverKey),
  );
  for (let i = 1; i <= 60; i++) {
    advance(5000);
    await model.refresh(adaptive ? {visible, library: false} : {});
  }
  model.reset();
  return {
    size,
    adaptive,
    status,
    snapshots,
    inventory,
    jobs,
    peak,
    total: status + snapshots + inventory + jobs,
  };
}

if (import.meta.main) {
  let now = 0;
  const actual = Date.now,
    results = [];
  try {
    Date.now = () => now;
    for (const size of [10, 50, 100])
      for (const adaptive of [false, true])
        results.push(
          await measure(size, adaptive, (ms) => {
            now += ms;
          }),
        );
  } finally {
    Date.now = actual;
  }
  console.table(results);
}
