import {navigationAllowed} from '../shared/access.js';
import {createSessionController} from '../shared/session.js';
import {createScreenRouter} from '../shared/screens.js';
import {escapeHTML as esc} from '../shared/view.js';
import {mountProductShell} from '../shell.js';
import {createApi, pollEvery} from '../client.js';
import {createServerDialog} from './creation.js';
import {createFleetModel} from './model.js';
import {createFleetScreens} from './screen-controllers.js';
import {createFleetAuth} from './auth.js';

const $ = (selector) => document.querySelector(selector);
let session = null;
const navigation = [
  {id: 'servers', label: 'Servers', icon: 'server'},
  {id: 'library', label: 'Snapshot library', icon: 'folder', ownerOnly: true},
  {id: 'storage', label: 'Server storage', icon: 'database', adminOnly: true},
  {
    id: 'hosts',
    label: 'Hosts',
    icon: 'device-desktop',
    ownerOnly: true,
    group: 'Administration',
  },
  {
    id: 'host',
    label: 'Host settings',
    icon: 'settings',
    ownerOnly: true,
    group: 'Administration',
  },
  {
    id: 'updates',
    label: 'Updates',
    icon: 'refresh',
    adminOnly: true,
    group: 'Administration',
  },
  {
    id: 'operations',
    label: 'Operations',
    icon: 'clock',
    adminOnly: true,
    group: 'Administration',
  },
  {
    id: 'access',
    label: 'Accounts',
    icon: 'users',
    group: 'Administration',
    adminOnly: true,
    permission: 'account.self',
  },
];
const shell = mountProductShell({
  area: 'fleet',
  onboarding: true,
  navigation,
  onLogout: () => $('#logout').click(),
});
const request = createApi({
  getSession: () => session,
  onUnauthorized: () => {
    sessionController.set(null);
    auth.showSignIn();
    authenticated();
  },
});
const api = async (route, body) => {
  const user = session;
  const result = await request(
    route,
    body === undefined ? {} : {method: 'POST', body},
  );
  if (session !== user)
    throw new DOMException('This dialog has closed.', 'AbortError');
  return result;
};
const sessionController = createSessionController({
  request,
  onChange(value) {
    if (!value || session?.username !== value.username) {
      $('#server-fleet-count').textContent = '';
      $('#new-server').disabled = $('#library-create').disabled = true;
      for (const id of [
        'servers',
        'snapshots',
        'accounts',
        'operation-history',
        'storage-view',
        'updates-view',
        'jobs',
      ])
        $('#' + id).replaceChildren();
      $('.operations').hidden = true;
      model.reset();
      screenRouter.reset();
      creation.cancel();
    }
    session = value;
    shell.session(value);
  },
});
function error(message, target = '#error') {
  const node = $(target);
  node.textContent = message;
  node.hidden = !message;
  if (target === '#error') shell.notify(message, {error: true, source: target});
}
function notice(message) {
  $('#notice').textContent = message;
  $('#notice').hidden = !message;
  shell.notify(message);
}
const model = createFleetModel({
  includeWorkflows: true,
  request,
  getSession: () => session,
  onSettled: (job) =>
    shell.notify(job.message, {error: job.state !== 'succeeded'}),
  onChange(value) {
    const servers = value.servers.length,
      hosts = new Set(value.servers.map((server) => server.hostId)).size;
    $('#server-fleet-count').textContent = value.assigned
      ? `${servers} assigned ${servers === 1 ? 'server' : 'servers'}`
      : `${servers} ${servers === 1 ? 'server' : 'servers'}${hosts ? ` across ${hosts} ${hosts === 1 ? 'host' : 'hosts'}` : ''}`;
    $('#new-server').disabled = $('#library-create').disabled =
      !value.hosts.some(
        (host) =>
          host.connected && host.aligned !== false && !model.busy(host.id),
      );
    shell.status({
      ready: value.assigned || value.hosts.some((host) => host.connected),
    });
    shell.operation(value.active);
    shell.attention(
      'operations',
      value.workflowUnavailable ? 'Workflow progress unavailable' : '',
    );
    const principal = session;
    shell.recovery(
      value.jobs,
      async (job, operation) => {
        if (session !== principal || session?.role !== 'admin') return;
        if (job.source) {
          if (!job.sourceId)
            throw Error(
              'The workflow identity is unavailable. Reload before reviewing it.',
            );
          await api(model.route(job.hostId, '/operations/recovery'), {
            source: job.source,
            id: job.sourceId,
            operation,
            confirm: true,
          });
        } else
          await api(model.route(job.hostId, '/jobs/recovery'), {
            id: job.id,
            operation,
            confirm: true,
          });
        await refresh();
      },
      {admin: session?.role === 'admin'},
    );
    $('.operations').hidden = !value.jobs.length;
    $('#jobs').innerHTML = value.jobs
      .slice()
      .sort((a, b) => String(b.started).localeCompare(String(a.started)))
      .slice(0, 12)
      .map(
        (job) =>
          `<div class="job"><div><strong>${esc(job.hostName)} · ${esc(job.action)}</strong><small>${esc(job.message)}</small></div><span>${esc(job.state)}</span></div>`,
      )
      .join('');
    // Only inventory screens need the intermediate host and status samples.
    // Other screens own their initial read and explicit or scheduled reload.
    if (['servers', 'hosts', 'host', 'library'].includes(screenRouter.current))
      void screenRouter.refresh({reason: 'model'});
  },
});
const creation = createServerDialog({
  api,
  getHosts: () => model.snapshot.hosts,
  getSnapshots: () => model.snapshot.snapshots,
  refreshSnapshots: () =>
    model.refresh({waitForStatus: false, visible: new Set()}),
  hostBusy: (id) => model.busy(id),
  routeFor: (id, route) => model.route(id, route),
  error,
  notice,
  selectView,
  onCreated(hostId, job) {
    model.trackJob(hostId, job.id);
    return refresh();
  },
});
const screenRouter = createScreenRouter({
  factories: createFleetScreens({
    model,
    getSession: () => session,
    sessionController,
    creation,
    error,
    notice,
    onReady: async () => {
      authenticated();
      if (session) await load();
      else auth.showSignIn();
    },
  }),
  root: (id) =>
    document.getElementById(
      {
        servers: 'servers',
        library: 'snapshots',
        storage: 'storage-view',
        access: 'accounts',
        host: 'host-view',
        operations: 'operation-history',
        updates: 'updates-view',
        hosts: 'hosts-view',
        welcome: 'onboarding',
      }[id],
    ),
  request,
  confirm: (...args) => shell.confirm(...args),
  onError: (problem) => error(problem.message),
});
function needsWelcome() {
  return session?.role === 'admin' && session.onboarding?.completed === false;
}
function authenticated() {
  shell.session(session);
  $('#session-loading').hidden = true;
  const signed = !!session;
  $('#auth').hidden = signed;
  $('#dashboard').hidden = !signed || needsWelcome();
  $('#onboarding').hidden = !needsWelcome();
  $('#account').hidden = !signed;
  $('#username').textContent = session?.username || '';
  document
    .querySelectorAll('[data-admin]')
    .forEach((node) => (node.hidden = session?.role !== 'admin'));
}
function selectView(destination) {
  let [next, parameters] = destination.split('?');
  next = navigation.some(
    (item) => item.id === next && navigationAllowed(item, session),
  )
    ? next
    : 'servers';
  const host = new URLSearchParams(parameters).get('host');
  const route =
    ['host', 'servers'].includes(next) && /^[a-f0-9]{32}$/.test(host || '')
      ? host
      : '';
  document.title =
    'Lobby Goblin · ' + navigation.find((item) => item.id === next).label;
  if (screenRouter.current !== next) window.scrollTo(0, 0);
  shell.active(next);
  history.replaceState(null, '', '/#' + next + (route ? '?host=' + route : ''));
  for (const item of navigation) {
    document.getElementById(item.id + '-view').hidden = item.id !== next;
  }
  const opened = screenRouter.open(next, {route});
  if (next === 'access' && parameters === 'security')
    void opened.then(() =>
      $('#accounts .account-workspace')?.dispatchEvent(new Event('security')),
    );
  return opened;
}
async function refresh(poll = false) {
  if (!session || needsWelcome()) return;
  try {
    const visible = new Set();
    if (poll && screenRouter.current === 'servers' && !document.hidden) {
      for (const element of $('#servers').querySelectorAll('[data-sample]'))
        if (!element.closest('[hidden]')) visible.add(element.dataset.sample);
    }
    await model.refresh(
      poll
        ? {
            visible,
            waitForStatus: false,
            library:
              screenRouter.current === 'library' || $('#create-dialog').open,
          }
        : {},
    );
    // Inventory screens already received the new snapshot via onChange.
    if (!['servers', 'library'].includes(screenRouter.current))
      await screenRouter.refresh({reason: 'poll'});
    if (session) error('');
  } catch (problem) {
    if (session) error(problem.message);
  }
}
async function load() {
  if (needsWelcome()) return screenRouter.open('welcome');
  return selectView(location.hash.slice(1) || 'servers');
}
addEventListener('hashchange', () => {
  if (session && !needsWelcome()) void selectView(location.hash.slice(1));
});
const auth = createFleetAuth({
  sessionController,
  request,
  error,
  authenticated,
  load,
  onSignedOut() {
    model.reset();
    screenRouter.reset();
    creation.cancel();
  },
});
await auth.bootstrap();
pollEvery(
  () => refresh(true),
  2500,
  () =>
    model.snapshot.active || model.tracking
      ? 2500
      : document.hidden
        ? 30000
        : 5000,
);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void refresh();
});
