import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError, csrfToken, queryString, request } from '../src/api/http.js';

/** Install browser-only globals for each test and restore their previous descriptors afterwards. */
function browserGlobal(t, name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  t.after(() => {
    if (previous) {
      Object.defineProperty(globalThis, name, previous);
    } else {
      delete globalThis[name];
    }
  });
}

test('CSRF parsing and filters preserve values without sending empty query fields', () => {
  assert.equal(csrfToken('other=one; hireorbit_csrf=abc%3D; later=two'), 'abc=');
  assert.equal(csrfToken('hireorbit_session=private'), '');
  assert.equal(
    queryString({ search: 'A & B', stage: '', cursor: null, archived: false }),
    'search=A+%26+B&archived=false',
  );
});

test('writes include same-origin cookies and CSRF without retrying a failed mutation', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/v1/applications');
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.headers['x-csrf-token'], 'test-csrf');
    assert.deepEqual(JSON.parse(options.body), { captureId: 'same-intent' });
    return new Response(JSON.stringify({ error: { code: 'CONFLICT', message: 'Changed' } }), {
      status: 409,
    });
  });
  browserGlobal(t, 'document', { cookie: 'hireorbit_csrf=test-csrf' });
  await assert.rejects(
    request('/applications', { method: 'POST', body: { captureId: 'same-intent' } }),
    (error) => error instanceof ApiError && error.status === 409,
  );
  assert.equal(fetch.mock.callCount(), 1);
});

test('auth errors distinguish an expired session from a wrong reauthentication password', async (t) => {
  const events = [];
  browserGlobal(t, 'document', { cookie: '' });
  browserGlobal(t, 'window', { dispatchEvent: (event) => events.push(event.type) });
  let code = 'INVALID_CREDENTIALS';
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(JSON.stringify({ error: { code, message: 'Unauthorized' } }), { status: 401 }),
  );
  await assert.rejects(
    request('/account', { method: 'DELETE', body: { password: 'wrong-test-input' } }),
  );
  assert.deepEqual(events, []);
  code = 'UNAUTHORIZED';
  await assert.rejects(request('/today'));
  assert.deepEqual(events, ['hireorbit:session-expired']);
  await assert.rejects(request('/auth/login', { method: 'POST', body: {}, publicRequest: true }));
  assert.equal(events.length, 1);
});

test('validation details survive HTTP400/422 and HTTP202 remains a review acknowledgement', async (t) => {
  let status = 400;
  const details = [{ path: 'fields.roleTitle', message: 'Required' }];
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(
        JSON.stringify(
          status === 202
            ? { state: 'NEEDS_REVIEW' }
            : { error: { message: 'Invalid input', details } },
        ),
        { status },
      ),
  );
  for (status of [400, 422]) {
    await assert.rejects(
      request('/review'),
      (error) => error.status === status && error.details[0].path === details[0].path,
    );
  }
  status = 202;
  assert.equal((await request('/capture')).state, 'NEEDS_REVIEW');
});

test('network failures are actionable and aborted reads are preserved', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('Network unavailable');
  });
  await assert.rejects(
    request('/today'),
    (error) => error.status === 0 && error.message.includes('connection'),
  );
  fetch.mock.mockImplementation(async () => {
    throw new DOMException('Cancelled', 'AbortError');
  });
  await assert.rejects(request('/today'), (error) => error.name === 'AbortError');
});
