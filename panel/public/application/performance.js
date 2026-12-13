const clock = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
const column = (key) =>
  ['summary.players.online', 'players.length'].includes(key) ? 'players' : key;

function drawTrend(output, field, samples, display, record) {
  const key = record ? column(field.key) : field.key;
  const values = samples.map((s) => s[key]).filter(Number.isFinite);
  const caption = document.createElement('small');
  if (!values.length) {
    caption.textContent = 'No readings';
  } else if (values.length === 1 && !record) {
    caption.textContent = 'Collecting samples…';
  } else {
    const max = Math.max(...values);
    const start = record?.start ?? samples[0].time,
      span = Math.max(1, (record?.end ?? samples.at(-1).time) - start);
    let last,
      path = '';
    for (const sample of samples) {
      const value = sample[key];
      if (!Number.isFinite(value)) {
        last = undefined;
        continue;
      }
      const x = (100 * (sample.time - start)) / span,
        y = 36 - (32 * value) / (max || 1);
      const connected = sample.time - last <= (record?.step ?? 15000);
      // A short stroke keeps an isolated reading visible without bridging gaps.
      path +=
        (connected ? 'L' : 'M') + x + ',' + y + (connected ? '' : 'h0.01');
      last = sample.time;
    }
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 100 40');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    const line = document.createElementNS(svg.namespaceURI, 'path');
    line.setAttribute('d', path);
    svg.append(line);
    for (const [time, kind] of record?.markers ?? []) {
      const marker = document.createElementNS(svg.namespaceURI, 'path');
      marker.setAttribute('d', 'M' + (100 * (time - start)) / span + ',0v40');
      marker.setAttribute('class', kind);
      svg.append(marker);
    }
    output.append(svg);
    caption.textContent = record
      ? clock.format(samples.find((sample) => sample[key] === max).time)
      : 'Low ' +
        display(Math.min(...values), field.format) +
        ' · High ' +
        display(max, field.format);
  }
  output.append(caption);
  return values.length ? Math.max(...values) : null;
}

export function mountPerformance(
  ctx,
  {history, observations, getStatus, clone, read, display, notify, admin},
) {
  const section = ctx.root.querySelector('.overview-history');
  section.hidden = !history.length;
  if (!history.length) return () => {};
  const find = (query) => section.querySelector(query);
  const charts = find('[data-trends]'),
    label = find('[data-window]'),
    events = find('[data-events]'),
    readings = find('[data-readings]'),
    settings = find('[data-retention-settings]'),
    buttons = section.querySelectorAll('[data-range]'),
    form = settings.querySelector('form'),
    days = form.elements.days;
  let range = 'live',
    request,
    nextCheck = 0,
    saving = false,
    previousDays,
    rows = [];
  function paintTable() {
    if (!readings.open) return;
    const heading = readings.querySelector('tr'),
      body = readings.querySelector('tbody');
    heading.replaceChildren();
    for (const title of [
      'Interval start',
      ...history.map((field) => field.label),
    ]) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = title;
      heading.append(cell);
    }
    body.replaceChildren();
    for (const sample of rows.toReversed()) {
      const row = body.insertRow();
      row.insertCell().textContent = clock.format(sample.time);
      for (const field of history)
        row.insertCell().textContent = display(
          sample[column(field.key)],
          field.format,
        );
    }
  }
  ctx.on(readings, 'toggle', paintTable);
  function paint(record) {
    const samples = record?.samples ?? observations.samples;
    charts.replaceChildren();
    for (const field of history) {
      const fragment = clone('metric'),
        output = fragment.querySelector('[data-value]');
      fragment.querySelector('[data-label]').textContent =
        field.label + (record ? ' peak' : '');
      if (field.id) output.id = field.id;
      const peak = drawTrend(
        output.parentElement,
        field,
        samples,
        display,
        record,
      );
      output.textContent = display(
        record ? peak : read(getStatus(), field.key),
        field.format,
      );
      charts.append(fragment);
    }
  }
  function showHistory(record) {
    if (previousDays !== record.days) {
      days.value = String(record.days);
      previousDays = record.days;
    }
    settings.hidden = !admin;
    rows = record.samples;
    readings.hidden = !rows.length;
    paintTable();
    const minutes = record.step / 60000;
    label.textContent = !record.days
      ? 'History is off for this server.'
      : (range === '7d' && record.days === 1
          ? 'Only 24 hours retained. '
          : '') +
        (record.samples.length
          ? minutes +
            '-minute peaks' +
            ' · ' +
            clock.formatRange(record.start, record.end)
          : 'No readings in this period.') +
        (record.storageWarning ? ' History could not be saved.' : '');
    if (record.samples.length) paint(record);
    else charts.replaceChildren();
    events.hidden = !record.markers.length;
    const list = events.querySelector('ul');
    list.replaceChildren();
    const failures = record.markers.filter(
      ([, kind]) => kind === 'failure',
    ).length;
    events.querySelector('summary .restart').textContent =
      'Restarts (' + (record.markers.length - failures) + ')';
    events.querySelector('summary .failure').textContent =
      'Failures (' + failures + ')';
    for (const [time, kind] of record.markers) {
      const item = document.createElement('li');
      item.className = kind;
      item.textContent =
        (kind === 'failure'
          ? 'Operation failed or interrupted'
          : 'Restart completed') +
        ' · ' +
        clock.format(time);
      list.prepend(item);
    }
  }
  async function load() {
    if (range === 'live' || saving || request) return;
    const current = (request = new AbortController());
    try {
      const record = await ctx.request('/metrics-history?range=' + range, {
        signal: current.signal,
      });
      if (ctx.isCurrent() && request === current) showHistory(record);
    } catch {
      if (!ctx.isCurrent() || request !== current) return;
      charts.replaceChildren();
      rows = [];
      readings.querySelector('tbody').replaceChildren();
      events.querySelector('ul').replaceChildren();
      events.hidden = readings.hidden = settings.hidden = true;
      label.textContent =
        'Performance history unavailable. Select the period again to retry.';
    } finally {
      if (request === current) {
        request = null;
        nextCheck = Date.now() + 60000;
      }
    }
  }
  function refresh(reason) {
    if (range !== 'live') {
      if (Date.now() >= nextCheck || reason?.reason === 'operation')
        void load();
      return;
    }
    const count = observations.samples.length;
    label.textContent =
      'This tab · up to 5 min · ' +
      count +
      (count === 1 ? ' sample' : ' samples');
    paint();
  }
  for (const button of buttons)
    ctx.on(button, 'click', () => {
      request?.abort();
      request = null;
      range = button.dataset.range;
      for (const option of buttons)
        option.setAttribute('aria-pressed', String(option === button));
      charts.replaceChildren();
      rows = [];
      readings.querySelector('tbody').replaceChildren();
      events.querySelector('ul').replaceChildren();
      events.hidden = readings.hidden = settings.hidden = true;
      label.textContent = 'Loading performance history…';
      nextCheck = 0;
      refresh();
    });
  if (admin)
    ctx.on(form, 'submit', async (event) => {
      event.preventDefault();
      const selected = Number(days.value);
      if (saving || previousDays === selected) return;
      saving = true;
      request?.abort();
      request = null;
      const controls = [...form.elements, ...buttons];
      for (const control of controls) control.disabled = true;
      try {
        if (
          !(await ctx.confirm(
            'Change performance history?',
            selected === 0
              ? 'Stop recording and delete all saved performance history on this server.'
              : selected === 1
                ? 'Keep the last 24 hours of readings and delete older history on this server.'
                : 'Keep up to seven days of readings on this server.',
            'Save retention',
          ))
        )
          return;
        await ctx.request('/metrics-history', {
          method: 'POST',
          body: {days: selected, previousDays, confirm: true},
        });
        if (ctx.isCurrent()) notify('Performance history settings saved.');
      } catch (error) {
        if (ctx.isCurrent()) notify(error.message, true);
      } finally {
        saving = false;
        if (ctx.isCurrent()) {
          for (const control of controls) control.disabled = false;
          void load();
        }
      }
    });
  return refresh;
}
