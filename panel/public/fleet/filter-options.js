import {escapeHTML as esc} from '../shared/view.js';

// Keep a selected value visible when its source drops out during polling.
export const filterOptions = (items, selected, missing) => {
  const values = [...items].sort((a, b) =>
    String(a[1]).localeCompare(String(b[1])),
  );
  if (selected && !items.has(selected)) values.push([selected, missing]);
  return values
    .map(
      ([value, label]) =>
        `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(label)}</option>`,
    )
    .join('');
};
