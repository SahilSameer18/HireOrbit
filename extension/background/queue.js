/** Durable metadata-only queue. Only the service worker may mutate this store. */
export function createCaptureQueue({
  storage,
  now = Date.now,
  random = Math.random,
  uuid = () => crypto.randomUUID(),
}) {
  const DAY = 86400000;
  let writes = Promise.resolve();

  /** Serialize storage read/modify/write; never retain this lock across network I/O. */
  function mutate(operation) {
    const next = writes.then(async () => {
      const saved = await storage.get(['captureQueue', 'pending']);
      const queue = saved.captureQueue || {
        version: 2,
        items: [],
        expiredCount: 0,
        blockedInstallationId: null,
        throttleUntil: 0,
      };
      if (queue.version !== 2 || !Array.isArray(queue.items)) {
        throw new Error(
          'Queue storage needs attention. Keep this browser data and use a compatible extension build.',
        );
      }
      const original = JSON.stringify(saved.captureQueue);
      const timestamp = now();
      // Migration is idempotent if the worker stops between the durable write and removal.
      if (
        saved.pending &&
        !queue.items.some((item) => item.capture.captureId === saved.pending.capture.captureId)
      ) {
        queue.items.push(makeItem(saved.pending.capture, saved.pending.installationId, timestamp));
      }
      queue.items = queue.items.filter((item) => {
        const acknowledged = ['SYNCED', 'NEEDS_REVIEW'].includes(item.state);
        const expired =
          timestamp - (acknowledged ? item.updatedAt : item.createdAt) >=
          (acknowledged ? DAY : 7 * DAY);
        if (expired && !acknowledged) {
          queue.expiredCount = Math.min(999999, queue.expiredCount + 1);
        }
        return !expired;
      });
      const result = await operation(queue, timestamp);
      if (
        queue.items.length > 100 ||
        new TextEncoder().encode(JSON.stringify(queue)).length > 1048576
      ) {
        throw new Error(
          'Queue is full. Resolve or export and discard captures before adding more.',
        );
      }
      if (JSON.stringify(queue) !== original) {
        await storage.set({ captureQueue: queue });
      }
      if (saved.pending) {
        await storage.remove('pending');
      }
      return structuredClone(result);
    });
    writes = next.catch(() => {});
    return next;
  }

  /** Keep the payload immutable so ambiguous uploads can always recover their original receipt. */
  function makeItem(capture, installationId, timestamp) {
    return {
      capture: structuredClone(capture),
      installationId,
      state: 'PENDING',
      createdAt: timestamp,
      updatedAt: timestamp,
      nextAttemptAt: timestamp,
      attempts: 0,
      claim: null,
      leaseUntil: 0,
      errorCode: null,
      receipt: null,
    };
  }

  /** Return safe queue data; credentials never belong in this store. */
  function snapshot() {
    return mutate((queue) => queue);
  }

  /** Persist before transport; repeated enqueue with the same identity cannot overwrite fields. */
  function enqueue(capture, installationId) {
    return mutate((queue, timestamp) => {
      const existing = queue.items.find((item) => item.capture.captureId === capture.captureId);
      if (existing) {
        if (
          JSON.stringify(existing.capture) !== JSON.stringify(capture) ||
          existing.installationId !== installationId
        ) {
          throw new Error('This capture changed. Resolve its original receipt first.');
        }
        return existing;
      }
      const repeated = queue.items.find(
        (item) =>
          item.installationId === installationId &&
          !['SYNCED', 'NEEDS_REVIEW'].includes(item.state) &&
          timestamp - item.createdAt < 60000 &&
          item.capture.kind === capture.kind &&
          JSON.stringify(item.capture.fields) === JSON.stringify(capture.fields),
      );
      if (repeated) {
        return repeated;
      }
      if (queue.blockedInstallationId === installationId) {
        throw new Error('Reconnect this browser before adding captures.');
      }
      const item = makeItem(capture, installationId, timestamp);
      queue.items.push(item);
      return item;
    });
  }

  /** Claim one due item; an expired claim may be replayed only with its unchanged capture UUID. */
  function claim(installationId) {
    return mutate((queue, timestamp) => {
      if (queue.blockedInstallationId === installationId || queue.throttleUntil > timestamp) {
        return null;
      }
      for (const entry of queue.items) {
        if (entry.state === 'UPLOADING' && entry.leaseUntil <= timestamp && entry.attempts >= 8) {
          entry.state = 'FAILED';
          entry.errorCode = 'RETRY_LIMIT';
          entry.claim = null;
        }
      }
      const item = queue.items.find(
        (entry) =>
          entry.installationId === installationId &&
          ((entry.state === 'PENDING' && entry.nextAttemptAt <= timestamp) ||
            (entry.state === 'UPLOADING' && entry.leaseUntil <= timestamp)),
      );
      if (!item) {
        return null;
      }
      item.claim = uuid();
      item.leaseUntil = timestamp + 60000;
      item.state = 'UPLOADING';
      item.attempts += 1;
      item.updatedAt = timestamp;
      return item;
    });
  }

  /** Fence delayed responses so discarded/replaced claims cannot restore old local state. */
  function settle(id, claimId, outcome) {
    return mutate((queue, timestamp) => {
      const item = queue.items.find((entry) => entry.capture.captureId === id);
      if (!item || item.claim !== claimId || item.state !== 'UPLOADING') {
        return false;
      }
      item.claim = null;
      item.leaseUntil = 0;
      item.updatedAt = timestamp;
      if (outcome.receipt) {
        const receipt = outcome.receipt;
        if (receipt.captureId !== id || !['COMMITTED', 'NEEDS_REVIEW'].includes(receipt.state)) {
          throw new Error('No durable receipt confirmed.');
        }
        item.state = receipt.state === 'NEEDS_REVIEW' ? 'NEEDS_REVIEW' : 'SYNCED';
        item.receipt = {
          captureId: id,
          state: receipt.state,
          applicationId: receipt.applicationId || null,
          duplicate: Boolean(receipt.duplicate),
        };
        item.errorCode = null;
      } else {
        item.errorCode = outcome.code;
        if (outcome.code === 'RECONNECT') {
          queue.blockedInstallationId = item.installationId;
          item.state = 'RECONNECT';
        } else if (!outcome.retryable || item.attempts >= 8) {
          item.state = 'FAILED';
        } else {
          const backoff = Math.min(3600000, 60000 * 2 ** Math.min(item.attempts - 1, 6));
          item.nextAttemptAt =
            timestamp +
            Math.max(Math.round(backoff * (0.75 + random() * 0.5)), outcome.retryAfterMs || 0);
          item.state = 'PENDING';
          if (outcome.code === 'RATE_LIMITED') {
            queue.throttleUntil = item.nextAttemptAt;
          }
        }
      }
      return true;
    });
  }

  /** Retry unchanged data only; input rejection must be resolved before constructing a replacement. */
  function retry(id, installationId) {
    return mutate((queue, timestamp) => {
      const item = queue.items.find(
        (entry) => entry.capture.captureId === id && entry.installationId === installationId,
      );
      if (!item) {
        throw new Error('No pending capture matches this browser.');
      }
      if (queue.blockedInstallationId === installationId) {
        throw new Error('Reconnect this browser before retrying.');
      }
      if (item.state === 'UPLOADING' && item.leaseUntil > timestamp) {
        return item;
      }
      if (['SYNCED', 'NEEDS_REVIEW'].includes(item.state)) {
        return item;
      }
      if (['INVALID_INPUT', 'CONFLICT'].includes(item.errorCode)) {
        throw new Error(
          'This capture needs correction. Export and discard it before creating a corrected capture.',
        );
      }
      item.state = 'PENDING';
      item.attempts = 0;
      item.nextAttemptAt = Math.max(timestamp, queue.throttleUntil);
      return item;
    });
  }

  /** Require explicit confirmation for unresolved work, including uncertain server acknowledgements. */
  function discard(id, confirmed) {
    return mutate((queue) => {
      const item = queue.items.find((entry) => entry.capture.captureId === id);
      if (item && !['SYNCED', 'NEEDS_REVIEW'].includes(item.state) && confirmed !== true) {
        throw new Error('Confirm discard after checking HireOrbit for an interrupted upload.');
      }
      queue.items = queue.items.filter((entry) => entry.capture.captureId !== id);
    });
  }

  /** Re-pairing cannot transfer old installation work into a new account. */
  function clear(confirmed) {
    return mutate((queue) => {
      if (
        queue.items.some((item) => !['SYNCED', 'NEEDS_REVIEW'].includes(item.state)) &&
        confirmed !== true
      ) {
        throw new Error('Resolve or explicitly discard pending captures before disconnecting.');
      }
      queue.items = [];
      queue.blockedInstallationId = null;
      queue.throttleUntil = 0;
      queue.expiredCount = 0;
    });
  }

  return { snapshot, enqueue, claim, settle, retry, discard, clear };
}
