import assert from 'node:assert/strict';
import test from 'node:test';

test('worker uses trusted contexts, durable queue, fixed transport, safe page access and reconnect boundaries', async () => {
  const data = {};
  let listener;
  let alarmListener;
  let injections = 0;
  let currentUrl = 'https://unknown.example/job/42';
  let navigated = false;
  let failUpload = true;
  const uploads = [];
  const alarms = [];
  const hooks = {};
  globalThis.chrome = {
    runtime: {
      id: 'test-extension',
      getURL: (path) => `chrome-extension://test-extension/${path}`,
      onMessage: {
        addListener: (handler) => {
          listener = handler;
        },
      },
      onStartup: {
        addListener: (handler) => {
          hooks.startup = handler;
        },
      },
      onInstalled: {
        addListener: (handler) => {
          hooks.installed = handler;
        },
      },
    },
    alarms: {
      create: async (name, info) => {
        alarms.push({ name, ...info });
      },
      onAlarm: {
        addListener: (handler) => {
          alarmListener = handler;
        },
      },
    },
    storage: {
      local: {
        setAccessLevel: async (options) => assert.equal(options.accessLevel, 'TRUSTED_CONTEXTS'),
        get: async () => structuredClone(data),
        set: async (value) => Object.assign(data, structuredClone(value)),
        remove: async (keys) => {
          for (const key of [].concat(keys)) {
            delete data[key];
          }
        },
      },
    },
    tabs: {
      query: async () => (currentUrl ? [{ id: 1, url: currentUrl }] : []),
      get: async () => ({ id: 1, url: navigated ? 'http://localhost:4174/changed' : currentUrl }),
    },
    scripting: {
      executeScript: async () => {
        injections += 1;
        return [{ result: { pageUrl: currentUrl, fields: { company: 'Orbit' } } }];
      },
    },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.ok(url.startsWith('http://localhost:3000/api/v1/'));
    const body = JSON.parse(options.body);
    if (url.endsWith('/extension/pair')) {
      return Response.json({
        token: 'secret-never-in-popup',
        installation: { id: 'installation-a' },
      });
    }
    uploads.push(body);
    if (failUpload) {
      throw new TypeError('network failed');
    }
    return Response.json({
      captureId: body.captureId,
      state: 'COMMITTED',
      applicationId: 'app-a',
      ...(body.jdText ? { snapshotStatus: 'SAVED' } : {}),
    });
  };
  try {
    await import('../background/worker.js');
    const sender = { id: chrome.runtime.id, url: chrome.runtime.getURL('popup/popup.html') };
    const send = (message, context = sender) =>
      new Promise((resolve) => listener(message, context, resolve));
    assert.match((await send({ type: 'STATE' }, { ...sender, tab: { id: 1 } })).error, /Untrusted/);
    await send({ type: 'PAIR', code: 'a'.repeat(32) });
    const state = await send({ type: 'STATE' });
    assert.equal(JSON.stringify(state).includes('secret-never'), false);
    assert.equal((await send({ type: 'READ' })).result.unavailable, true);
    for (const url of [
      'https://www.linkedin.com/jobs/view/42',
      'https://www.instahyre.com/job/42',
      'https://www.indeed.com/viewjob?jk=42',
      'chrome://extensions/',
      null,
    ]) {
      currentUrl = url;
      assert.equal((await send({ type: 'READ' })).result.unavailable, true);
    }
    assert.equal(injections, 0);
    currentUrl = 'http://localhost:4174/job?id=42';
    assert.equal((await send({ type: 'READ' })).result.fields.company, 'Orbit');
    navigated = true;
    assert.match((await send({ type: 'READ' })).error, /page changed/);
    const capture = {
      type: 'CAPTURE',
      kind: 'LISTING_SAVED',
      fields: { company: 'Orbit', roleTitle: 'Engineer', jobUrl: 'https://example.test/job?id=42' },
    };
    const accepted = await send(capture);
    assert.equal(accepted.result.queued, true);
    const captureId = accepted.result.captureId;
    assert.equal(data.captureQueue.items[0].capture.captureId, captureId);
    assert.equal((await send(capture)).result.captureId, captureId);
    assert.match((await send({ type: 'PAIR', code: 'b'.repeat(32) })).error, /Resolve/);
    assert.match((await send({ type: 'DISCONNECT' })).error, /Resolve/);
    failUpload = false;
    // Recreate the actual worker module with only persisted Chrome storage retained.
    data.captureQueue.items[0].nextAttemptAt = 0;
    await import('../background/worker.js?restart-test');
    await hooks.startup();
    assert.equal(data.captureQueue.items[0].state, 'SYNCED');
    const receipt = await send({ type: 'RETRY', captureId });
    assert.equal(receipt.result.captureId, captureId);
    assert.equal(uploads.length, 2);
    assert.deepEqual(uploads[0], uploads[1]);
    assert.equal(data.captureQueue.items[0].state, 'SYNCED');
    assert.equal(
      JSON.stringify((await send({ type: 'EXPORT' })).result).includes('secret-never'),
      false,
    );
    await hooks.startup();
    await hooks.installed();
    await alarmListener({ name: 'hireorbit-capture-recovery' });
    assert.ok(alarms.length > 0);
    assert.equal(uploads.length, 2);
    const jdText = 'Synthetic description marker - never persist this text';
    const described = await send({
      ...capture,
      fields: { ...capture.fields, roleTitle: 'Different role' },
      jdText,
    });
    assert.equal(described.result.snapshotStatus, 'SAVED');
    assert.equal(uploads.at(-1).jdText, jdText);
    assert.equal(JSON.stringify(data).includes(jdText), false);
    assert.equal(JSON.stringify((await send({ type: 'EXPORT' })).result).includes(jdText), false);
    failUpload = true;
    const offline = await send({
      ...capture,
      fields: { ...capture.fields, roleTitle: 'Offline role' },
      jdText,
    });
    assert.equal(offline.result.snapshotStatus, 'NOT_SAVED');
    assert.equal(offline.result.queued, true);
    assert.equal(JSON.stringify(data).includes(jdText), false);
    assert.match((await send({ ...capture, jdText: 'x'.repeat(25001) })).error, /description/);
    await send({ type: 'DISCONNECT', discardPending: true });
    assert.equal(data.credential, undefined);
    assert.equal(data.captureQueue.items.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.chrome;
  }
});
