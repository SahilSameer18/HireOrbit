import test from 'node:test';
import assert from 'node:assert/strict';
import { createCaptureQueue } from '../background/queue.js';

function harness(initial = {}) {
  const data = structuredClone(initial);
  let timestamp = 1000000;
  const storage = {
    get: async () => structuredClone(data),
    set: async (value) => Object.assign(data, structuredClone(value)),
    remove: async (keys) => {
      for (const key of [].concat(keys)) {
        delete data[key];
      }
    },
  };
  const create = () => createCaptureQueue({ storage, now: () => timestamp, random: () => 0.5 });
  return {
    data,
    storage,
    create,
    advance: (ms) => {
      timestamp += ms;
    },
    queue: create(),
  };
}
const capture = (index = 1) => ({
  captureId: `capture-${index}`,
  kind: 'LISTING_SAVED',
  occurredAt: new Date(0).toISOString(),
  fields: {
    company: 'Orbit',
    roleTitle: `Engineer ${index}`,
    jobUrl: `https://example.test/job?id=${index}`,
  },
});

test('migrates old pending storage once, including interruption before legacy removal', async () => {
  const old = { installationId: 'a', capture: capture() };
  const h = harness({ pending: old });
  assert.equal((await h.queue.snapshot()).items[0].capture.captureId, old.capture.captureId);
  assert.equal(h.data.pending, undefined);
  h.data.pending = old;
  assert.equal((await h.create().snapshot()).items.length, 1);
});

test('parallel enqueues/claims preserve all data; stale claim responses are fenced', async () => {
  const h = harness();
  await Promise.all(Array.from({ length: 10 }, (_, i) => h.queue.enqueue(capture(i), 'a')));
  assert.equal((await h.queue.snapshot()).items.length, 10);
  const claims = await Promise.all([h.queue.claim('a'), h.queue.claim('a')]);
  assert.notEqual(claims[0].capture.captureId, claims[1].capture.captureId);
  const original = claims[0];
  h.advance(60001);
  const recovered = await h.create().claim('a');
  assert.equal(recovered.capture.captureId, original.capture.captureId);
  assert.notEqual(recovered.claim, original.claim);
  const receipt = {
    captureId: original.capture.captureId,
    state: 'COMMITTED',
    applicationId: 'app-a',
  };
  assert.equal(await h.queue.settle(receipt.captureId, original.claim, { receipt }), false);
  assert.equal(await h.queue.settle(receipt.captureId, recovered.claim, { receipt }), true);
  assert.equal(
    (await h.queue.snapshot()).items.find((item) => item.capture.captureId === receipt.captureId)
      .state,
    'SYNCED',
  );
});

test('server acceptance then lost response retries the identical payload and records one receipt', async () => {
  const h = harness();
  await h.queue.enqueue(capture(), 'a');
  const first = await h.queue.claim('a');
  // The fake server durably accepted before the worker lost its HTTP response.
  const receipts = new Map([
    [
      first.capture.captureId,
      { captureId: first.capture.captureId, state: 'COMMITTED', applicationId: 'app' },
    ],
  ]);
  h.advance(60001);
  const second = await h.create().claim('a');
  assert.deepEqual(second.capture, first.capture);
  await h.queue.settle(second.capture.captureId, second.claim, {
    receipt: receipts.get(second.capture.captureId),
  });
  assert.equal(receipts.size, 1);
  assert.equal((await h.queue.snapshot()).items[0].state, 'SYNCED');
});

test('rate-limit pause survives restart and gates every queued item', async () => {
  const h = harness();
  await h.queue.enqueue(capture(), 'a');
  await h.queue.enqueue(capture(2), 'a');
  const claim = await h.queue.claim('a');
  await h.queue.settle(claim.capture.captureId, claim.claim, {
    code: 'RATE_LIMITED',
    retryable: true,
    retryAfterMs: 300000,
  });
  assert.equal(await h.create().claim('a'), null);
  await h.queue.retry(claim.capture.captureId, 'a');
  assert.equal(await h.queue.claim('a'), null);
  h.advance(300001);
  assert.ok(await h.queue.claim('a'));
});

test('revocation pauses the installation; queue cannot transfer to a different account', async () => {
  const h = harness();
  await h.queue.enqueue(capture(), 'a');
  assert.equal(await h.queue.claim('b'), null);
  const claim = await h.queue.claim('a');
  await h.queue.settle(claim.capture.captureId, claim.claim, {
    code: 'RECONNECT',
    retryable: false,
  });
  assert.equal(await h.queue.claim('a'), null);
  await assert.rejects(h.queue.enqueue(capture(2), 'a'), /Reconnect/);
  await assert.rejects(h.queue.retry(claim.capture.captureId, 'b'), /No pending/);
  await assert.rejects(h.queue.clear(false), /Resolve/);
  await h.queue.clear(true);
  assert.equal((await h.queue.snapshot()).items.length, 0);
});

test('limits and retention reject overflow without erasing items, expire payloads visibly', async () => {
  const h = harness();
  for (let i = 0; i < 100; i++) {
    await h.queue.enqueue(capture(i), 'a');
  }
  await assert.rejects(h.queue.enqueue(capture(101), 'a'), /Queue is full/);
  assert.equal((await h.queue.snapshot()).items.length, 100);
  h.advance(7 * 86400000);
  const expired = await h.queue.snapshot();
  assert.equal(expired.items.length, 0);
  assert.equal(expired.expiredCount, 100);
  assert.equal(JSON.stringify(expired).includes('Engineer'), false);
  const large = harness();
  await assert.rejects(
    large.queue.enqueue({ ...capture(), fields: { company: 'x'.repeat(1048576) } }, 'a'),
    /Queue is full/,
  );
  assert.equal((await large.queue.snapshot()).items.length, 0);
});

test('failed storage write is never acknowledged and uncertain work is not silently discarded', async () => {
  const h = harness();
  h.storage.set = async () => {
    throw new Error('storage full');
  };
  await assert.rejects(h.queue.enqueue(capture(), 'a'), /storage full/);
  assert.equal(h.data.captureQueue, undefined);
  const available = harness();
  await available.queue.enqueue(capture(), 'a');
  await assert.rejects(available.queue.discard(capture().captureId, false), /Confirm/);
  const claimed = await available.queue.claim('a');
  await available.queue.discard(claimed.capture.captureId, true);
  assert.equal(
    await available.queue.settle(claimed.capture.captureId, claimed.claim, {
      receipt: { captureId: claimed.capture.captureId, state: 'COMMITTED' },
    }),
    false,
  );
  assert.equal((await available.queue.snapshot()).items.length, 0);
});

test('invalid input/conflicts stop retries, receipt mismatch cannot produce success, attempts are bounded', async () => {
  const h = harness();
  await h.queue.enqueue(capture(), 'a');
  const item = await h.queue.claim('a');
  await assert.rejects(
    h.queue.settle(item.capture.captureId, item.claim, {
      receipt: { captureId: 'wrong', state: 'COMMITTED' },
    }),
    /No durable/,
  );
  await h.queue.settle(item.capture.captureId, item.claim, {
    code: 'INVALID_INPUT',
    retryable: false,
  });
  await assert.rejects(h.queue.retry(item.capture.captureId, 'a'), /correction/);
  assert.equal(await h.queue.claim('a'), null);
  const retry = harness();
  await retry.queue.enqueue(capture(), 'a');
  for (let i = 0; i < 8; i++) {
    const claim = await retry.queue.claim('a');
    await retry.queue.settle(claim.capture.captureId, claim.claim, {
      code: 'NETWORK',
      retryable: true,
    });
    retry.advance(3600001);
  }
  assert.equal((await retry.queue.snapshot()).items[0].state, 'FAILED');
  assert.equal(await retry.queue.claim('a'), null);
});

test('snapshots avoid redundant writes; payload identity and receipt retention survive recreation', async () => {
  const h = harness();
  let writes = 0;
  const save = h.storage.set;
  h.storage.set = async (value) => {
    writes += 1;
    await save(value);
  };
  const input = capture();
  await h.queue.enqueue(input, 'a');
  const afterEnqueue = writes;
  await h.queue.snapshot();
  await h.create().snapshot();
  assert.equal(writes, afterEnqueue);
  input.fields.company = 'Changed after enqueue';
  assert.equal((await h.queue.snapshot()).items[0].capture.fields.company, 'Orbit');
  await assert.rejects(h.queue.enqueue(input, 'a'), /capture changed/);
  const claimed = await h.queue.claim('a');
  await h.queue.settle(claimed.capture.captureId, claimed.claim, {
    receipt: { captureId: claimed.capture.captureId, state: 'NEEDS_REVIEW' },
  });
  h.advance(86400000);
  const retained = await h.create().snapshot();
  assert.equal(retained.items.length, 0);
  assert.equal(retained.expiredCount, 0);
});

test('unknown storage versions stay untouched and abandoned leases stop after eight claims', async () => {
  const unknown = harness({ captureQueue: { version: 999, items: [] } });
  await assert.rejects(unknown.queue.snapshot(), /compatible extension build/);
  assert.equal(unknown.data.captureQueue.version, 999);
  const h = harness();
  await h.queue.enqueue(capture(), 'a');
  for (let i = 0; i < 8; i++) {
    assert.ok(await h.create().claim('a'));
    h.advance(60001);
  }
  assert.equal(await h.create().claim('a'), null);
  const item = (await h.queue.snapshot()).items[0];
  assert.equal(item.state, 'FAILED');
  assert.equal(item.errorCode, 'RETRY_LIMIT');
});
