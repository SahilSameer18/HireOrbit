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
  heartbeatKey = 'primary',
}) {
  const activeLeases = new Map();

  /** Execute one bounded scheduler tick and return strictly non-personal summary counts. */
  async function runTick({ maxJobs = env.MAX_JOBS_PER_TICK, now = new Date() } = {}) {
    const limit = Math.max(
      1,
      Math.min(env.MAX_JOBS_PER_TICK, Number(maxJobs) || env.MAX_JOBS_PER_TICK),
    );
    const userIds = typeof getScopeUserIds === 'function' ? getScopeUserIds() : null;
    const startedAt = Date.now();
    const deadlineAt = startedAt + 45_000;
    const oldestDueAgeSec = await jobService.getOldestDueAgeSeconds({ userIds, now });
    const preTickSummary = {};
    let maintenanceFailed = 0;

    for (const hook of preTickHooks) {
      try {
        const result = await hook({ now, userIds, deadlineAt });

        if (result && typeof result === 'object') {
          Object.assign(preTickSummary, result);
          maintenanceFailed += Number(result.watchRenewalsFailed || 0);
        }
      } catch (err) {
        maintenanceFailed += 1;
        logger?.warn(
          { errorCode: err?.code || 'PRE_TICK_FAILED' },
          'Scheduler pre-tick hook failed',
        );
      }
    }

    const claimedIds = [];
    let succeeded = 0;
    let failed = 0;
    let lastErrorCode = maintenanceFailed ? 'SCHEDULER_MAINTENANCE_FAILED' : null;

    // Claim just before execution; queued jobs must not spend their lease waiting on earlier jobs.
    while (claimedIds.length < limit && Date.now() < deadlineAt) {
      const [job] = await jobService.claimDueJobs({
        limit: 1,
        userIds,
        excludeIds: claimedIds,
        now: new Date(),
      });

      if (!job) {
        break;
      }

      claimedIds.push(job.id);
      activeLeases.set(job.id, { jobId: job.id, fenceToken: job.fenceToken });
      let renewing = false;

      /** Keep a long-running provider request leased without overlapping renewal writes. */
      async function renew() {
        if (renewing) {
          return;
        }

        renewing = true;

        try {
          await jobService.renewLease({ jobId: job.id, fenceToken: job.fenceToken });
        } catch {
          logger?.warn(
            { jobId: job.id, errorCode: 'LEASE_RENEW_FAILED' },
            'Job lease renewal failed',
          );
        } finally {
          renewing = false;
        }
      }

      const renewal = setInterval(renew, 15_000);
      renewal.unref();

      try {
        const handler = handlers[job.type];

        if (!handler) {
          throw Object.assign(new Error(`No handler for job type ${job.type}`), {
            code: 'UNKNOWN_JOB_TYPE',
          });
        }

        const outcome = await handler(job, { now: new Date(), deadlineAt });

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
        logger?.warn(
          { jobId: job.id, jobType: job.type, errorCode: lastErrorCode },
          'Durable job execution failed',
        );

        await jobService.failOrRetryJob({
          jobId: job.id,
          fenceToken: job.fenceToken,
          errorCode: lastErrorCode,
          nonRetryable: Boolean(err?.nonRetryable),
          now: new Date(),
        });
      } finally {
        clearInterval(renewal);
        activeLeases.delete(job.id);
      }
    }

    await db.prisma.schedulerHeartbeat.upsert({
      where: { key: heartbeatKey },
      create: {
        key: heartbeatKey,
        lastTickAt: now,
        lastSuccessAt: failed === 0 && maintenanceFailed === 0 ? now : null,
        lastErrorCode,
        jobsClaimed: claimedIds.length,
        jobsSucceeded: succeeded,
        jobsFailed: failed,
        oldestDueAgeSec,
      },
      update: {
        lastTickAt: now,
        ...(failed === 0 && maintenanceFailed === 0 ? { lastSuccessAt: now } : {}),
        lastErrorCode,
        jobsClaimed: claimedIds.length,
        jobsSucceeded: succeeded,
        jobsFailed: failed,
        oldestDueAgeSec,
      },
    });

    return {
      claimed: claimedIds.length,
      succeeded,
      failed,
      oldestDueAgeSec,
      maintenanceFailed,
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
