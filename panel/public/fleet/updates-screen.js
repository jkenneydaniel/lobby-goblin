import {icon} from '../icons.js';
import {serverIcon, isGameServer} from './cards.js';
import {serverKey} from './host-paths.js';
import {escapeHTML as esc, formatDate} from '../shared/view.js';
import {version, compareVersions, reportedVersion} from '../shared/versions.js';
import {mountVersionPicker} from '../shared/version-picker.js';
import {maintenanceView} from '../shared/maintenance-view.js';

export function createUpdatesScreen({model, notice}) {
  const expanded = new Set();
  let releasePicker;
  let settingsDraft = null;
  let release = null,
    host = null,
    settings = null,
    saving = false,
    selected = '',
    catalogue = null,
    problem = '',
    catalogueError = '',
    checking = false,
    loading = false,
    generation = 0,
    management = null,
    managementHost = '',
    managementBusy = false,
    managementError = '',
    managementActionError = null,
    managementTimer,
    managementGeneration = 0;
  const server = () =>
    model.snapshot.servers.find((item) => serverKey(item) === selected);
  function paint(ctx) {
    if (!ctx.isCurrent()) return;
    const focusedServer = document.activeElement?.dataset?.updateServer;
    releasePicker?.dispose();
    releasePicker = null;
    for (const element of ctx.root.querySelectorAll(
      '[data-update-disclosure]',
    )) {
      if (element.open) expanded.add(element.dataset.updateDisclosure);
      else expanded.delete(element.dataset.updateDisclosure);
    }
    ctx.render(
      `<div class="heading fleet-heading updates-heading"><h1>Updates</h1>${settings?.enabled === false ? (settings.editable ? '<button class="primary" data-open-update-settings>Configure release checks</button>' : '') : `<button class="${release?.available ? 'quiet' : 'primary'}" data-check-updates ${checking || saving ? 'disabled' : ''}>${checking ? 'Checking…' : 'Check for updates'}</button>`}</div>${problem ? `<p class="error" role="alert">${esc(problem)}</p>` : ''}<section class="updates-panel" aria-label="Lobby Goblin updates">${managementView()}<div class="updates-options">${settingsView()}${disclosure('help', 'Update help', '<p>Recovery details and copies are saved on the host automatically. If an update is interrupted, return here for its recovery actions. You don’t need to write down an update ID.</p><p>Before activation, a failed update can restore the previous management version and its saved metadata. After activation, recovery finishes the new version so it cannot overwrite newer data. If the panel stays unavailable, use the host recovery guide.</p>' + guide('Open host recovery guide'))}</div></section><section class="game-updates" aria-label="Server updates"><h2>Server updates</h2>${serverRows()}</section>`,
    );
    for (const element of ctx.root.querySelectorAll('[data-update-disclosure]'))
      ctx.on(element, 'toggle', () => {
        if (element.open) expanded.add(element.dataset.updateDisclosure);
        else expanded.delete(element.dataset.updateDisclosure);
      });
    const retry = ctx.root.querySelector('[data-retry-management]');
    if (retry) ctx.on(retry, 'click', () => loadManagement(ctx));
    const configure = ctx.root.querySelector('[data-open-update-settings]');
    if (configure)
      ctx.on(configure, 'click', () => {
        const element = ctx.root.querySelector(
          '[data-update-disclosure="settings"]',
        );
        if (element) {
          element.open = true;
          element.querySelector('input')?.focus();
        }
      });
    const checkButton = ctx.root.querySelector('[data-check-updates]');
    if (checkButton) ctx.on(checkButton, 'click', () => check(ctx, true));
    for (const button of ctx.root.querySelectorAll('[data-update-server]')) {
      if (focusedServer === button.dataset.updateServer)
        button.focus({preventScroll: true});
      ctx.on(button, 'click', async () => {
        selected =
          selected === button.dataset.updateServer
            ? ''
            : button.dataset.updateServer;
        await loadApplication(ctx);
      });
    }
    const hostPicker = ctx.root.querySelector('[data-management-host]');
    if (hostPicker)
      ctx.on(hostPicker, 'change', async (event) => {
        managementHost = event.target.value;
        management = null;
        managementError = '';
        managementActionError = null;
        paint(ctx);
        await loadManagement(ctx);
      });
    for (const button of ctx.root.querySelectorAll('[data-management-action]'))
      ctx.on(button, 'click', () =>
        managementAction(ctx, button.dataset.managementAction),
      );
    const form = ctx.root.querySelector('[data-release-settings]');
    if (form) {
      ctx.on(form, 'change', () => {
        const data = new FormData(form);
        settingsDraft = {
          enabled: data.has('enabled'),
          channel: data.get('channel'),
          revision: settingsDraft?.revision ?? settings.revision,
        };
      });
      ctx.on(form, 'submit', async (event) => {
        event.preventDefault();
        if (saving) return;
        const data = new FormData(form);
        saving = true;
        problem = '';
        paint(ctx);
        try {
          settings = await ctx.request('/updates/settings', {
            method: 'POST',
            body: {
              enabled: data.has('enabled'),
              channel: data.get('channel'),
              revision: settingsDraft?.revision ?? settings.revision,
            },
          });
          settingsDraft = null;
          release = await ctx.request(
            settings.enabled ? '/updates/check' : '/updates',
            settings.enabled ? {method: 'POST', body: {}} : {},
          );
          if (ctx.isCurrent()) notice('Release settings saved.');
        } catch (error) {
          if (ctx.isCurrent()) problem = error.message;
        } finally {
          saving = false;
          paint(ctx);
        }
      });
    }
    const select = ctx.root.querySelector('[data-release-choice]');
    if (select)
      ctx.on(select, 'change', () => {
        const choice = catalogue.choices.find(
            (value) => (value.image || value.version) === select.value,
          ),
          link = ctx.root.querySelector('[data-version-notes]');
        if (choice) link.href = choice.notesUrl;
      });
    if (select && catalogue?.choices?.length) {
      const installed = reportedVersion(
        model.snapshot.live.get(server()?.hostId + ':' + server()?.id)?.version,
      );
      const current = catalogue.choices.find(
        (choice) => choice.version === installed,
      );
      select.value = current ? current.image || current.version : '';
      if (current?.notesUrl)
        ctx.root.querySelector('[data-version-notes]').href = current.notesUrl;
      releasePicker = mountVersionPicker(select, {
        choices: catalogue.choices.map((choice, index) => ({
          value: choice.image || choice.version,
          display: choice.version,
          label: select.options[index].textContent,
        })),
        signal: ctx.signal,
      });
    }
  }
  const selectedHost = () =>
    model.snapshot.hosts.find((value) => value.id === managementHost) ||
    model.snapshot.hosts.find((value) => value.local);
  const managementRoute = () =>
    model.route(selectedHost()?.id, '/management-update');
  const targetVersion = () =>
    release?.latest?.tag?.replace(/^v/, '') ||
    (selectedHost()?.local ? '' : release?.current);
  const guide = (label) =>
    `<a href="https://github.com/jkenneydaniel/lobby-goblin/blob/main/docs/MANAGEMENT_UPDATES.md" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
  function disclosure(key, title, body) {
    return `<details data-update-disclosure="${esc(key)}"${expanded.has(key) ? ' open' : ''}><summary>${esc(title)}</summary>${body}</details>`;
  }
  function settingsView() {
    if (!settings) return '';
    const draft = settingsDraft || settings;
    return disclosure(
      'settings',
      'Update settings',
      `${settings.editable ? `<form data-release-settings><label class="check"><input type="checkbox" name="enabled" ${draft.enabled ? 'checked' : ''} ${saving ? 'disabled' : ''}> Check for updates automatically</label><label>Release channel<select name="channel" ${saving ? 'disabled' : ''}><option value="stable" ${draft.channel === 'stable' ? 'selected' : ''}>Stable releases</option><option value="preview" ${draft.channel === 'preview' ? 'selected' : ''}>Preview and stable releases</option></select></label><p class="hint">Automatic checks run every six hours.</p><button type="submit" ${saving ? 'disabled' : ''}>${saving ? 'Saving…' : 'Save settings'}</button></form>` : '<p>Release checks are configured by the host administrator.</p>'}`,
    );
  }
  function managementView() {
    const update = management?.update;
    const busy =
      managementBusy || ['planning', 'running'].includes(update?.state);
    const current =
      management?.currentVersion ||
      (selectedHost()?.local ? release?.current : selectedHost()?.version) ||
      host?.version;
    const target = targetVersion();
    const knownVersions = version(target) && version(current);
    const available = knownVersions && compareVersions(target, current) > 0;
    const terminal = ['complete', 'rolled-back', 'failed'].includes(
      update?.state,
    );
    const title =
      (available && terminal ? 'Update available' : '') ||
      {
        planning: 'Preparing update…',
        reviewed: 'Ready to install',
        running: 'Updating Lobby Goblin…',
        attention: 'Update needs attention',
        complete: 'Update complete',
        'rolled-back': 'Previous version restored',
        failed: 'Review failed',
      }[update?.state] ||
      (release?.error
        ? 'Could not check updates'
        : available
          ? 'Update available'
          : knownVersions || release?.state === 'current'
            ? 'Up to date'
            : release?.state === 'disabled'
              ? 'Release checks are off'
              : checking || !release
                ? 'Checking for updates…'
                : 'No release available');
    const canReview =
      management?.supported && !busy && (!update || terminal) && available;
    const label = {
      apply: 'Install update',
      cancel: 'Cancel review',
      resume: 'Resume update',
      rollback: 'Restore previous version',
      reset: 'Reset failed review',
    };
    let explanation = '';
    if (update?.state === 'reviewed')
      explanation =
        update.expires <= Date.now()
          ? 'This review expired. Cancel it and review the update again.'
          : 'The panel will restart briefly. Your game servers keep running. Recovery copies are saved automatically.';
    else if (update?.state === 'running')
      explanation = ''; // The maintenance view owns the reconnecting state.
    else if (update?.state === 'attention')
      explanation = update.cleanupRequired
        ? 'The update is installed. Resume to finish cleanup.'
        : update.actions?.includes('reset')
          ? 'The update did not start. Reset the review to try again.'
          : update.actions?.includes('rollback')
            ? 'The update paused before activation. Resume it or restore the previous version using the recovery copy.'
            : update.actions?.includes('resume')
              ? 'The new version has been activated. Resume to finish recovery without overwriting newer panel data.'
              : 'The coordinator stopped before its outcome could be confirmed. The host administrator must inspect the saved recovery records before retrying.';
    else if (update?.state === 'rolled-back')
      explanation =
        'The previous management version and its metadata were restored. Your game servers and worlds were left alone.';
    else if (update?.state === 'failed')
      explanation =
        'The release could not be reviewed. Try again or open Update help.';
    if (['attention', 'failed'].includes(update?.state) && update.diagnostic)
      explanation = update.diagnostic.message + ' ' + update.diagnostic.action;
    return `<div class="management-update"><div class="updates-summary"><div><h2>Lobby Goblin</h2><p class="updates-version">${current ? `Installed ${esc(current)}` : 'Reading installed version…'}${available && (!update || terminal) ? ` <span>→ ${esc(target)}</span>` : update?.version && !['complete', 'rolled-back'].includes(update.state) ? ` <span>→ ${esc(update.version)}</span>` : ''}</p></div><p class="status ${settings?.enabled === false || busy || available || ['attention', 'failed'].includes(update?.state) ? 'attention' : ''}" role="status">${esc(title)}</p></div>${settings?.enabled && release?.checkedAt ? `<p class="update-checked">${settings.channel === 'preview' ? 'Preview and stable releases' : 'Stable releases'} · Checked ${esc(formatDate(release.checkedAt))}</p>` : ''}${model.snapshot.hosts.length > 1 ? `<label class="updates-host">Host<select data-management-host ${managementBusy ? 'disabled' : ''}>${model.snapshot.hosts.map((value) => `<option value="${esc(value.id)}" ${selectedHost()?.id === value.id ? 'selected' : ''}>${esc(value.name)}</option>`).join('')}</select></label>` : ''}${managementError ? `<p class="error" role="alert">${esc(managementError)}</p>${!management ? '<button data-retry-management>Retry update controls</button>' : ''}` : ''}${release?.error ? `<p class="error" role="alert">${esc(release.error)}</p>` : ''}${explanation ? `<p>${esc(explanation)}</p>` : ''}${update?.state === 'running' ? maintenanceView({updating: true}) : ''}${update?.state === 'attention' ? '<p class="hint">Your recovery details are saved on the host. You don’t need to write down an update ID.</p>' : ''}${update?.actions?.includes('inspect') ? guide('Open host recovery guide') : ''}<div class="actions updates-actions">${(
      update?.actions || []
    )
      .filter((action) => label[action])
      .map(
        (action) =>
          `<button class="${action === 'apply' ? 'primary' : ''}" data-management-action="${esc(action)}" ${busy || (action === 'apply' && update.expires <= Date.now()) ? 'disabled' : ''}>${label[action]}</button>`,
      )
      .join(
        '',
      )}${canReview ? `<button class="primary" data-management-action="plan">Review update</button>` : ''}${release?.latest ? `<a href="${esc(release.latest.url)}" target="_blank" rel="noopener noreferrer">Release notes</a>` : ''}</div>${management?.supported === false ? `<p class="updates-setup">This host needs a one-time setup before panel updates can be installed. ${guide('Set up panel updates')}</p>` : !management && !managementError ? '<p class="hint">Checking update controls…</p>' : ''}${canReview ? '<p class="hint">Panel updates keep your game servers running.</p>' : ''}${update?.id ? disclosure('update', terminal ? 'Last update details' : 'Update details', `<dl class="updates-details"><div><dt>Update reference</dt><dd><code>${esc(update.id)}</code></dd></div>${update.phase ? `<div><dt>Stage</dt><dd>${esc(update.phase)}</dd></div>` : ''}${update.services ? `<div><dt>Scope</dt><dd>${update.services.management} panel services · ${update.services.applications} game containers preserved</dd></div>` : ''}${update.state === 'reviewed' ? `<div><dt>Review expires</dt><dd>${esc(formatDate(update.expires))}</dd></div>` : ''}${update.image ? `<div><dt>Verified runtime image</dt><dd><code>${esc(update.image)}</code></dd></div>` : ''}</dl>${update.message ? `<p>${esc(update.message)}</p>` : ''}`) : ''}</div>`;
  }
  function pollManagement(ctx) {
    clearTimeout(managementTimer);
    if (
      ctx.isCurrent() &&
      (managementBusy ||
        ['planning', 'running'].includes(management?.update?.state))
    )
      managementTimer = setTimeout(() => loadManagement(ctx), 2000);
  }
  async function loadManagement(ctx) {
    const version = ++managementGeneration;
    clearTimeout(managementTimer);
    try {
      const value = await ctx.request(managementRoute());
      if (version !== managementGeneration || !ctx.isCurrent()) return;
      management = value;
      if (value.update?.requestId === managementActionError?.requestId)
        managementActionError = null;
      managementError = managementActionError?.message || '';
    } catch (error) {
      if (version !== managementGeneration || !ctx.isCurrent()) return;
      if (['planning', 'running'].includes(management?.update?.state))
        managementError = ''; // Expected disconnect; keep the goblin progress view.
      else {
        management = null;
        managementError = error.message;
      }
    }
    paint(ctx);
    pollManagement(ctx);
  }
  async function managementAction(ctx, action) {
    if (managementBusy) return;
    if (
      action !== 'plan' &&
      !(await ctx.confirm(
        action === 'apply'
          ? 'Install Lobby Goblin update?'
          : action === 'cancel'
            ? 'Cancel this review?'
            : action === 'reset'
              ? 'Reset this review?'
              : 'Recover this update?',
        action === 'apply'
          ? 'The panel will restart briefly. Game servers keep running and their worlds are preserved. Recovery copies and progress are saved automatically; if interrupted, return to Updates for the safe recovery actions.'
          : action === 'cancel'
            ? 'Review the release again when you are ready to install.'
            : action === 'reset'
              ? 'Clear the failed review so you can try again.'
              : 'The panel may restart during recovery. Game servers and their worlds are preserved.',
        action === 'apply' ? 'Install update' : 'Confirm',
      ))
    )
      return;
    const requestId = Array.from(
      crypto.getRandomValues(new Uint8Array(16)),
      (value) => value.toString(16).padStart(2, '0'),
    ).join('');
    const body =
      action === 'plan'
        ? {action, version: targetVersion(), requestId}
        : {action, id: management.update.id, confirm: true, requestId};
    managementBusy = true;
    managementError = '';
    managementActionError = null;
    management = {
      ...management,
      update: {
        ...(action === 'plan' ? {version: body.version} : management?.update),
        state: action === 'plan' ? 'planning' : 'running',
        message: 'Starting the update…',
      },
    };
    paint(ctx);
    try {
      management = await ctx.request(managementRoute(), {method: 'POST', body});
    } catch (error) {
      // A disconnected response may mean the fixed helper already started.
      // Read status; never automatically resubmit an install.
      managementActionError = {requestId, message: error.message};
      managementError = error.message + ' Checking retained update status…';
    } finally {
      managementBusy = false;
      await loadManagement(ctx);
    }
  }
  function serverRows() {
    const {servers, hosts, live} = model.snapshot;
    const entries = servers.filter(
      (item) =>
        item.state !== 'removed' && (isGameServer(item) || item.updates),
    );
    if (!entries.length)
      return `<p>${hosts.some((host) => !host.connected) ? 'Some hosts are unavailable. Reconnect them to see their servers.' : 'No servers with release information.'}</p>`;
    return (
      '<div class="update-list">' +
      entries
        .map((item) => {
          const key = serverKey(item),
            open = key === selected;
          const offline =
            item.unavailable ||
            !hosts.find((h) => h.id === item.hostId)?.connected;
          const version = live.get(key)?.version;
          const supported = !!item.updates;
          const stable = open && !catalogue?.stale && catalogue?.stable;
          const installed = reportedVersion(version);
          const comparison =
            stable && installed && reportedVersion(stable) === stable
              ? compareVersions(stable, installed)
              : null;
          const releaseStatus =
            comparison === null
              ? ''
              : comparison > 0
                ? 'Newer stable · ' + stable
                : comparison === 0
                  ? 'Matches stable'
                  : 'Ahead of stable';
          const controls = offline
            ? 'Host unavailable'
            : !supported
              ? 'No release catalogue'
              : `<button class="quiet" data-update-server="${esc(key)}" aria-expanded="${open}" aria-label="Releases for ${esc(item.name)} on ${esc(item.hostName)}">${open ? 'Hide releases' : 'Releases'} ${icon('chevron-down')}</button>
       <a class="button" href="${esc(item.manageUrl)}#${esc(item.updates.target)}">Manage updates ${icon('arrow-up-right')}</a>`;
          return `<div class="update-entry">
        <div class="update-row">${serverIcon(item)}
        <div><strong>${esc(item.name)}</strong><small>${esc(item.applicationName || item.game)} · ${esc(item.hostName)}</small></div>
        <span class="game-version">${offline ? '' : version ? 'Installed ' + esc(version) : 'Version unavailable'}${!offline && releaseStatus ? `<small>${esc(releaseStatus)}</small>` : ''}</span>
        <div class="game-controls">${controls}</div></div>
        ${open && supported && !offline ? `<div data-application-releases>${loading ? '<p role="status">Checking releases…</p>' : catalogueError ? `<p class="error" role="alert">${esc(catalogueError)}</p>` : applicationView(item, catalogue)}</div>` : ''}
        </div>`;
        })
        .join('') +
      '</div>'
    );
  }
  function applicationView(item, data) {
    if (!data) return '';
    if (data.stale) return `<p role="status">${esc(data.error)}</p>`;
    const status = model.snapshot.live.get(serverKey(item));
    const metadata = disclosure(
      'application-details-' + item.hostId + ':' + item.id,
      'Version details',
      `<p class="hint">Container image: <code>${esc(item.image || status?.image || 'Unavailable')}</code></p><p class="hint">${esc(data.source)} · Checked ${esc(formatDate(data.checkedAt))}</p>`,
    );
    if (item.updates.view === 'news')
      return (
        `<p>Announcements do not confirm that a server update is available.</p>${data.news.map((news) => `<article><h3><a href="${esc(news.url)}" target="_blank" rel="noopener noreferrer">${esc(news.title)}</a></h3><p class="hint">${esc(formatDate(news.published))}</p><p>${esc(news.text)}</p></article>`).join('')}` +
        metadata
      );
    const runtimeSoftware = data.software?.mode === 'runtime';
    if (!Array.isArray(data.choices))
      return '<p role="status">Release catalogue unavailable. Reopen releases to retry.</p>';
    const choices = data.choices
      .map(
        (choice) =>
          `<option value="${esc(runtimeSoftware ? choice.version : choice.image)}">${esc(choice.version)}${!runtimeSoftware && choice.imageRevision != null ? ' · image revision ' + esc(choice.imageRevision) : ''} · ${esc(choice.channel)}</option>`,
      )
      .join('');
    return (
      `<p>Latest stable: <strong>${esc(data.stable)}</strong>${data.experimental ? ' · Experimental: ' + esc(data.experimental) : ''}</p><label>${runtimeSoftware ? 'Available software version' : 'Published server version'}<select data-release-choice ${data.choices.length ? '' : 'disabled'}>${choices || '<option>No verified versions available</option>'}</select></label>${data.imageError ? `<p>${esc(data.imageError)}</p>` : ''}<a data-version-notes href="${esc(data.choices[0]?.notesUrl || data.notesUrl)}" target="_blank" rel="noopener noreferrer">Version changes</a><p class="hint">${runtimeSoftware ? 'Review and install a software version in the server’s update controls.' : 'This catalogue is read-only. Only verified compatible server images are listed.'}</p>` +
      metadata
    );
  }
  async function loadApplication(ctx) {
    const item = server(),
      version = ++generation;
    catalogue = null;
    catalogueError = '';
    loading = !!item?.updates;
    paint(ctx);
    if (!loading) return;
    try {
      const value = await ctx.request(
        model.route(
          item.hostId,
          '/application-releases?serverId=' + encodeURIComponent(item.id),
        ),
      );
      if (version === generation && ctx.isCurrent()) catalogue = value;
    } catch (error) {
      if (version === generation && ctx.isCurrent())
        catalogueError = error.message;
    } finally {
      if (version === generation) {
        loading = false;
        paint(ctx);
      }
    }
  }
  async function check(ctx, force = false) {
    if (checking) return;
    checking = true;
    problem = '';
    paint(ctx);
    try {
      [release, host, settings] = await Promise.all([
        ctx.request(
          force ? '/updates/check' : '/updates',
          force ? {method: 'POST', body: {}} : {},
        ),
        ctx.request('/status'),
        ctx.request('/updates/settings'),
      ]);
      if (force && ctx.isCurrent()) notice('Update check complete.');
    } catch (error) {
      if (ctx.isCurrent()) problem = error.message;
    } finally {
      checking = false;
      paint(ctx);
    }
  }
  return {
    async mount(ctx) {
      await model.refresh();
      await check(ctx);
      await loadManagement(ctx);
    },
    async refresh(ctx, options) {
      if (options.reason === 'model') return;
      if (options.reason === 'reload') {
        await check(ctx);
        await loadManagement(ctx);
      }
    },
    dispose() {
      releasePicker?.dispose();
      generation++;
      selected = '';
      catalogue = null;
      loading = false;
      managementGeneration++;
      clearTimeout(managementTimer);
    },
  };
}
