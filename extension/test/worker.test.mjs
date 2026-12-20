import assert from 'node:assert/strict';
import test from 'node:test';

// Exercise the real worker boundary without granting a test page extension privileges.
test('worker protects credentials, retains receipt identity and blocks unknown page injection', async () => {
  const data = {};
  let listener;
  let injections = 0;
  let currentUrl = 'https://unknown.example/job/42';
  let navigated = false;
  let failUpload = true;
  const uploads = [];
  globalThis.chrome = {
    runtime: {
      id: 'test-extension',
      getURL: (path) => `chrome-extension://test-extension/${path}`,
      onMessage: {
        addListener: (handler) => {
          listener = handler;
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
    });
  };
  try {
    await import('../background/worker.js');
    const sender = {
      id: chrome.runtime.id,
      url: chrome.runtime.getURL('popup/popup.html'),
    };
    const send = (message, context = sender) =>
      new Promise((resolve) => listener(message, context, resolve));
    assert.match((await send({ type: 'STATE' }, { ...sender, tab: { id: 1 } })).error, /Untrusted/);
    await send({ type: 'PAIR', code: 'a'.repeat(32) });
    const state = await send({ type: 'STATE' });
    assert.equal(JSON.stringify(state).includes('secret-never'), false);
    assert.equal((await send({ type: 'READ' })).result.unavailable, true);
    assert.equal(injections, 0);
    currentUrl = 'chrome://extensions/';
    assert.equal((await send({ type: 'READ' })).result.unavailable, true);
    currentUrl = null;
    assert.equal((await send({ type: 'READ' })).result.unavailable, true);
    assert.equal(injections, 0);
    currentUrl = 'http://localhost:4174/job?id=42';
    assert.equal((await send({ type: 'READ' })).result.fields.company, 'Orbit');
    navigated = true;
    assert.match((await send({ type: 'READ' })).error, /page changed/);
    const capture = {
      type: 'CAPTURE',
      kind: 'LISTING_SAVED',
      fields: {
        company: 'Orbit',
        roleTitle: 'Engineer',
        jobUrl: 'https://example.test/job?id=42',
      },
    };
    assert.match((await send(capture)).error, /Connection interrupted/);
    const captureId = data.pending.capture.captureId;
    assert.match((await send(capture)).error, /Retry/);
    assert.match((await send({ type: 'PAIR', code: 'b'.repeat(32) })).error, /Resolve/);
    assert.match((await send({ type: 'DISCONNECT' })).error, /Resolve/);
    failUpload = false;
    assert.equal((await send({ type: 'RETRY' })).result.captureId, captureId);
    assert.equal(uploads.length, 2);
    assert.deepEqual(uploads[0], uploads[1]);
    assert.equal(data.pending, undefined);
    await send({ type: 'DISCONNECT' });
    assert.equal(data.credential, undefined);
    await send({ type: 'PAIR', code: 'b'.repeat(32) });
    failUpload = true;
    await send(capture);
    await send({ type: 'DISCONNECT', discardPending: true });
    assert.deepEqual(data, {});
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.chrome;
  }
});
