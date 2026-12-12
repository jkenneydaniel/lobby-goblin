import {navigationAllowed} from '../shared/access.js';
import {serverState} from '../client.js';
import {formatDate} from '../shared/view.js';

const trends = new Set([
  'cpu',
  'memory',
  'players.length',
  'summary.players.online',
  'fps',
]);
const duration = 300000;

// Only aggregate readings survive a poll. Never retain player lists or raw status.
export function createObservations() {
  const samples = [],
    events = [];
  return {
    samples,
    events,
    reset() {
      samples.length = events.length = 0;
    },
    record(value, time = Date.now()) {
      const previous = samples.at(-1);
      const players =
        value.summary?.players?.online ??
        (Array.isArray(value.players) ? value.players.length : value.players);
      const state = serverState(value).label;
      const save = value.lastSaveAt;
      const sample = {
        time,
        state,
        save,
        cpu: value.cpu,
        memory: value.memory,
        fps: value.fps,
        'players.length': players,
        'summary.players.online': players,
      };
      if (previous && time - previous.time <= 15000) {
        const report = (message) => events.unshift({started: time, message});
        if (previous.state !== state) report(state);
        const was = previous['players.length'];
        if (Number.isFinite(was) && Number.isFinite(players) && was !== players)
          report('Players online changed from ' + was + ' to ' + players);
        if (save && save !== previous.save) report('New save confirmed');
      }
      samples.push(sample);
      while (samples.length > 61 || samples[0].time < time - duration)
        samples.shift();
      while (events.length > 8 || events.at(-1)?.started < time - duration)
        events.pop();
    },
  };
}

function drawTrend(output, field, samples, display) {
  const values = samples.map((s) => s[field.key]).filter(Number.isFinite);
  const caption = document.createElement('small');
  if (values.length < 2)
    caption.textContent = values.length ? 'Collecting samples…' : 'No readings';
  else {
    const max = Math.max(...values),
      min = Math.min(...values);
    const start = samples[0].time,
      span = Math.max(1, samples.at(-1).time - start);
    let last,
      path = '';
    for (const sample of samples) {
      const value = sample[field.key];
      if (!Number.isFinite(value)) {
        last = undefined;
        continue;
      }
      const x = (100 * (sample.time - start)) / span,
        y = 36 - (32 * value) / (max || 1);
      path += (sample.time - last <= 15000 ? 'L' : 'M') + x + ',' + y;
      last = sample.time;
    }
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 100 40');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    const line = document.createElementNS(svg.namespaceURI, 'path');
    line.setAttribute('d', path);
    svg.append(line);
    output.append(svg);
    caption.textContent =
      'Low ' +
      display(min, field.format) +
      ' · High ' +
      display(max, field.format);
  }
  output.append(caption);
}

export function createOverview({
  presentation,
  contract,
  getSession,
  getStatus,
  operations,
  observations,
  notify,
  clone,
  display,
  metrics,
  read,
  options,
  setup,
  syncActions,
}) {
  const allFields = [...options.fields, ...(contract.overview || [])];
  const history = allFields.filter((f) => trends.has(f.key));
  const fields = allFields.filter(
    (f) =>
      !trends.has(f.key) &&
      (f.key !== 'summary.state' ||
        !allFields.some((field) => field.format === 'health')),
  );
  const allowed = (id) =>
    presentation.screens.some(
      (s) => s.id === id && navigationAllowed(s, getSession()),
    );
  let nextCheck = 0,
    loading = false;
  function activity(ctx) {
    const list = ctx.root.querySelector('#jobs');
    list.replaceChildren();
    const jobs = [
      ...operations.jobs,
      ...operations.recent.filter(
        (r) =>
          !operations.jobs.some((j) => j.id === r.id || j.id === r.sourceId),
      ),
      ...observations.events,
    ];
    const stamp = (j) => new Date(j.updated || j.started || 0).getTime();
    for (const job of jobs.sort((a, b) => stamp(b) - stamp(a)).slice(0, 5)) {
      const row = clone('operation');
      row.querySelector('[data-action]').textContent =
        contract.actions[job.action]?.label ||
        job.action?.replaceAll('-', ' ') ||
        job.message;
      row.querySelector('[data-message]').textContent = job.action
        ? job.message
        : '';
      row.querySelector('[data-time]').textContent = [
        stamp(job) ? formatDate(new Date(stamp(job)).toISOString()) : '',
        job.actor,
      ]
        .filter(Boolean)
        .join(' · ');
      const state = row.querySelector('[data-state]');
      state.textContent = job.state || '';
      if (['failed', 'interrupted'].includes(job.state))
        state.className = 'warning';
      list.append(row);
    }
    if (!getStatus()) list.append('Live status unavailable.');
    else if (operations.workflowUnavailable)
      list.append('Some progress is unavailable.');
    else if (!jobs.length) list.append('No recent activity observed.');
  }
  async function details(ctx) {
    if (loading || !allowed('backups')) return;
    loading = true;
    nextCheck = Date.now() + 60000;
    const health = ctx.root.querySelector('[data-health]');
    await ctx
      .request('/backups')
      .then(({health: data, schedule}) => {
        if (!ctx.isCurrent()) return;
        health.replaceChildren();
        const line = (message, warning = false) => {
          const p = document.createElement('p');
          if (warning) p.className = 'warning';
          p.textContent = message;
          health.append(p);
        };
        if (!data) return line('Backup observations unavailable.');
        if (data.count !== 0 || !data.alerts?.length)
          line(
            data.latestAt
              ? 'Latest · ' + formatDate(data.latestAt)
              : data.count === 0
                ? 'No backups yet'
                : 'Latest backup unknown',
          );
        line(
          schedule?.enabled === false
            ? 'Schedule off'
            : data.nextScheduledAt
              ? 'Next scheduled · ' + formatDate(data.nextScheduledAt)
              : 'Next backup unknown',
        );
        if (data.count && Number.isInteger(data.verifiedCount))
          line(
            data.verifiedCount +
              (data.verifiedCount === 1
                ? ' verified archive'
                : ' verified archives'),
          );
        for (const warning of data.alerts || []) line(warning, true);
      })
      .catch(() => {
        if (ctx.isCurrent()) health.textContent = 'Backup health unavailable.';
      });
    if (ctx.isCurrent()) loading = false;
  }
  return {
    mount(ctx) {
      // The router retains this controller, but each mount gets a fresh card.
      loading = false;
      nextCheck = 0;
      setup(ctx);
      const find = (s) => ctx.root.querySelector(s);
      for (const id of ['logs', 'operations'])
        find('a[href="#' + id + '"]').hidden = !allowed(id);
      find('[data-protection]').hidden = !allowed('backups');
      const resume = find('[data-onboarding-resume]');
      resume.hidden = !(
        presentation.onboarding &&
        getSession()?.role === 'admin' &&
        getSession().onboarding?.completed === false
      );
      if (!resume.hidden) {
        const link = resume.querySelector('a');
        link.href = '#' + presentation.onboarding.screen;
        link.textContent = presentation.onboarding.resumeLabel;
      }
      ctx.on(find('[data-copy-address]'), 'click', async () => {
        const address = getStatus()?.connection;
        if (!address) return;
        try {
          await navigator.clipboard.writeText(address);
          if (ctx.isCurrent()) notify('Address copied.');
        } catch {
          if (ctx.isCurrent()) {
            window.getSelection().selectAllChildren(find('#game-address'));
            notify('Address selected. Use Copy to copy it.', true);
          }
        }
      });
      this.refresh(ctx);
    },
    refresh(ctx, reason = {}) {
      const value = getStatus(),
        find = (s) => ctx.root.querySelector(s);
      syncActions(ctx);
      for (const button of ctx.root.querySelectorAll('button[data-action]')) {
        button.hidden =
          button.dataset.action === 'start'
            ? value?.running === true
            : ['stop', 'restart', 'save'].includes(button.dataset.action) &&
              value?.running === false;
      }
      find('#server-name').textContent = value?.name || contract.name;
      find('[data-readiness]').textContent = serverState(value).label;
      find('#game-address').textContent = value?.connection || '';
      find('[data-copy-address]').hidden = !value?.connection;
      metrics(ctx, fields, value);
      const charts = find('[data-trends]'),
        samples = observations.samples;
      charts.replaceChildren();
      find('.overview-history').hidden = !history.length;
      find('[data-window]').textContent =
        'This tab · up to 5 min · ' +
        samples.length +
        (samples.length === 1 ? ' sample' : ' samples');
      for (const field of history) {
        const fragment = clone('metric'),
          output = fragment.querySelector('[data-value]');
        fragment.querySelector('[data-label]').textContent = field.label;
        if (field.id) output.id = field.id;
        output.textContent = display(read(value, field.key), field.format);
        drawTrend(output.parentElement, field, samples, display);
        charts.append(fragment);
      }
      activity(ctx);
      if (Date.now() >= nextCheck || reason.reason === 'operation')
        void details(ctx);
    },
  };
}
