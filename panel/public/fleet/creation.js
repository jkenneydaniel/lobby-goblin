import {hostRoute} from './hosts.js';
import {sameImageReference} from '../client.js';
import {escapeHTML as esc, formatDate} from '../shared/view.js';
// A paired host can require consent, but cannot inject markup or scripts.
export function termsField(terms) {
  if (!terms) return '';
  if (!/^https:\/\/[a-z0-9.-]+\/[a-zA-Z0-9_./-]+$/.test(terms.url))
    throw Error('The host provided an unsupported agreement link.');
  return `<p class="hint">Review the <a href="${esc(terms.url)}" target="_blank" rel="noopener noreferrer">${esc(terms.label)}</a> before continuing.</p>
    <label class="check"><input type="checkbox" name="acceptedTerms" value="${esc(terms.id)}" required><span>I agree to the ${esc(terms.label)}. ${esc(terms.notice)}</span></label>`;
}
export function createServerDialog({
  api,
  getHosts,
  getSnapshots,
  refreshSnapshots,
  hostBusy,
  routeFor,
  error,
  notice,
  selectView,
  onCreated,
}) {
  const $ = (selector) => document.querySelector(selector);
  let creationGames = [],
    creationRevision = 0;
  function creationBody(f) {
    const body = {
      ...Object.fromEntries(new FormData(f)),
      autoStart:
        f.elements.snapshotId.value && $('#manual-clone').checked
          ? 'manual-clone'
          : f.elements.autoStart.checked,
    };
    if (f.elements.softwareMode.disabled && f.elements.softwareMode.value)
      body.softwareMode = f.elements.softwareMode.value;
    return body;
  }
  const snapshotDate = (snapshot) =>
    Number.isFinite(Date.parse(snapshot.created))
      ? formatDate(snapshot.created)
      : 'Unknown date';
  function matchesImage(image, current, previous) {
    return (
      sameImageReference(image, current) ||
      (Array.isArray(previous) &&
        previous.some((source) => sameImageReference(image, source)))
    );
  }
  function runtimeSnapshot(snapshot, game) {
    return (
      game.runtimeImage &&
      matchesImage(
        snapshot.image,
        game.runtimeImage,
        game.runtimeSnapshotImages,
      )
    );
  }
  function compatibleSnapshots(game) {
    if (!game) return [];
    return getSnapshots().filter(
      (snapshot) =>
        snapshot.hostId === $('#create').elements.hostId.value &&
        snapshot.game === game.id &&
        (matchesImage(snapshot.image, game.image, game.snapshotImages) ||
          runtimeSnapshot(snapshot, game)) &&
        !snapshot.unavailable,
    );
  }
  function clearSnapshotContext() {
    $('#snapshot-context').hidden = true;
    $('#snapshot-context').replaceChildren();
  }
  function configureCreation(keepSnapshot = '') {
    const f = $('#create'),
      game = creationGames.find((game) => game.id === f.elements.game.value);
    if (!game) return;
    const policy = game.creation;
    const isGame = !game.kind || game.kind === 'game';
    $('#starting-data-label').textContent = isGame
      ? 'Starting world'
      : 'Starting data';
    f.elements.maxPlayers.closest('label').hidden = !isGame;
    f.elements.maxPlayers.disabled = !isGame;
    if (!policy)
      throw Error('Update this host to provide its game creation options.');
    f.elements.seed.closest('label').hidden = !isGame || policy.seed === false;
    f.elements.seed.min = String(policy.seed?.min || 1);
    f.elements.seed.max = String(policy.seed?.max || 4294967295);
    f.elements.seed.placeholder = 'Random';
    f.elements.seed.title = `Enter a seed from ${f.elements.seed.min} to ${f.elements.seed.max}, or leave blank for a random seed.`;
    const choices = game.softwareModes || [];
    $('#software-mode-field').hidden = choices.length < 2;
    f.elements.softwareMode.disabled = choices.length < 2;
    f.elements.softwareMode.innerHTML = choices
      .map(
        (key) =>
          `<option value="${esc(key)}">${esc(key === (game.runtimeKey || 'runtime') ? game.runtimeLabel || 'Latest stable, then choose versions' : key === 'image' ? 'Bundled with the image' : 'Existing installation method (compatible default)')}</option>`,
      )
      .join('');
    f.elements.softwareMode.value = game.defaultSoftwareMode || 'image';
    f.elements.cpu.value = game.cpu;
    f.elements.memoryGiB.value = game.memoryGiB;
    f.elements.memoryGiB.min = policy.minMemoryGiB;
    f.elements.memoryGiB.max = policy.maxMemoryGiB;
    if (isGame) {
      f.elements.maxPlayers.value = policy.defaultPlayers;
      f.elements.maxPlayers.max = policy.maxPlayers;
    }
    $('#creation-fields').innerHTML = policy.fields
      .map(
        (field) =>
          `<label>${esc(field.label)}<input name="${esc(field.key)}" type="${field.control === 'range' ? 'range' : 'number'}" min="${esc(field.min)}" max="${esc(field.max)}" step="${esc(field.step)}" value="${esc(field.default)}" required>${field.control === 'range' ? `<output>${esc(field.default)}</output>` : ''}</label>`,
      )
      .join('');
    $('#creation-fields').insertAdjacentHTML(
      'beforeend',
      termsField(policy.terms),
    );
    f.elements.snapshotId.innerHTML =
      `<option value="">${isGame ? 'New world' : 'New application data'}</option>` +
      compatibleSnapshots(game)
        .map(
          (snapshot) =>
            `<option value="${esc(snapshot.id)}">${esc(snapshot.title)} — ${esc(snapshot.sourceName)} · ${esc(snapshotDate(snapshot))}</option>`,
        )
        .join('');
    f.elements.snapshotId.value = keepSnapshot;
    cloneChanged();
    $('#creation-help').textContent =
      `${game.name} ${game.version}. Ports are allocated automatically. ${policy.help || ''}`;
  }
  function startupChanged() {
    const form = $('#create');
    const manual = $('#manual-clone').checked;
    form.elements.autoStart.disabled = manual;
    form.elements.autoStart.closest('label').hidden = manual;
    $('#manual-clone-help').hidden = !manual;
  }
  $('#manual-clone').onchange = startupChanged;
  function cloneChanged() {
    const f = $('#create'),
      clone = !!f.elements.snapshotId.value,
      game = creationGames.find((game) => game.id === f.elements.game.value),
      snapshot = compatibleSnapshots(game).find(
        (item) => item.id === f.elements.snapshotId.value,
      );
    clearSnapshotContext();
    if (snapshot) {
      const list = document.createElement('dl'),
        host = getHosts().find((item) => item.id === snapshot.hostId);
      for (const [label, value] of [
        ['Snapshot', snapshot.title],
        ['Source server', snapshot.sourceName],
        ['Saved', snapshotDate(snapshot)],
        ['Snapshot host', host?.name || snapshot.hostName],
      ]) {
        const term = document.createElement('dt'),
          detail = document.createElement('dd');
        term.textContent = label;
        detail.textContent = value;
        list.append(term, detail);
      }
      $('#snapshot-context').append(list);
      $('#snapshot-context').hidden = false;
    }
    if (f.elements.acceptedTerms) f.elements.acceptedTerms.checked = false;
    $('#clone-note').hidden = !clone;
    if (!clone) $('#manual-clone').checked = false;
    startupChanged();
    if (clone && game?.runtimeImage) {
      f.elements.softwareMode.value =
        snapshot && runtimeSnapshot(snapshot, game)
          ? game.runtimeKey || 'runtime'
          : game.defaultSoftwareMode || 'image';
    }
    f.elements.softwareMode.disabled =
      clone || (game?.softwareModes?.length || 0) < 2;
    f.elements.seed.disabled = clone || f.elements.seed.closest('label').hidden;
    for (const field of game?.creation?.fields || [])
      f.elements[field.key].disabled = clone && field.lockOnClone === true;
  }
  async function creationHostChanged(snapshot = null) {
    clearSnapshotContext();
    const hosts = getHosts();
    const revision = ++creationRevision,
      f = $('#create'),
      host = hosts.find((h) => h.id === f.elements.hostId.value);
    f.elements.game.disabled = true;
    f.elements.snapshotId.disabled = true;
    f.elements.snapshotId.replaceChildren();
    $('#clone-note').hidden = true;
    $('#create-submit').disabled = true;
    error('', '#creation-error');
    $('#creation-host-help').textContent = 'Checking the selected host…';
    try {
      if (!host?.connected || host.aligned === false)
        throw Error('Connect and update this host before creating a server.');
      const [data] = await Promise.all([
        api(hostRoute(host, '/catalog')),
        refreshSnapshots(),
      ]);
      if (revision !== creationRevision) return;
      creationGames = data.games;
      f.elements.game.innerHTML = creationGames
        .map((g) => `<option value="${esc(g.id)}">${esc(g.name)}</option>`)
        .join('');
      if (!creationGames.length)
        throw Error('No applications are available on this host.');
      if (snapshot) {
        const game = creationGames.find((item) => item.id === snapshot.game);
        if (
          !game ||
          !compatibleSnapshots(game).some((item) => item.id === snapshot.id)
        ) {
          f.elements.game.value = '';
          f.elements.snapshotId.replaceChildren();
          $('#creation-host-help').textContent = host.name;
          error(
            'This snapshot is incompatible with the applications currently available on this host. Close this dialog and select a compatible snapshot.',
            '#creation-error',
          );
          return;
        }
        f.elements.game.value = game.id;
        f.elements.name.value = snapshot.title.slice(0, 75) + ' copy';
      }
      configureCreation(snapshot?.id);
      f.elements.game.disabled = false;
      f.elements.snapshotId.disabled = false;
      $('#creation-host-help').textContent = Number.isFinite(
        data.memoryBudgetGiB,
      )
        ? `${host.name} has a ${data.memoryBudgetGiB} GiB managed memory budget. Each server uses another 1 GiB for its controller.`
        : 'This application and its data will be created on ' + host.name + '.';
      if (getHosts().find((item) => item.id === host.id)?.snapshotsUnavailable)
        $('#creation-host-help').textContent +=
          ' The snapshot library is unavailable. You can still start with new data.';
      $('#create-submit').textContent = 'Create on ' + host.name;
      $('#create-submit').disabled = hostBusy(host.id);
    } catch (e) {
      if (revision === creationRevision) {
        error(e.message, '#creation-error');
        $('#creation-host-help').textContent = 'Choose an available host.';
      }
    }
  }
  async function openCreate(snapshot, host) {
    const hosts = getHosts();
    const f = $('#create');
    f.reset();
    startupChanged();
    f.elements.hostId.innerHTML = hosts
      .map(
        (h) =>
          `<option value="${h.id}" ${h.connected && h.aligned !== false && !hostBusy(h.id) ? '' : 'disabled'}>${esc(h.name)}${!h.connected ? ' · unavailable' : h.aligned === false ? ' · update needed' : ''}</option>`,
      )
      .join('');
    f.elements.hostId.value =
      snapshot?.hostId ||
      host?.id ||
      hosts.find((h) => h.connected && h.aligned !== false && !hostBusy(h.id))
        ?.id ||
      '';
    $('#create-dialog').showModal();
    await creationHostChanged(snapshot);
  }
  function closeCreate() {
    creationRevision++;
    clearSnapshotContext();
    $('#create-dialog').close();
  }
  $('#new-server').onclick = $('#library-create').onclick = () => openCreate();
  $('#close-create').onclick = closeCreate;
  $('#create-dialog').addEventListener('cancel', (event) => {
    event.preventDefault();
    closeCreate();
  });
  $('#create').elements.hostId.onchange = () => creationHostChanged();
  $('#create').elements.game.onchange = () => configureCreation();
  $('#create').elements.snapshotId.onchange = cloneChanged;
  $('#creation-fields').oninput = (e) => {
    if (e.target.nextElementSibling?.tagName === 'OUTPUT')
      e.target.nextElementSibling.value = e.target.value;
  };
  $('#create').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.currentTarget,
      attempt = creationRevision,
      submit = $('#create-submit');
    if (submit.disabled) return;
    const report = (message) => {
      error(message, '#creation-error');
      $('#creation-error').focus();
    };
    const host = getHosts().find((item) => item.id === f.elements.hostId.value);
    if (!host?.connected || host.aligned === false || hostBusy(host.id)) {
      report(
        'The selected host is unavailable or busy. Check Hosts before creating a server.',
      );
      return;
    }
    const game = creationGames.find(
      (item) => item.id === f.elements.game.value,
    );
    if (
      !game ||
      (f.elements.snapshotId.value &&
        !compatibleSnapshots(game).some(
          (item) => item.id === f.elements.snapshotId.value,
        ))
    ) {
      report(
        'The selected application or snapshot is no longer available. Reopen this dialog to refresh your choices.',
      );
      return;
    }
    submit.disabled = true;
    try {
      error('', '#creation-error');
      const hostId = f.elements.hostId.value;
      const job = await api(routeFor(hostId, '/servers'), creationBody(f));
      if (attempt !== creationRevision) return;
      closeCreate();
      notice('Creating your server. You can follow progress in Operations.');
      selectView('servers');
      await onCreated(hostId, job);
    } catch (e) {
      if (attempt === creationRevision) report(e.message);
    } finally {
      if (attempt === creationRevision && $('#create-dialog').open)
        $('#create-submit').disabled = hostBusy(f.elements.hostId.value);
    }
  };

  return {
    open: openCreate,
    cancel: closeCreate,
  };
}
