/**
 * Execute bounded due jobs and pre-tick reconciliation while persisting heartbeat telemetry.
 */
export function createSchedulerService({
  db,
  env,
  jobService,
  handlers = {},
  preTickHooks = [],
  getScopeUserIds = null,
  logger = null,
}) {
  const activeLeases = new Map();

  /** Execute one bounded scheduler tick and return strictly non-personal summary counts. */
  async function runTick({ maxJobs = env.MAX_JOBS_PER_TICK, now = new Date() } = {}) {
    const limit = Math.max(1, Math.min(env.MAX_JOBS_PER_TICK, Number(maxJobs) || env.MAX_JOBS_PER_TICK));
    const userIds = typeof getScopeUserIds === 'function' ? getScopeUserIds() : null;
    const oldestDueAgeSec = await jobService.getOldestDueAgeSeconds({ userIds, now });
    const preTickSummary = {};

    for (const hook of preTickHooks) {
      try {
        const result = await hook({ now, userIds });

        if (result && typeof result === 'object') {
          Object.assign(preTickSummary, result);
        }
      } catch (err) {
        logger?.warn({ errorCode: err?.code || 'PRE_TICK_FAILED' }, 'Scheduler pre-tick hook failed');
      }
    }

    const claimedJobs = await jobService.claimDueJobs({ limit, userIds, now });
    let succeeded = 0;
    let failed = 0;
    let lastErrorCode = null;

    for (const job of claimedJobs) {
      activeLeases.set(job.id, { jobId: job.id, fenceToken: job.fenceToken });

      try {
        const handler = handlers[job.type];

        if (!handler) {
          throw Object.assign(new Error(`No handler for job type ${job.type}`), { code: 'UNKNOWN_JOB_TYPE' });
        }

        const outcome = await handler(job, { now: new Date() });

        const committed = outcome?.requeue
          ? await jobService.requeueJob({
              jobId: job.id,
              fenceToken: job.fenceToken,
              runAfter: outcome.runAfter || new Date(),
              now: new Date(),
            })
          : await jobService.completeJob({
              jobId: job.id,
              fenceToken: job.fenceToken,
              now: new Date(),
            });

        if (committed.committed) {
          succeeded += 1;
        }
      } catch (err) {
        failed += 1;
        lastErrorCode = err?.code || 'JOB_EXECUTION_FAILED';
        logger?.warn({ jobId: job.id, jobType: job.type, errorCode: lastErrorCode }, 'Durable job execution failed');

        await jobService.failOrRetryJob({
          jobId: job.id,
          fenceToken: job.fenceToken,
          errorCode: lastErrorCode,
          nonRetryable: Boolean(err?.nonRetryable),
          now: new Date(),
        });
      } finally {
        activeLeases.delete(job.id);
      }
    }

    await db.prisma.schedulerHeartbeat.upsert({
      where: { key: 'primary' },
      create: {
        key: 'primary',
        lastTickAt: now,
        lastSuccessAt: failed === 0 ? now : null,
        lastErrorCode,
        jobsClaimed: claimedJobs.length,
        jobsSucceeded: succeeded,
        jobsFailed: failed,
        oldestDueAgeSec,
      },
      update: {
        lastTickAt: now,
        ...(failed === 0 ? { lastSuccessAt: now } : {}),
        lastErrorCode,
        jobsClaimed: claimedJobs.length,
        jobsSucceeded: succeeded,
        jobsFailed: failed,
        oldestDueAgeSec,
      },
    });

    return {
      claimed: claimedJobs.length,
      succeeded,
      failed,
      oldestDueAgeSec,
      ...preTickSummary,
    };
  }

  /** Release any job leases held by this process on graceful server shutdown. */
  async function releaseActiveLeases({ now = new Date() } = {}) {
    if (activeLeases.size === 0) {
      return { released: 0 };
    }

    const leases = Array.from(activeLeases.values());
    activeLeases.clear();

    return jobService.releaseLeases({ leases, now });
  }

  return {
    runTick,
    releaseActiveLeases,
  };
}
