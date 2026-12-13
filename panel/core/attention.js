// Keep fleet reads independent from the full operation and archive history.
// This snapshot contains flags only and never triggers a release lookup.
export function attentionReader({
  backups,
  getJobs,
  getSchedule,
  operations,
  updater,
  game,
}) {
  let sample;
  async function archiveFlags() {
    const jobs = getJobs(),
      schedule = getSchedule();
    const version = [
      jobs[0]?.id,
      jobs[0]?.state,
      schedule.lastRun,
      schedule.hours,
      schedule.enabled,
    ].join(':');
    if (!sample || sample.version !== version || sample.expires <= Date.now()) {
      const reading = backups
        .list()
        .then((items) => backups.health(items))
        .then((health) => ({
          backupFailed: health.lastAttempt?.state === 'failed',
          backupInvalid: health.invalid,
          backupMissing: health.count === 0,
          backupOverdue: !!health.count && health.overdue,
          storageLow: health.storage?.freeBytes < 1024 ** 3,
        }))
        .catch(() => ({backupUnknown: true}));
      sample = {version, expires: Date.now() + 60000, reading};
    }
    return sample.reading;
  }
  return async (status) => {
    const recent = getJobs()
      .filter(
        (job) =>
          ['start', 'restart'].includes(job.action) &&
          ['succeeded', 'failed'].includes(job.state),
      )
      .slice(0, 2);
    const recovery = await game.maintenancePending?.().catch(() => true);
    return {
      ...(await archiveFlags()),
      recoveryRequired: !!(
        recovery ||
        operations.blocked ||
        updater.pendingRestore ||
        status.softwareRecovery?.required ||
        status.software?.recoveryRequired
      ),
      repeatedStarts:
        recent.length === 2 &&
        recent.every(
          (job) =>
            job.state === 'failed' &&
            Date.parse(job.started) >= Date.now() - 86400000,
        ),
      updatePending: !!(
        status.software?.updates?.available ||
        status.software?.updates?.pending ||
        updater.releases?.result?.available
      ),
    };
  };
}
