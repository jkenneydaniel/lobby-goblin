import {createHash, randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {assert, sleep} from '../common.js';
import {ConfigurationRepository} from './storage/state-repositories.js';
import {normalizeStatus, validateActionRequest} from './game-contract.js';

const actor = 'maintenance window';
const minute = 60_000;
const deadline = (plan) =>
  Date.parse(plan.startAt) + plan.windowMinutes * minute;
const publicPlan = ({
  id,
  label,
  startAt,
  windowMinutes,
  backup,
  countdown,
  waitEmpty,
  scheduledBy,
  state,
  finishedAt,
  jobId,
  cancelledBy,
}) => ({
  id,
  label,
  startAt,
  windowMinutes,
  backup,
  countdown,
  waitEmpty,
  scheduledBy,
  state,
  finishedAt,
  jobId,
  cancelledBy,
});
const requestId = (plan) => 'window_' + plan.id;

// A schedule is a single, explicitly approved installation policy. The durable
// claim precedes the normal job reservation. Only a waiting plan may start.
// A process lost between claim and reservation leaves an interrupted record.
export function maintenanceWindows({
  ctx,
  game,
  module,
  now = Date.now,
  pause = sleep,
}) {
  const repository = new ConfigurationRepository(
    ctx.config.state,
    'maintenance-window',
    {version: 1, pending: null, history: []},
  );
  const scope = createHash('sha256')
    .update(
      JSON.stringify([
        module.id,
        ctx.env.FLEET_ID,
        ctx.env.FLEET_INSTANCE,
        ctx.config.container,
      ]),
    )
    .digest('hex');
  let record,
    writing = Promise.resolve(),
    polling = false,
    closed = false;
  const policy = async () => (await game.maintenancePolicy?.()) || {};
  const current = () => record?.value.pending;
  const hasRestart = () => Object.hasOwn(module.contract.actions, 'restart');
  function serialized(work) {
    const result = writing.then(async () => {
      record ??= await repository.read();
      const {version, pending, history} = record.value;
      assert(
        version === 1 &&
          Array.isArray(history) &&
          history.length <= 30 &&
          (pending === null ||
            (pending?.scope === scope &&
              typeof pending.id === 'string' &&
              /^[0-9a-f-]{36}$/.test(pending.id))),
        'Check the maintenance record and its installation before continuing.',
        409,
      );
      return work();
    });
    writing = result.catch(() => {});
    return result;
  }
  async function save(pending, history = record.value.history) {
    await repository.save(record, {version: 1, pending, history});
  }
  async function finish(plan, state, extra = {}) {
    if (current()?.id !== plan.id) return;
    const entry = publicPlan({
      ...plan,
      state,
      finishedAt: new Date(now()).toISOString(),
      ...extra,
    });
    await save(null, [entry, ...record.value.history].slice(0, 30));
  }
  function validateOptions(plan, rule) {
    assert(
      typeof plan.startAt === 'string' &&
        Number.isFinite(Date.parse(plan.startAt)) &&
        new Date(plan.startAt).toISOString() === plan.startAt &&
        [15, 30, 60, 120].includes(plan.windowMinutes),
      'Choose a valid maintenance start and window.',
    );
    assert(
      [0, 60, 300].includes(plan.countdown) &&
        (!plan.countdown || typeof rule.announce === 'function'),
      'Choose a supported countdown.',
    );
    assert(
      typeof plan.waitEmpty === 'boolean' &&
        (!plan.waitEmpty || rule.players === true),
      'This application does not report online players.',
    );
    assert(
      typeof plan.backup === 'boolean' &&
        (!plan.backup ||
          (plan.action === 'restart' &&
            ['online', 'cycle', 'stopped'].includes(rule.restartBackup))),
      'Choose a supported pre-restart backup.',
    );
  }
  async function prepare(action, params, rule) {
    assert(
      typeof action === 'string' &&
        Object.hasOwn(module.contract.actions, action),
      'Unsupported maintenance action.',
    );
    if (action === 'restart')
      return {params: {confirm: true}, label: 'Restart'};
    assert(
      Object.hasOwn(rule.actions || {}, action),
      'This action cannot be scheduled.',
    );
    const choice = await rule.actions[action](params);
    assert(
      typeof choice.label === 'string' &&
        choice.label.length > 0 &&
        choice.label.length <= 240 &&
        choice.params?.confirm === true &&
        typeof choice.params.review === 'string' &&
        /^[a-f0-9]{64}$/.test(choice.params.review),
      'Review the exact maintenance target.',
      409,
    );
    return choice;
  }
  function options(rule) {
    return {
      restart: hasRestart(),
      players: rule.players === true,
      announce: typeof rule.announce === 'function',
      backup: !!rule.restartBackup,
      software: Object.hasOwn(rule.actions || {}, 'software-update'),
    };
  }
  async function read() {
    const {pending, history} = await serialized(() => record.value);
    return {
      options: pending
        ? {}
        : await policy().then(options, () => ({unavailable: true})),
      pending: pending ? publicPlan(pending) : null,
      history: history.map(publicPlan),
    };
  }
  async function mutate(body, user) {
    assert(
      body && typeof user === 'string' && user.length > 0 && user.length <= 100,
      'A maintenance administrator is required.',
    );
    if (body.operation === 'cancel') {
      await serialized(async () => {
        const plan = current();
        assert(
          plan &&
            plan.id === body.id &&
            body.confirm === true &&
            ['waiting', 'claimed'].includes(plan.state),
          'This maintenance window changed or already started. Refresh and review it.',
          409,
        );
        await finish(plan, 'cancelled', {cancelledBy: user});
      });
      return {cancelled: true};
    }
    assert(
      ['review', 'schedule'].includes(body.operation),
      'Choose a maintenance operation.',
    );
    const rule = await policy();
    const choice = await prepare(body.action, body.params, rule);
    if (body.operation === 'review')
      return {label: choice.label, params: choice.params};
    assert(
      body.confirm === true &&
        (body.action === 'restart' ||
          body.params?.review === choice.params.review),
      'Confirm this exact maintenance action first.',
      409,
    );
    const plan = {
      id: randomUUID(),
      scope,
      action: body.action,
      params: choice.params,
      label: choice.label,
      startAt: body.startAt,
      windowMinutes: body.windowMinutes,
      countdown: body.countdown,
      backup: body.backup,
      waitEmpty: body.waitEmpty,
      scheduledBy: user,
      state: 'waiting',
    };
    validateOptions(plan, rule);
    await validate(plan);
    return serialized(async () => {
      assert(
        !current(),
        'Cancel the existing window before scheduling another.',
        409,
      );
      const begins = Date.parse(plan.startAt);
      assert(
        begins > now() && begins <= now() + 30 * 24 * 60 * minute,
        'Choose a future start within 30 days.',
      );
      await save(plan);
      return publicPlan(plan);
    });
  }
  async function validate({action, params}) {
    const body = validateActionRequest(module, {action, params});
    await game.validateAction(body, {scheduled: true});
  }
  async function ready(plan, rule, allowStopped = false) {
    if (rule.ready) return (await rule.ready(plan.waitEmpty)) === true;
    game.invalidate();
    const status = normalizeStatus(module, await game.status());
    if (
      allowStopped &&
      !plan.waitEmpty &&
      !plan.countdown &&
      status.running === false
    )
      return true;
    if (!status.ready || !status.running) return false;
    if (!plan.waitEmpty) return true;
    return rule.empty
      ? (await rule.empty()) === true
      : status.summary.players.online === 0;
  }
  function valid(plan) {
    assert(
      !closed &&
        current()?.id === plan.id &&
        now() >= Date.parse(plan.startAt) &&
        now() < deadline(plan),
      'The maintenance window was cancelled or expired.',
      409,
    );
  }
  function scheduled(plan) {
    let rule, choice;
    async function guard() {
      valid(plan);
      assert(
        !ctx.imageMigrationPending &&
          !ctx.updater.busy &&
          !ctx.updater.pendingRestore &&
          (await ready(plan, rule, choice.allowStopped)),
        'Maintenance prerequisites changed. Review readiness and online players.',
        409,
      );
      valid(plan);
    }
    return {
      guard,
      backup: plan.backup,
      async before(job) {
        valid(plan);
        rule = await policy();
        validateOptions(plan, rule);
        choice = await prepare(plan.action, plan.params, rule);
        assert(
          isDeepStrictEqual(choice.params, plan.params) &&
            choice.label === plan.label,
          'The reviewed maintenance target changed.',
          409,
        );
        await validate(plan);
        await guard();
        if (plan.countdown) {
          const end = now() + plan.countdown * 1000;
          assert(
            end < deadline(plan),
            'Too little time remains for the full countdown.',
            409,
          );
          for (const seconds of [300, 60, 10, 0]) {
            if (seconds > plan.countdown) continue;
            while (now() < end - seconds * 1000) {
              await pause(Math.min(1000, end - seconds * 1000 - now()));
              valid(plan);
            }
            if (seconds) {
              const message =
                'Scheduled maintenance in ' + seconds + ' seconds.';
              await ctx.stageMessage(job, message, 'maintenance-countdown');
              valid(plan);
              await rule.announce(message);
            }
          }
          await validate(plan);
          await guard();
        }
        await serialized(async () => {
          valid(plan);
          await save({...plan, state: 'executing', jobId: job.id});
        });
        if (plan.backup && rule.restartBackup !== 'stopped') {
          await ctx.stageMessage(
            job,
            'Creating a verified maintenance backup…',
            'maintenance-backup',
          );
          await guard();
          await ctx.backups.create('before-maintenance');
          // Rust saves, stops and resumes as part of creating its backup.
          if (rule.restartBackup === 'cycle')
            return 'Restarted with a verified backup.';
        }
        await guard();
      },
    };
  }
  async function tick() {
    if (polling || closed || (record && !current())) return;
    polling = true;
    try {
      const plan = await serialized(() => current());
      if (!plan) return;
      if (plan.state !== 'waiting') {
        const job = ctx.jobs.find(
          (item) => item.requestId === requestId(plan) && item.actor === actor,
        );
        if (job && ctx.active?.id === job.id) return;
        const state = ['succeeded', 'failed'].includes(job?.state)
          ? job.state
          : 'interrupted';
        return await serialized(() => finish(plan, state, {jobId: job?.id}));
      }
      if (now() < Date.parse(plan.startAt)) return;
      if (now() >= deadline(plan) - plan.countdown * 1000)
        return await serialized(() => finish(plan, 'expired'));
      if (!ctx.backgroundAvailable || (await game.maintenancePending?.()))
        return;
      const rule = await policy();
      validateOptions(plan, rule);
      // Do not occupy the job slot while waiting for the server to empty.
      if (
        (plan.waitEmpty ||
          plan.countdown ||
          ['restart', 'software-update'].includes(plan.action)) &&
        !(await ready(plan, rule))
      )
        return;
      const claimed = await serialized(async () => {
        if (
          closed ||
          current()?.id !== plan.id ||
          !ctx.backgroundAvailable ||
          now() + plan.countdown * 1000 >= deadline(plan)
        )
          return false;
        await save({...plan, state: 'claimed'});
        return true;
      });
      if (!claimed) return;
      try {
        await ctx.runJob(plan.action, plan.params, actor, {
          requestId: requestId(plan),
          window: scheduled(plan),
        });
      } catch {
        // A lost response can follow an accepted reservation. Reconcile by
        // request ID on the next tick. Never automatically retry this claim.
      }
    } finally {
      polling = false;
    }
  }
  return {
    read,
    mutate,
    tick,
    close() {
      closed = true;
    },
  };
}
