import {escapeHTML as esc} from '../shared/view.js';
import {serverKey} from './host-paths.js';
import {serverResourceSample} from './cards.js';

// No separate status fan-out. Never render controller-provided diagnostics
// or destinations. A disconnected host accounts for all of its stale rows.
export function fleetAttention(snapshot, admin) {
  if (!admin || snapshot.assigned) return '';
  const issues = [];
  function issue(owner, label, path, action, key) {
    issues.push(`<li><a href="${esc(path)}" data-server-focus="attention:${esc(key)}">
      <strong>${esc(owner)}</strong><span>${esc(label)}</span><span>${esc(action)} →</span>
    </a></li>`);
  }
  const connected = new Set();
  for (const host of snapshot.hosts) {
    if (!host.connected) {
      issue(
        host.name,
        'Host unavailable',
        '#hosts',
        'Check connection',
        host.id,
      );
      continue;
    }
    connected.add(host.id);
    if (host.aligned === false)
      issue(host.name, 'Agent update needed', '#hosts', 'Review host', host.id);
    if (host.snapshotsUnavailable)
      issue(
        host.name,
        'Snapshot library unavailable',
        '#library',
        'Check snapshots',
        host.id + ':library',
      );
    if (
      snapshot.jobs?.some(
        (job) => job.hostId === host.id && job.recovery?.required,
      )
    )
      issue(
        host.name,
        'Interrupted operation',
        '#operations',
        'Review recovery',
        host.id + ':jobs',
      );
  }
  if (snapshot.workflowUnavailable)
    issue(
      'Fleet',
      'Some operation updates unavailable',
      '#operations',
      'Check progress',
      'workflow',
    );
  for (const server of snapshot.servers) {
    if (
      !connected.has(server.hostId) ||
      server.unavailable ||
      server.state === 'removed'
    )
      continue;
    const key = serverKey(server);
    const value = snapshot.live.get(key);
    const flags = value?.attention;
    const report = (label, section, action) =>
      issue(
        server.name + ' · ' + server.hostName,
        label,
        server.manageUrl + '#' + section,
        action,
        key + ':' + section,
      );
    if (snapshot.unreachable?.has(key)) {
      report('Status unavailable', 'overview', 'Check server');
      continue;
    }
    if (flags?.recoveryRequired)
      report('Interrupted operation', 'operations', 'Review recovery');
    if (flags?.repeatedStarts)
      report('Repeated startup failures', 'logs', 'Inspect logs');
    else if (server.state === 'attention' && !value?.ready)
      report('Server needs attention', 'logs', 'Inspect logs');
    const backups = [];
    if (flags?.backupUnknown) backups.push('Backup status unavailable');
    if (flags?.backupFailed) backups.push('Last backup failed');
    if (flags?.backupInvalid) backups.push('Integrity check failed');
    if (flags?.backupMissing) backups.push('No backups yet');
    else if (flags?.backupOverdue) backups.push('Backup overdue');
    if (flags?.storageLow) backups.push('Low storage');
    if (backups.length)
      report(backups.join(' · '), 'backups', 'Review backups');
    const memory = serverResourceSample(server, snapshot)?.memory;
    if (
      memory != null &&
      Number.isFinite(server.memoryGiB) &&
      server.memoryGiB > 0 &&
      memory >= server.memoryGiB * 2 ** 30 * 0.9
    )
      report('Using at least 90% of memory limit', 'overview', 'View readings');
    if (flags?.updatePending)
      report(
        'Software update pending',
        server.updates?.target || 'overview',
        'Review update',
      );
  }
  if (!issues.length) return '';
  return `<details class="fleet-attention">
    <summary data-server-focus="fleet-attention"><strong>${issues.length}</strong> ${issues.length === 1 ? 'item needs' : 'items need'} attention across the fleet</summary>
    <ul aria-label="Issues across all loaded hosts">${issues.join('')}</ul>
  </details>`;
}
