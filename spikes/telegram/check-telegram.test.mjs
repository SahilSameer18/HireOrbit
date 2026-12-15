import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { createSession, createTelegramClient, createWebhookHandler, exercise, exerciseWebhook } from './check-telegram.mjs';

const token = '123456:synthetic_test_token';

test('client suppresses token-bearing transport/provider errors and does not retry sends', async () => {
  let calls = 0;
  const call = createTelegramClient(token, async () => {
    calls += 1;
    throw new Error(`https://api.telegram.org/bot${token}/sendMessage`);
  });

  await assert.rejects(call('sendMessage'), (error) => {
    assert.equal(error.message.includes(token), false);
    return /not retried/.test(error.message);
  });
  assert.equal(calls, 1);
  await assert.rejects(createTelegramClient(token, async () => ({
    ok: true, status: 200, json: async () => ({ ok: false, description: token }),
  }))('getMe'), /rejected/);
});

test('client uses bounded nonredirecting requests and preserves rate-limit delay safely', async () => {
  const call = createTelegramClient(token, async (_url, options) => {
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal);
    assert.equal(options.method, 'POST');
    return { ok: false, status: 429, json: async () => ({ ok: false, parameters: { retry_after: 9 } }) };
  });
  await assert.rejects(call('getMe'), /Retry after 9s/);
});

function start(session, id = 1, chatId = 42) {
  return { update_id: id, message: { text: `/start ${session.code}`, from: { id: chatId, is_bot: false }, chat: { id: chatId, type: 'private' } } };
}

function callback(session, id = 2, userId = 42) {
  return { update_id: id, callback_query: { id: 'synthetic', data: session.action, from: { id: userId, is_bot: false }, message: { message_id: 7, chat: { id: 42, type: 'private' } } } };
}

test('session verifies private-chat consent, actor, target message and one-time callback', () => {
  const session = createSession();
  const group = start(session);
  group.message.chat.type = 'group';
  assert.equal(session.accept(group).kind, 'ignored');
  assert.equal(session.accept(start(session, 2)).kind, 'paired');
  session.setMessageId(7);
  assert.equal(session.accept(callback(session, 3, 99)).kind, 'ignored');
  const wrongMessage = callback(session, 4);
  wrongMessage.callback_query.message.message_id = 8;
  assert.equal(session.accept(wrongMessage).kind, 'ignored');
  assert.equal(session.accept(callback(session, 5)).kind, 'confirmed');
  assert.equal(session.accept(callback(session, 5)).kind, 'duplicate');
  assert.equal(session.accept(callback(session, 6)).kind, 'ignored');
});

test('expired sessions and invalid message identifiers cannot confirm', () => {
  let now = 0;
  const session = createSession({ now: () => now, ttlMs: 10 });
  assert.throws(() => session.setMessageId(undefined), /message ID/);
  now = 10;
  assert.equal(session.accept(start(session)).kind, 'ignored');
});

test('exercise never polls or changes an existing webhook', async () => {
  const calls = [];
  await assert.rejects(exercise(async (method) => {
    calls.push(method);
    return method === 'getMe' ? { username: 'synthetic_bot', is_bot: true } : { url: 'https://example.com/hook' };
  }), /Polling refused/);
  assert.deepEqual(calls, ['getMe', 'getWebhookInfo']);
});

test('exercise sends one synthetic notification after consent and acknowledges its button', async () => {
  let code;
  let action;
  let polls = 0;
  let sends = 0;
  let acknowledgments = 0;
  const result = await exercise(async (method, body) => {
    if (method === 'getMe') {
      return { username: 'synthetic_bot', is_bot: true };
    }
    if (method === 'getWebhookInfo') {
      return { url: '' };
    }
    if (method === 'getUpdates') {
      polls += 1;
      if (polls === 1) {
        const update = start({ code });
        return [update, update];
      }
      return [callback({ action })];
    }
    if (method === 'sendMessage') {
      sends += 1;
      assert.equal(body.chat_id, 42);
      action = body.reply_markup.inline_keyboard[0][0].callback_data;
      return { message_id: 7 };
    }
    assert.equal(method, 'answerCallbackQuery');
    acknowledgments += 1;
    return true;
  }, {
    log: (line) => {
      if (line.includes('?start=')) {
        code = new URL(line.split(' ').at(-1)).searchParams.get('start');
      }
    },
  });

  assert.equal(result.confirmed, true);
  assert.equal(sends, 1);
  assert.equal(acknowledgments, 1);
});

test('webhook probe rejects missing/wrong secrets, malformed/oversized JSON and accepts valid updates', async (t) => {
  const secret = 'a'.repeat(64);
  let accepted = 0;
  const server = createServer(createWebhookHandler(secret, { onAccepted: () => { accepted += 1; } }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const url = `http://127.0.0.1:${server.address().port}/telegram-spike`;
  const send = (body, supplied) => fetch(url, {
    method: 'POST', body,
    headers: supplied === undefined ? {} : { 'x-telegram-bot-api-secret-token': supplied },
  });

  assert.equal((await send('{}')).status, 403);
  assert.equal((await send('{}', 'b'.repeat(64))).status, 403);
  assert.equal((await send('{', secret)).status, 400);
  assert.equal((await send('{}', secret)).status, 400);
  assert.equal((await send('x'.repeat(32_769), secret)).status, 413);
  assert.equal((await send('{"update_id":1}', secret)).status, 200);
  assert.equal(accepted, 1);
});

test('webhook experiment registers secret and cleans up only its own endpoint without dropping updates', async () => {
  const url = 'https://synthetic.example/telegram-spike';
  const secret = 'a'.repeat(64);
  const calls = [];
  let registered = '';
  let probes = 0;
  const result = await exerciseWebhook(async (method, body) => {
    calls.push(method);
    if (method === 'getWebhookInfo') {
      return { url: registered };
    }
    if (method === 'getMe') {
      return { username: 'synthetic_bot', is_bot: true };
    }
    if (method === 'setWebhook') {
      assert.equal(body.secret_token, secret);
      assert.deepEqual(body.allowed_updates, ['message', 'callback_query']);
      registered = body.url;
      return true;
    }
    assert.equal(method, 'deleteWebhook');
    assert.equal(body.drop_pending_updates, false);
    registered = '';
    return true;
  }, {
    url, secret, log: () => {}, durationMs: 0,
    fetchImpl: async (_url, options) => {
      probes += 1;
      assert.equal(options.redirect, 'error');
      return { status: probes < 3 ? 403 : 200, arrayBuffer: async () => new ArrayBuffer(0) };
    },
  });

  assert.equal(result.confirmed, false);
  assert.equal(probes, 3);
  assert.equal(registered, '');
  assert.ok(calls.includes('deleteWebhook'));
});

test('webhook experiment refuses existing registrations before starting a server or probing', async () => {
  await assert.rejects(exerciseWebhook(async (method) => {
    assert.equal(method, 'getWebhookInfo');
    return { url: 'https://existing.example/hook' };
  }, { url: 'https://synthetic.example/telegram-spike', secret: 'a'.repeat(64) }), /already exists/);
});
