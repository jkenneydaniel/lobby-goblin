import {formatDate} from '../shared/view.js';
import {compareVersions, reportedVersion} from '../shared/versions.js';

function description(plan) {
  return [
    plan.label,
    formatDate(plan.startAt),
    plan.windowMinutes + ' min window',
    plan.waitEmpty ? 'wait for zero players' : null,
    plan.countdown ? plan.countdown / 60 + ' min countdown' : null,
    plan.backup ? 'verified backup' : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

// Load policy and history only when explicitly opened. Normal status updates
// must not clear a time, a release selection or a review in progress.
export function mountMaintenance(ctx, getStatus) {
  const root = ctx.root.querySelector('[data-maintenance]');
  root.hidden = false;
  const find = (selector) => root.querySelector(selector);
  const form = find('form'),
    fields = form.elements;
  const status = find('[data-window-status]'),
    cancel = find('[data-window-cancel]');
  let pending,
    busy = false,
    timer;
  function report(error) {
    if (!ctx.isCurrent()) return;
    status.textContent = error.message;
    status.classList.add('warning');
  }
  function message(text) {
    status.classList.remove('warning');
    status.textContent = text;
  }
  async function load() {
    const data = await ctx.request('/maintenance');
    if (!ctx.isCurrent()) return;
    pending = data.pending;
    find('[data-window-current]').hidden = !pending;
    cancel.hidden = !pending || pending.state === 'executing';
    find('[data-window-description]').textContent = pending
      ? description(pending) +
        ' · ' +
        pending.state +
        ' · scheduled by ' +
        pending.scheduledBy
      : '';
    form.hidden = !!pending || !data.options.restart;
    if (!form.hidden) {
      const available = data.options;
      find('[data-window-zone]').textContent =
        Intl.DateTimeFormat().resolvedOptions().timeZone;
      fields.action.querySelector('[value=software-update]').disabled =
        !available.software;
      if (!available.software) fields.action.value = 'restart';
      fields.action.closest('label').hidden = !available.software;
      find('legend').textContent = available.software
        ? 'One-time maintenance'
        : 'One-time restart';
      fields.backup.disabled = !available.backup;
      fields.waitEmpty.closest('label').hidden = !available.players;
      fields.countdown.closest('label').hidden = !available.announce;
      fields.waitEmpty.disabled = !available.players;
      fields.countdown.disabled = !available.announce;
      visibility();
    }
    const list = find('ol');
    list.replaceChildren();
    for (const entry of data.history) {
      const line = document.createElement('li');
      line.textContent =
        description(entry) +
        ' · ' +
        entry.state +
        ' · ' +
        (entry.cancelledBy || entry.scheduledBy);
      list.append(line);
    }
    list.parentElement.hidden = !data.history.length;
    message(
      data.options.unavailable
        ? 'Cannot check maintenance options. Reopen when the server is available.'
        : '',
    );
  }
  function visibility() {
    const software = fields.action.value === 'software-update';
    fields.version.closest('label').hidden = !software;
    fields.version.disabled = !software;
    fields.backup.closest('label').hidden = fields.backup.disabled || software;
    find('[data-window-upgrade]').hidden = !software;
  }
  async function work(callback) {
    if (busy) return;
    busy = true;
    clearTimeout(timer);
    find('fieldset').disabled = true;
    cancel.disabled = true;
    try {
      await callback();
    } catch (error) {
      report(error);
    } finally {
      busy = false;
      if (ctx.isCurrent()) {
        find('fieldset').disabled = false;
        cancel.disabled = false;
        if (pending && root.open)
          timer = setTimeout(() => void work(load), 5000);
      }
    }
  }
  function post(body) {
    return ctx.request('/maintenance', {method: 'POST', body});
  }
  ctx.onDispose(() => clearTimeout(timer));
  ctx.on(root, 'toggle', () => {
    clearTimeout(timer);
    if (root.open) void work(load);
  });
  ctx.on(fields.action, 'change', () => {
    visibility();
    message('');
    if (fields.version.disabled) return;
    fields.version.replaceChildren(new Option('Choose an upgrade', ''));
    void work(async () => {
      message('Checking software releases…');
      const result = await ctx.request('/application-releases');
      if (!ctx.isCurrent()) return;
      const current = reportedVersion(getStatus()?.version);
      if (!current || result.stale)
        throw Error('Check the server and release catalogue in Updates.');
      for (const choice of result.choices) {
        if (
          choice.kind === 'software' &&
          compareVersions(choice.version, current) > 0
        )
          fields.version.add(
            new Option(choice.version + ' · ' + choice.channel, choice.version),
          );
      }
      message(
        fields.version.options.length === 1
          ? 'No newer software is available.'
          : '',
      );
    });
  });
  ctx.on(cancel, 'click', () => {
    const plan = pending;
    void work(async () => {
      if (
        !(await ctx.confirm(
          'Cancel scheduled maintenance?',
          description(plan),
          'Cancel window',
        ))
      )
        return;
      await post({operation: 'cancel', id: plan.id, confirm: true});
      await load();
    });
  });
  ctx.on(form, 'submit', (event) => {
    event.preventDefault();
    const action = fields.action.value,
      start = new Date(fields.startAt.value);
    if (!Number.isFinite(start.getTime()) || start.getTime() <= Date.now()) {
      report(Error('Choose a future start time.'));
      return;
    }
    const local = new Date(start.getTime() - start.getTimezoneOffset() * 60000);
    if (
      local.toISOString().slice(0, 16) !== fields.startAt.value.slice(0, 16)
    ) {
      report(
        Error(
          'This local time does not exist. Choose a time outside the clock change.',
        ),
      );
      return;
    }
    const plan = {
      operation: 'schedule',
      action,
      startAt: start.toISOString(),
      windowMinutes: Number(fields.windowMinutes.value),
      backup:
        action === 'restart' &&
        !fields.backup.disabled &&
        fields.backup.checked,
      waitEmpty: !fields.waitEmpty.disabled && fields.waitEmpty.checked,
      countdown: fields.countdown.disabled ? 0 : Number(fields.countdown.value),
    };
    void work(async () => {
      const choice =
        action === 'restart'
          ? {label: 'Restart', params: {confirm: true}}
          : await post({
              operation: 'review',
              action,
              params: {version: fields.version.value},
            });
      const target = getStatus()?.name;
      if (!target)
        throw Error('Wait for a fresh server status before scheduling.');
      const details =
        description({...plan, label: choice.label}) +
        ' (' +
        start.toISOString() +
        '). ' +
        (action === 'software-update'
          ? 'The update stops the game and verifies a backup before installing. '
          : '') +
        'Connected users may be disconnected. Maintenance can finish after the window ends. This approval stays in effect until cancelled or expired.';
      if (
        !(await ctx.confirm(
          'Schedule maintenance for ' + target + '?',
          details,
          'Schedule maintenance',
        ))
      )
        return;
      await post({...plan, params: choice.params, confirm: true});
      form.reset();
      await load();
    });
  });
}
