import {escapeHTML as esc} from './view.js';

function permissionGroups(permissions) {
  const groups = new Map();
  for (const [permission, label] of Object.entries(permissions)) {
    const [area, app] = permission.split('.');
    const name =
      area === 'application' || area === 'game'
        ? app[0].toUpperCase() + app.slice(1)
        : ['server', 'logs', 'settings'].includes(area)
          ? 'Server and settings'
          : area === 'backups'
            ? 'Backups'
            : ['mods', 'images'].includes(area)
              ? 'Mods and software'
              : 'Worlds, players and console';
    if (!groups.has(name)) groups.set(name, []);
    groups
      .get(name)
      .push(
        `<label class="check-label"><input type="checkbox" name="permission" value="${esc(permission)}">${esc(label)}</label>`,
      );
  }
  return [...groups]
    .map(
      (
        [name, items],
        index,
      ) => `<details class="permission-group" ${index === 0 ? 'open' : ''}>
    <summary>${esc(name)} <span data-selected-count></span></summary>
    <div>${items.join('')}</div>
  </details>`,
    )
    .join('');
}

export function mountPermissionEditor(
  root,
  {request, confirm, notify, reload},
) {
  const abort = new AbortController();
  let version = 0;
  return {
    async load(users) {
      const current = ++version,
        members = users.filter((user) => user.role === 'member');
      if (!members.length) {
        root.innerHTML =
          '<p>Create an invitation with assigned-server access to delegate specific server tools. Existing administrator and read-only accounts keep their current access.</p>';
        return;
      }
      const [catalog, choices] = await Promise.all([
        request('/access-policy', {signal: abort.signal}),
        request('/access-resources', {signal: abort.signal}),
      ]);
      if (abort.signal.aborted || current !== version) return;
      const resources = new Map(
        choices.resources.map((resource) => [resource.id, resource]),
      );
      for (const member of members)
        for (const scope of Object.keys(member.grants || {})) {
          if (!resources.has(scope))
            resources.set(scope, {
              id: scope,
              name: 'Unavailable server · ' + scope,
            });
        }
      const serverChoices = [...resources.values()];
      root.innerHTML = `<form data-assignments><label>Account<select name="username">${members.map((user) => `<option>${esc(user.username)}</option>`).join('')}</select></label><label>Server<select name="scope">${serverChoices.map((resource) => `<option value="${esc(resource.id)}">${esc(resource.name)}</option>`).join('')}</select></label><details class="permission-comparison"><summary>Compare saved access across servers</summary><div class="table-wrap" role="region" aria-label="Saved server access" tabindex="0"></div></details><fieldset><legend>Permitted tools</legend>${permissionGroups(catalog.permissions)}</fieldset><p>Every assignment needs viewing access. Full backups may contain private data. Grant mod installation and game image changes separately. Only administrators can manage credentials, panel updates, hosts and accounts.</p><button ${serverChoices.length ? '' : 'disabled'}>Save server access</button><button type="button" data-remove-assignment ${serverChoices.length ? '' : 'disabled'}>Remove this assignment</button><span data-draft hidden role="status">Unsaved access changes</span><div data-assigned-summary></div></form>`;
      const form = root.querySelector('form'),
        selected = () =>
          members.find(
            (user) => user.username === form.elements.username.value,
          );
      function countSelections() {
        for (const group of form.querySelectorAll('.permission-group')) {
          group.querySelector('[data-selected-count]').textContent =
            group.querySelectorAll(':checked').length + ' selected';
        }
      }
      form.querySelector('fieldset').addEventListener('change', () => {
        countSelections();
        const saved = selected().grants?.[form.elements.scope.value] || [];
        form.querySelector('[data-draft]').hidden = [
          ...form.querySelectorAll('[name=permission]'),
        ].every((input) => input.checked === saved.includes(input.value));
      });
      const comparison = form.querySelector('.permission-comparison');
      function compare() {
        const user = selected();
        const matrix = form.querySelector('.permission-comparison .table-wrap');
        matrix.innerHTML = serverChoices.length
          ? `<table><caption>Saved permissions for ${esc(user.username)}</caption><thead><tr><th scope="col">Permission</th>${serverChoices.map((s) => `<th scope="col">${esc(s.name)}</th>`).join('')}</tr></thead><tbody>${Object.entries(
              catalog.permissions,
            )
              .map(
                ([key, label]) =>
                  `<tr><th scope="row">${esc(label)}</th>${serverChoices.map((s) => `<td>${user.grants?.[s.id]?.includes(key) ? 'Allowed' : '—'}</td>`).join('')}</tr>`,
              )
              .join('')}</tbody></table>`
          : 'No servers available.';
      }
      comparison.addEventListener('toggle', () => {
        if (comparison.open) compare();
      });
      const show = () => {
        const user = selected(),
          permissions = user.grants?.[form.elements.scope.value] || [];
        form
          .querySelectorAll('[name=permission]')
          .forEach(
            (input) => (input.checked = permissions.includes(input.value)),
          );
        form.querySelector('[data-draft]').hidden = true;
        if (comparison.open) compare();
        countSelections();
        const count = Object.keys(user.grants || {}).length;
        root.querySelector('[data-assigned-summary]').textContent =
          count +
          (count === 1 ? ' server assignment.' : ' server assignments.') +
          ' Saving changes signs this account out.';
      };
      form.elements.username.addEventListener('change', show);
      form.elements.scope.addEventListener('change', show);
      show();
      async function save(remove = false) {
        if (
          !(await confirm(
            'Change server access?',
            'This changes the selected account’s server permissions immediately and signs out its existing sessions.',
          ))
        )
          return;
        const user = selected(),
          grants = {...user.grants};
        if (remove) delete grants[form.elements.scope.value];
        else
          grants[form.elements.scope.value] = [
            ...form.querySelectorAll('[name=permission]:checked'),
          ].map((input) => input.value);
        form
          .querySelectorAll('button')
          .forEach((button) => (button.disabled = true));
        try {
          await request('/accounts', {
            method: 'POST',
            body: {
              username: user.username,
              operation: 'grants',
              grants,
              revision: user.accessRevision || 0,
              confirm: true,
            },
            signal: abort.signal,
          });
          await reload();
          notify('Server access updated.');
        } catch (error) {
          if (!abort.signal.aborted) notify(error.message, true);
        } finally {
          form
            .querySelectorAll('button')
            .forEach((button) => (button.disabled = false));
        }
      }
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        void save();
      });
      form
        .querySelector('[data-remove-assignment]')
        .addEventListener('click', () => void save(true));
    },
    dispose() {
      version++;
      abort.abort();
    },
  };
}
