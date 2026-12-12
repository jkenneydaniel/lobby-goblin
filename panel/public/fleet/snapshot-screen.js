import {escapeHTML as esc, formatBytes, formatDate} from '../shared/view.js';
import {snapshotCollection, selectManifestFiles} from './snapshot-filters.js';
import {serverKey} from './host-paths.js';

export function createSnapshotScreen({model, getSession, creation, notice}) {
  let inspection = 0,
    selected = null,
    details = null,
    problem = '',
    loading = false,
    fileView = null,
    fileComposing = false;
  const filters = {
    search: '',
    application: '',
    host: '',
    sort: 'newest',
    composing: false,
    page: 1,
  };
  const admin = () => getSession()?.role === 'admin';
  function clearDetails() {
    inspection++;
    loading = fileComposing = false;
    problem = '';
    details = selected = fileView = null;
  }
  function paintFiles(ctx) {
    if (!ctx.isCurrent() || !fileView || !details || fileComposing) return;
    const result = selectManifestFiles(
      details.manifest.files,
      fileView.querySelector('[data-file-query]').value,
    );
    fileView.querySelector('[data-file-count]').textContent =
      'Showing ' +
      result.files.length +
      ' of ' +
      result.matching +
      ' matching files · ' +
      result.loaded +
      ' loaded files.';
    fileView.querySelector('[data-file-results]').innerHTML = result.files
      .length
      ? `<div class="table-scroll"><table class="allocation-table"><thead><tr><th>File</th><th>Size</th><th>SHA-256</th></tr></thead><tbody>${result.files.map((file) => `<tr><td>${esc(file.name)}</td><td>${esc(formatBytes(file.size))}</td><td><code>${esc(file.sha256)}</code></td></tr>`).join('')}</tbody></table></div>`
      : `<p>${result.loaded ? 'No matching files in the loaded manifest.' : 'No files in the loaded manifest.'}</p>`;
    fileView.querySelector('[data-file-cap]').hidden = result.matching <= 200;
  }
  function paint(ctx, focusSearch = false) {
    if (!ctx.isCurrent() || filters.composing || fileComposing) return;
    const active = document.activeElement,
      fileFocused = fileView?.contains(active) ? active : null,
      pageFocused = ctx.root.contains(active) && active.closest('.list-pages'),
      fileRange = fileFocused?.matches('[data-file-query]')
        ? [fileFocused.selectionStart, fileFocused.selectionEnd]
        : null,
      focused = ctx.root.contains(active)
        ? active?.dataset?.snapshotFilter
        : null,
      range =
        focused === 'search' && active.selectionStart != null
          ? [active.selectionStart, active.selectionEnd]
          : null;
    if (details && selected && !fileView) {
      // This native disclosure/input belongs to one selected scoped detail.
      // Local edits replace only its bounded rows/count; ordinary paint reuses it.
      fileView = document.createElement('details');
      fileView.dataset.manifestFiles = '';
      fileView.innerHTML =
        '<summary>Files and integrity hashes</summary><label>Find files<input type="search" maxlength="200" data-file-query></label><button type="button" data-file-clear>Clear file search</button><p data-file-count role="status"></p><p data-file-cap hidden>Showing the first 200 matches. Download the manifest for the full inventory.</p><div data-file-results></div>';
    }
    const detail =
      details && selected
        ? `<section class="card snapshot-details" aria-labelledby="snapshot-detail-title"><div class="heading"><h2 tabindex="-1" id="snapshot-detail-title">${esc(details.title)}</h2><button data-close-details>Close details</button></div><p>Verified ${esc(formatDate(details.verifiedAt))}. ${esc(details.manifest.files.length)} files · ${esc(formatBytes(details.bytes))}.</p><dl><dt>Source server</dt><dd>${esc(details.sourceName)}</dd><dt>Created</dt><dd>${esc(formatDate(details.created))}</dd><dt>Application image</dt><dd><code>${esc(details.image)}</code></dd><dt>Management credentials</dt><dd>Excluded</dd>${details.includesPlayerData ? '<dt>Rust player progress and blueprints</dt><dd>Included</dd>' : ''}</dl><div data-manifest-files-slot></div><button data-manifest>Download manifest</button></section>`
        : '';
    ctx.render(
      `${problem ? `<p class="error" role="alert" tabindex="-1">${esc(problem)}</p>` : ''}${loading ? '<p role="status">Verifying snapshot files…</p>' : ''}${detail}<div class="snapshot-collection">${snapshotCollection(model.snapshot, admin(), filters)}</div>${admin() ? '<p class="hint retained-storage">Looking for a removed server? Review retained data in <a href="#storage">Server storage</a>.</p>' : ''}`,
    );
    if (fileView && details && selected) {
      ctx.root
        .querySelector('[data-manifest-files-slot]')
        .replaceWith(fileView);
      paintFiles(ctx);
      const fileInput = fileView.querySelector('[data-file-query]');
      ctx.on(fileInput, 'input', (event) => {
        if (!event.isComposing) paintFiles(ctx);
      });
      ctx.on(fileInput, 'compositionstart', () => {
        fileComposing = true;
      });
      ctx.on(fileInput, 'compositionend', () => {
        fileComposing = false;
        paint(ctx);
      });
      ctx.on(fileInput, 'keydown', (event) => {
        if (event.key !== 'Escape' || event.isComposing || fileComposing)
          return;
        event.preventDefault();
        fileInput.value = '';
        paintFiles(ctx);
      });
      if (fileFocused && !focusSearch) {
        fileFocused.focus({preventScroll: true});
        if (fileRange) fileInput.setSelectionRange(...fileRange);
      }
    }
    const input = ctx.root.querySelector(
      `[data-snapshot-filter="${focusSearch ? 'search' : focused}"]`,
    );
    if (pageFocused && !focusSearch)
      ctx.root.querySelector('[data-list-range]')?.focus();
    if (input) {
      input.focus({preventScroll: !focusSearch});
      if (range && !focusSearch) input.setSelectionRange(...range);
    }
    ctx.on(ctx.root, 'input', (event) => {
      if (event.target.dataset.snapshotFilter !== 'search') return;
      filters.search = event.target.value;
      if (!event.isComposing && !filters.composing) {
        filters.page = 1;
        paint(ctx);
      }
    });
    ctx.on(ctx.root, 'compositionstart', (event) => {
      if (event.target.dataset.snapshotFilter === 'search')
        filters.composing = true;
    });
    ctx.on(ctx.root, 'compositionend', (event) => {
      if (event.target.dataset.snapshotFilter !== 'search') return;
      filters.composing = false;
      filters.search = event.target.value;
      filters.page = 1;
      paint(ctx);
    });
    ctx.on(ctx.root, 'change', (event) => {
      const key = event.target.dataset.snapshotFilter;
      if (!['application', 'host', 'sort'].includes(key)) return;
      filters[key] = event.target.value;
      filters.page = 1;
      paint(ctx);
    });
    ctx.on(ctx.root, 'click', async (event) => {
      const button = event.target.closest('button');
      if (!button || button.disabled) return;
      if (button.dataset.listPage) {
        filters.page = Number(button.dataset.listPage);
        paint(ctx);
        return;
      }
      if (button.hasAttribute('data-file-clear') && fileView) {
        const input = fileView.querySelector('[data-file-query]');
        fileComposing = false;
        input.value = '';
        paintFiles(ctx);
        input.focus();
        return;
      }
      if (button.hasAttribute('data-clear-snapshot-filters')) {
        filters.search = filters.application = filters.host = '';
        filters.page = 1;
        paint(ctx, true);
        return;
      }
      if (button.hasAttribute('data-close-details')) {
        const previous = selected;
        clearDetails();
        paint(ctx);
        (
          ctx.root.querySelector(
            '[data-inspect="' + CSS.escape(previous) + '"]',
          ) || ctx.root.querySelector('[data-snapshot-filter="search"]')
        ).focus();
        return;
      }
      if (button.hasAttribute('data-manifest') && details) {
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(details.manifest, null, 2)], {
            type: 'application/json',
          }),
        );
        const link = document.createElement('a');
        link.href = url;
        link.download = 'snapshot-' + details.id + '.manifest.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return;
      }
      const key =
        button.dataset.clone ||
        button.dataset.inspect ||
        button.dataset.deleteSnapshot;
      const item = model.snapshot.snapshots.find(
        (value) => serverKey(value) === key,
      );
      if (!item || item.unavailable || !admin()) return;
      if (button.dataset.clone) {
        await creation.open(item);
        return;
      }
      if (button.dataset.inspect) {
        const attempt = ++inspection;
        loading = true;
        fileView = null;
        fileComposing = false;
        details = null;
        selected = key;
        problem = '';
        paint(ctx);
        try {
          const result = await ctx.request(
            model.route(item.hostId, '/snapshots/' + item.id),
          );
          if (ctx.isCurrent() && attempt === inspection) details = result;
        } catch (error) {
          if (ctx.isCurrent() && attempt === inspection)
            problem = error.message;
        } finally {
          if (ctx.isCurrent() && attempt === inspection) {
            loading = false;
            paint(ctx);
            ctx.root
              .querySelector('#snapshot-detail-title, [role="alert"]')
              ?.focus();
          }
        }
        return;
      }
      if (
        button.dataset.deleteSnapshot &&
        admin() &&
        (await ctx.confirm(
          'Delete “' + item.title + '”?',
          'This permanently deletes this published snapshot from ' +
            item.hostName +
            '. Existing servers, source backups and retained server data are preserved.',
          'Delete snapshot',
        ))
      ) {
        if (!ctx.isCurrent() || !admin()) return;
        const latest = model.snapshot.snapshots.find(
          (value) => serverKey(value) === key,
        );
        if (
          !latest ||
          latest.unavailable ||
          latest.title !== item.title ||
          latest.created !== item.created ||
          model.busy(item.hostId)
        ) {
          problem =
            'The snapshot changed or its host is busy or unavailable. Review the library before deleting.';
          paint(ctx);
          ctx.root.querySelector('[role="alert"]')?.focus();
          return;
        }
        const job = await ctx.request(
          model.route(item.hostId, '/snapshots/' + item.id + '/remove'),
          {method: 'POST', body: {confirm: true, title: item.title}},
        );
        if (!ctx.isCurrent()) return;
        model.trackJob(item.hostId, job.id);
        if (selected === key) clearDetails();
        notice(
          'Deleting the selected snapshot. Progress appears in Operations.',
        );
        await model.refresh();
        paint(ctx);
      }
    });
  }
  return {
    async mount(ctx) {
      await model.refresh({waitForStatus: false});
      paint(ctx);
      ctx.onDispose(() => {
        filters.composing = false;
        if (loading) clearDetails();
        fileComposing = false;
        fileView = null;
        creation.cancel();
      });
    },
    async refresh(ctx, options) {
      if (!['model', 'poll'].includes(options.reason)) await model.refresh();
      if (
        selected &&
        !model.snapshot.snapshots.some((item) => serverKey(item) === selected)
      )
        clearDetails();
      paint(ctx);
    },
  };
}
