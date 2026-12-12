import {hostRoute, serverKey} from './host-paths.js';
import {
  needsOperationAttention,
  operationProgressRoute,
} from '../shared/operation-progress.js';
import {operationFinished} from '../shared/view.js';

// One shared, session-scoped resource model; no DOM, dialogs or form state.
// Screens decide when to load/render it. A reset cancels every outstanding read.
/** @param {import('./contracts.js').FleetModelOptions} options */
export function createFleetModel({
  request,
  getSession,
  includeWorkflows = false,
  onChange = () => {},
  onSettled = () => {},
  fetchStatus = async (url, signal) => {
    const response = await fetch(url, {signal, credentials: 'same-origin'});
    return response.ok ? response.json() : null;
  },
}) {
  /** @returns {import('./contracts.js').FleetSnapshot} */
  const empty = () => ({
    hosts: [],
    hostClockOffset: 0,
    servers: [],
    snapshots: [],
    jobs: [],
    live: new Map(),
    hostJobs: new Map(),
    active: null,
    games: [],
    assigned: false,
    workflowUnavailable: false,
  });
  let snapshot = empty(),
    generation = 0,
    abort = new AbortController();
  /** @typedef {Promise<import('./contracts.js').FleetSnapshot>} FleetRead */
  /** @type {{inventory:FleetRead, complete:FleetRead}|null} */
  let reading = null;
  /** @type {Map<string,Map<string,(job:import('./contracts.js').FleetJob)=>void>>} */
  const tracked = new Map();
  /** @param {import('./contracts.js').FleetServer} server */
  const canSample = (server) =>
    !server.unavailable &&
    ['installed', 'starting', 'attention'].includes(server.state);
  /** @param {number} version @param {import('./contracts.js').Session} user */
  const current = (version, user) =>
    generation === version && getSession() === user && !abort.signal.aborted;
  /** @param {number} version @param {import('./contracts.js').Session} user @param {AbortSignal} signal */
  async function load(version, user, signal) {
    /** @param {string} route */
    const api = (route) => request(route, {signal});
    if (user.role === 'member') {
      const result =
        /** @type {{servers:import('./contracts.js').FleetServer[]}} */ (
          await api('/assigned-servers')
        );
      if (!current(version, user)) return snapshot;
      snapshot = {...empty(), servers: result.servers, assigned: true};
      onChange(snapshot);
      return snapshot;
    }
    const {
      hosts: roster,
      observedAt,
      applications = [],
    } = /** @type {{hosts:import('./contracts.js').FleetHost[],applications?:import('./contracts.js').FleetGame[],observedAt?:number}} */ (
      await api('/hosts').catch((error) => {
        // A failed roster refresh cannot vouch for any previously seen host.
        // Only publish the transition. Re-emitting the same offline model on
        // every rejected mount could trigger another mount via the router.
        if (
          current(version, user) &&
          snapshot.hosts.some((host) => host.connected)
        ) {
          snapshot = {
            ...empty(),
            games: snapshot.games,
            hostClockOffset: snapshot.hostClockOffset,
            hosts: snapshot.hosts.map((host) => ({
              ...host,
              inventoryStale: host.connected,
              connected: false,
            })),
            servers: snapshot.servers.map((item) => ({
              ...item,
              unavailable: true,
            })),
            snapshots: snapshot.snapshots.map((item) => ({
              ...item,
              unavailable: true,
            })),
            workflowUnavailable: true,
          };
          onChange(snapshot);
        }
        throw error;
      })
    );
    if (!current(version, user)) return snapshot;
    const hosts = roster.map((host) => ({
      ...host,
      inventoryStale: false,
      snapshotsUnavailable: false,
    }));
    const packages = new Map(applications.map((app) => [app.id, app]));
    const hostClockOffset =
      typeof observedAt === 'number' && Number.isFinite(observedAt)
        ? observedAt - Date.now()
        : 0;
    /** @type {import('./contracts.js').FleetServer[]} */ const servers = [];
    /** @type {import('./contracts.js').FleetSnapshotRecord[]} */ const snapshots =
      [];
    /** @type {import('./contracts.js').FleetJob[]} */ const jobs = [];
    /** @type {Array<()=>void>} */ const settled = [];
    /** @type {Map<string,import('./contracts.js').OperationJob|undefined>} */ const hostJobs =
      new Map();
    const live = new Map(snapshot.live);
    let workflowUnavailable = false;
    /** @param {import('./contracts.js').FleetHost} host */
    async function requestServers(host) {
      return /** @type {{servers:import('./contracts.js').FleetServer[]}} */ (
        await api(hostRoute(host, '/servers'))
      );
    }
    /** @param {import('./contracts.js').FleetHost} host */
    async function requestSnapshots(host) {
      try {
        const result =
          /** @type {{snapshots:import('./contracts.js').FleetSnapshotRecord[]}} */ (
            await api(hostRoute(host, '/snapshots'))
          );
        if (Array.isArray(result?.snapshots)) return result.snapshots;
      } catch (error) {
        if (signal.aborted) throw error;
      }
      // A library failure is not evidence that the host or its servers failed.
      return null;
    }
    /** @param {string} hostId */
    function retainSnapshots(hostId) {
      snapshots.push(
        ...snapshot.snapshots
          .filter((item) => item.hostId === hostId)
          .map((item) => ({...item, unavailable: true})),
      );
    }
    /** @param {import('./contracts.js').FleetHost} host */
    async function requestJobs(host) {
      return /** @type {import('../shared/contracts.js').OperationSnapshot} */ (
        await api(
          hostRoute(
            host,
            operationProgressRoute(
              includeWorkflows && user.role === 'admin',
              tracked.get(host.id)?.keys(),
            ),
          ),
        )
      );
    }
    await Promise.all(
      hosts.map(async (host) => {
        if (host.connected)
          try {
            const [result, library, operations] = await Promise.all([
              requestServers(host),
              requestSnapshots(host),
              requestJobs(host),
            ]);
            const native =
              operations.workflow?.operations.filter(
                (job) => job.source !== 'jobs',
              ) || [];
            if (
              operations.workflow?.sources.some((source) => !source.available)
            )
              workflowUnavailable = true;
            const allJobs = [...operations.jobs, ...native].filter(
              needsOperationAttention,
            );
            const watched = tracked.get(host.id);
            for (const job of operations.jobs) {
              const complete = watched?.get(job.id);
              if (
                complete &&
                operations.active?.id !== job.id &&
                operationFinished(job, null)
              )
                settled.push(() => {
                  watched?.delete(job.id);
                  complete({...job, hostId: host.id, hostName: host.name});
                });
            }
            hostJobs.set(
              host.id,
              operations.active ||
                allJobs.find((job) => job.source !== 'host-setup'),
            );
            servers.push(
              ...result.servers
                .filter((server) => server.state !== 'removed')
                .map((server) => {
                  const app = packages.get(server.game);
                  return {
                    ...server,
                    applicationName:
                      server.applicationName || app?.name || server.game,
                    applicationKind:
                      app?.kind || server.applicationKind || 'game',
                    applicationIcon: app?.icon,
                    updates: app?.updates,
                    hostId: host.id,
                    hostName: host.name,
                    manageUrl: hostRoute(host, '/servers/' + server.id + '/'),
                  };
                }),
            );
            if (library === null) {
              host.snapshotsUnavailable = true;
              retainSnapshots(host.id);
            } else {
              snapshots.push(
                ...library.map((item) => ({
                  ...item,
                  hostId: host.id,
                  hostName: host.name,
                })),
              );
            }
            jobs.push(
              ...allJobs.map((job) => ({
                ...job,
                hostId: host.id,
                hostName: host.name,
              })),
            );
            return;
          } catch (error) {
            if (signal.aborted) throw error;
            host.connected = false;
            host.error =
              error instanceof Error ? error.message : 'Host unavailable';
          }
        servers.push(
          ...snapshot.servers
            .filter((item) => item.hostId === host.id)
            .map((item) => ({...item, unavailable: true})),
        );
        retainSnapshots(host.id);
      }),
    );
    if (!current(version, user)) return snapshot;
    const hostOrder = new Map(hosts.map((host, index) => [host.id, index]));
    /** @param {{hostId?:string}} item */
    const order = (item) => hostOrder.get(item.hostId || '') ?? -1;
    servers.sort((a, b) => order(a) - order(b));
    snapshots.sort((a, b) => order(a) - order(b));
    // Drop offline readings before the first paint, even if the same ID returns.
    const keys = new Set(servers.filter(canSample).map(serverKey));
    for (const key of live.keys()) if (!keys.has(key)) live.delete(key);
    const next = {
      ...snapshot,
      games: applications,
      hosts,
      hostClockOffset,
      servers,
      snapshots,
      jobs,
      hostJobs,
      workflowUnavailable,
      live,
      active:
        jobs.find(
          (job) =>
            hosts.find((host) => host.local)?.id === job.hostId &&
            ['queued', 'running'].includes(job.state),
        ) ||
        jobs.find((job) => ['queued', 'running'].includes(job.state)) ||
        null,
      assigned: false,
    };
    snapshot = next;
    for (const complete of settled) complete();
    onChange(snapshot);
    return snapshot;
  }
  /** @param {number} version @param {import('./contracts.js').Session} user @param {AbortSignal} signal */
  async function sampleStatuses(version, user, signal) {
    if (!current(version, user) || snapshot.assigned) return snapshot;
    const eligible = snapshot.servers.filter(canSample);
    const live = new Map(snapshot.live);
    // Share one queue across four readers. Each free slot can take the next
    // server without waiting for a slow peer to finish its ten-second timeout.
    const pending = eligible.values();
    // Publish completed readings together when stragglers would otherwise
    // keep every server at "Checking". Fast polls still render only once here.
    /** @type {ReturnType<typeof setTimeout>|undefined} */
    let preview;
    function publishReadings() {
      if (!current(version, user)) return;
      snapshot = {...snapshot, live: new Map(live)};
      onChange(snapshot);
    }
    async function sample() {
      for (const server of pending) {
        if (!current(version, user)) return;
        try {
          const value = await fetchStatus(
            server.manageUrl + 'api/status',
            AbortSignal.any([signal, AbortSignal.timeout(10000)]),
          );
          if (!current(version, user)) return;
          if (value) live.set(serverKey(server), value);
          else live.delete(serverKey(server));
        } catch {
          if (!current(version, user)) return;
          live.delete(serverKey(server));
        }
        preview ??= setTimeout(publishReadings, 350);
      }
    }
    try {
      await Promise.all(
        Array.from({length: Math.min(eligible.length, 4)}, sample),
      );
    } finally {
      clearTimeout(preview);
    }
    publishReadings();
    return snapshot;
  }
  return {
    get snapshot() {
      return snapshot;
    },
    /** @param {string} hostId @param {string} route */
    route(hostId, route) {
      const host = snapshot.hosts.find((host) => host.id === hostId);
      if (!host) throw Error('This host is no longer connected.');
      return hostRoute(host, route);
    },
    /** @param {string} hostId */
    busy(hostId) {
      return !!snapshot.hostJobs.get(hostId);
    },
    /** @param {string} hostId @param {string} jobId @param {(job:import('./contracts.js').FleetJob)=>void} [complete] */
    trackJob(hostId, jobId, complete = onSettled) {
      let watched = tracked.get(hostId);
      if (!watched) tracked.set(hostId, (watched = new Map()));
      watched.set(jobId, complete);
    },
    // Inventory screens can mount while live readings are still in flight.
    // Polls and explicit refreshes share both stages of the same request.
    refresh({waitForStatus = true} = {}) {
      if (reading) return waitForStatus ? reading.complete : reading.inventory;
      const user = getSession();
      if (!user) return Promise.resolve(snapshot);
      const version = generation,
        signal = abort.signal;
      const inventory = load(version, user, signal);
      const complete = inventory.then(() =>
        sampleStatuses(version, user, signal),
      );
      reading = {inventory, complete};
      void complete
        .finally(() => {
          if (reading?.complete === complete) reading = null;
        })
        .catch(() => {});
      return waitForStatus ? complete : inventory;
    },
    reset() {
      generation++;
      abort.abort();
      abort = new AbortController();
      reading = null;
      tracked.clear();
      snapshot = empty();
    },
  };
}
