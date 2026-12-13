import {escapeHTML as esc} from './view.js';

export function mountComparison(archives, request, signal) {
  const details = document.createElement('details');
  details.hidden = true;
  details.className = 'backup-health-details';
  details.innerHTML =
    '<summary>Compare saves and mods</summary><div class="compact-toolbar"><label>From archive<select></select></label><label>To archive<select></select></label><button type="button">Compare archives</button></div><p class="hint">Shows file changes only. Comparison does not test whether a world can load. Maximum 128 MiB per archive.</p><div role="status"></div>';
  archives.querySelector('[data-backup-health]').after(details);
  const [from, to] = details.querySelectorAll('select'),
    button = details.querySelector('button'),
    result = details.querySelector('[role=status]');
  let attempt = 0,
    keys = null;
  function reset() {
    attempt++;
    result.replaceChildren();
    button.disabled = from.value === to.value;
  }
  details.addEventListener('change', reset);
  button.addEventListener('click', async () => {
    const version = ++attempt;
    button.disabled = true;
    result.textContent = 'Comparing archives…';
    try {
      const query = new URLSearchParams({from: from.value, to: to.value});
      const value = await request('/compare-backups?' + query, {signal});
      if (signal.aborted || version !== attempt) return;
      const note = document.createElement('p');
      note.textContent =
        'Active world · ' +
        (value.previous || 'Unknown') +
        ' → ' +
        (value.current || 'Unknown');
      const summary = document.createElement('p');
      summary.textContent = value.total
        ? (value.total > value.rows.length
            ? 'First ' + value.rows.length + ' of '
            : '') +
          value.total +
          (value.total === 1 ? ' file difference' : ' file differences')
        : 'No save or mod file differences.';
      result.replaceChildren(note, summary);
      if (value.rows.length) {
        const list = document.createElement('ul');
        for (const row of value.rows) {
          const item = document.createElement('li');
          item.textContent = row.change + ' · ' + row.file;
          list.append(item);
        }
        result.append(list);
      }
    } catch (error) {
      if (version === attempt && !signal.aborted)
        result.textContent = error.message;
    } finally {
      if (version === attempt && !signal.aborted) button.disabled = false;
    }
  });
  return (backups) => {
    const next = JSON.stringify(
      backups.map((item) => [item.relative, item.size, item.modified]),
    );
    if (next === keys) return;
    keys = next;
    details.hidden = backups.length < 2;
    const options = backups
      .map(
        (item) =>
          '<option value="' +
          esc(item.relative) +
          '">' +
          esc(item.relative) +
          '</option>',
      )
      .join('');
    for (const [select, index] of [
      [from, 1],
      [to, 0],
    ]) {
      const choice = select.value;
      select.innerHTML = options;
      if (choice && backups.some((item) => item.relative === choice))
        select.value = choice;
      else select.selectedIndex = index;
    }
    reset();
  };
}
