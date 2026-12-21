import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createApp } from '../../server/src/app.js';
import { loadEnv } from '../../server/src/config/env.js';
import { createDb } from '../../server/src/shared/db.js';
import { normalizeCompany, roleKey } from '../../server/src/shared/normalizers.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(new URL('../../server/package.json', import.meta.url));
require('dotenv').config({ path: path.join(root, 'server/.env'), quiet: true });
const argon2 = require('argon2');
if (!process.env.PLAYWRIGHT_MODULE_PATH) {
  throw new Error('Set PLAYWRIGHT_MODULE_PATH to an installed Playwright index.mjs; see README.');
}
const { chromium } = await import(
  pathToFileURL(path.resolve(process.env.PLAYWRIGHT_MODULE_PATH)).href
);
const runRoot = path.join(root, 'server/logs/phase4-browser-run');
await mkdir(runRoot, { recursive: true });
const profile = await mkdtemp(path.join(runRoot, 'profile-'));
const db = createDb({ connectionString: process.env.DATABASE_URL });
const report = { browser: 'isolated Chromium persistent profile', checks: [], completed: false };
let owner;
let context;
let backend;
let proxy;
let mode = 'PASS';
let dropped = null;
let popupUrl;
const wire = [];

/** Emit only synthetic test outcomes, never credentials, request text or browser storage. */
function passed(name) {
  report.checks.push(name);
  console.log(`PASS ${name}`);
}

/** Keep connection loss and dropped acknowledgements outside production application code. */
function createProxy() {
  return http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks);
    const capture = req.method === 'POST' && req.url === '/api/v1/extension/capture';
    const input = capture ? JSON.parse(body.toString('utf8')) : null;
    if (input) {
      wire.push({ captureId: input.captureId, company: input.fields.company });
    }
    const upstream = http.request(
      {
        hostname: 'localhost',
        port: 3001,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, host: 'localhost:3001' },
      },
      (reply) => {
        const response = [];
        reply.on('data', (chunk) => response.push(chunk));
        reply.on('end', () => {
          const bytes = Buffer.concat(response);
          if (capture && mode === 'DROP_ONCE' && reply.statusCode === 200) {
            mode = 'PASS';
            const receipt = JSON.parse(bytes.toString('utf8'));
            dropped = {
              captureId: input.captureId,
              captureEventId: receipt.captureEventId,
              applicationId: receipt.applicationId,
            };
            res.destroy();
            return;
          }
          res.writeHead(reply.statusCode, reply.headers);
          res.end(bytes);
        });
      },
    );
    upstream.on('error', () => {
      res.writeHead(503);
      res.end();
    });
    upstream.end(body);
  });
}

/** Bind only loopback; address conflicts abort without stopping existing user processes. */
async function listen(server, port) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, 'localhost', resolve);
  });
  return server;
}

/** Stop only servers owned by this harness, including idle HTTP keep-alive connections. */
async function stop(server) {
  if (server?.listening) {
    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }
}

/** Launch only the generated extension in a fresh test profile; never attach to Edge. */
async function launch() {
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1100, height: 800 },
    args: [
      `--disable-extensions-except=${path.join(root, 'extension/dist')}`,
      `--load-extension=${path.join(root, 'extension/dist')}`,
    ],
  });
  let worker = context.serviceWorkers()[0];
  if (!worker) {
    worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
  }
  popupUrl = `chrome-extension://${new URL(worker.url()).host}/popup/popup.html`;
  const cdp = await context.browser().newBrowserCDPSession();
  const info = await cdp.send('SystemInfo.getProcessInfo');
  await cdp.detach();
  return info.processInfo.find((entry) => entry.type === 'browser').id;
}

/** Attach to the real browser-action popup, which has no sender.tab unlike an extension tab. */
async function openPopup() {
  const worker =
    context.serviceWorkers()[0] ||
    (await context.waitForEvent('serviceworker', { timeout: 20000 }));
  const cdp = await context.browser().newBrowserCDPSession();
  await worker.evaluate(() => chrome.action.openPopup());
  const targets = (await cdp.send('Target.getTargets')).targetInfos;
  const target = targets.find((entry) => entry.url === popupUrl && entry.type === 'page');
  assert.ok(target, 'Browser-action popup target must exist');
  const { sessionId } = await cdp.send('Target.attachToTarget', {
    targetId: target.targetId,
    flatten: false,
  });
  let nextId = 0;
  const pending = new Map();
  cdp.on('Target.receivedMessageFromTarget', (event) => {
    if (event.sessionId !== sessionId) {
      return;
    }
    const message = JSON.parse(event.message);
    const reply = pending.get(message.id);
    if (reply) {
      pending.delete(message.id);
      clearTimeout(reply.timer);
      if (message.error) {
        reply.reject(new Error(message.error.message));
      } else {
        reply.resolve(message.result);
      }
    }
  });

  // Use Chrome's target session only for popup DOM actions; never read/write its credentials or queue.
  async function invoke(method, params = {}) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Popup ${method} timed out`));
      }, 20000);
      pending.set(id, { resolve, reject, timer });
      cdp
        .send('Target.sendMessageToTarget', {
          sessionId,
          message: JSON.stringify({ id, method, params }),
        })
        .catch((error) => {
          clearTimeout(timer);
          pending.delete(id);
          reject(error);
        });
    });
  }
  async function evaluate(expression) {
    const response = await invoke('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (response.exceptionDetails) {
      throw new Error('Popup DOM evaluation failed');
    }
    return response.result?.value;
  }
  async function until(expression, timeout = 20000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await evaluate(expression)) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('Popup DOM state timed out');
  }
  function locator(selector, text = '') {
    const lookup = `document.querySelector(${JSON.stringify(selector)})`;
    return {
      filter: ({ hasText }) => locator(selector, hasText),
      waitFor: async ({ state = 'visible' } = {}) =>
        until(
          `(() => { const el = ${lookup}; const visible = !!el && !el.closest('[hidden]') && getComputedStyle(el).display !== 'none'; return ${state === 'hidden' ? '!visible' : `visible && el.textContent.includes(${JSON.stringify(text)})`}; })()`,
        ),
      fill: async (value) => {
        await until(`!!${lookup} && !${lookup}.disabled && !${lookup}.closest('[hidden]')`);
        await evaluate(
          `(() => { const el = ${lookup}; el.focus(); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', {bubbles:true})); })()`,
        );
      },
      click: async () => {
        await until(`!!${lookup} && !${lookup}.disabled && !${lookup}.closest('[hidden]')`);
        await evaluate(`${lookup}.click()`);
      },
      check: async () => {
        await evaluate(`if (!${lookup}.checked) ${lookup}.click()`);
      },
    };
  }
  const page = {
    locator,
    getByRole: (_role, { name }) => ({
      click: async () => {
        await until(
          `Array.from(document.querySelectorAll('button')).some(el => el.textContent.trim() === ${JSON.stringify(name)} && !el.disabled && !el.closest('[hidden]'))`,
        );
        await evaluate(
          `Array.from(document.querySelectorAll('button')).find(el => el.textContent.trim() === ${JSON.stringify(name)} && !el.closest('[hidden]')).click()`,
        );
      },
    }),
    getByText: (text) => ({
      waitFor: async () => until(`document.body.innerText.includes(${JSON.stringify(text)})`),
    }),
    bringToFront: async () => {
      await invoke('Page.bringToFront');
    },
    debugState: async () =>
      evaluate(
        `({pending: !document.getElementById('pending').hidden, result: document.getElementById('result-title').textContent, error: document.getElementById('error').textContent, busy: document.getElementById('status').textContent})`,
      ),
    waitForFunction: async (fn, arg, { timeout }) =>
      until(`(${fn.toString()})(${JSON.stringify(arg)})`, timeout),
  };
  await until(
    `document.getElementById('connect').hidden === false || document.getElementById('capture').hidden === false`,
  );
  return page;
}

/** Enter explicit assisted identity and exercise its real capture button. */
async function capture(page, company, suffix, applied = false) {
  await page.locator('#company').waitFor({ state: 'visible' });
  await page.locator('#company').fill(company);
  await page.locator('#roleTitle').fill('Frontend Engineer');
  await page.locator('#jobUrl').fill(`https://example.test/isolated/${suffix}`);
  await page
    .getByRole('button', { name: applied ? 'I submitted' : 'Save opportunity', exact: true })
    .click();
}

/** Wait for real browser scheduling without shortening persisted retry timestamps. */
async function waitForQueue(page, count) {
  await page.bringToFront();
  await page.waitForFunction(
    (expected) =>
      document.getElementById('queue-summary').textContent === `Captures · ${expected} pending`,
    count,
    { timeout: 180000 },
  );
}

try {
  owner = await db.prisma.user.create({
    data: {
      email: `phase4-isolated-${Date.now()}@example.test`,
      passwordHash: await argon2.hash('SyntheticBrowser!2026'),
    },
  });
  backend = await listen(
    http.createServer(
      createApp({
        db,
        env: loadEnv({
          ...process.env,
          NODE_ENV: 'test',
          LOG_LEVEL: 'silent',
          APP_ORIGIN: 'http://localhost:5173',
          GMAIL_ENABLED: 'false',
          TELEGRAM_ENABLED: 'false',
          SCHEDULER_ENABLED: 'false',
        }),
      }),
    ),
    3001,
  );
  proxy = await listen(createProxy(), 3000);
  const originalPid = await launch();
  const workspace = await context.newPage();
  workspace.setDefaultTimeout(20000);
  console.log('RUN isolated browser launched; authenticating synthetic account');
  await workspace.goto('http://localhost:5173/login');
  await workspace.getByLabel('Email address').fill(owner.email);
  await workspace.getByLabel('Password', { exact: true }).fill('SyntheticBrowser!2026');
  await workspace.getByRole('button', { name: 'Sign in', exact: true }).click();
  await workspace.waitForURL('**/today');
  await workspace.goto('http://localhost:5173/settings/coverage');
  await workspace.getByRole('button', { name: 'Pair a browser', exact: true }).click();
  const code = await workspace
    .locator('code')
    .filter({ hasText: /^[A-Za-z0-9_-]{32}$/ })
    .textContent();
  let popup = await openPopup();
  await popup.locator('#code').fill(code);
  await popup.getByRole('button', { name: 'Connect', exact: true }).click();
  await popup.locator('#company').waitFor({ state: 'visible' });
  passed('real extension paired through Settings and popup in isolated profile');

  await stop(proxy);
  await capture(popup, 'Restart Orbit One', 'restart-one');
  await popup.locator('#pending').waitFor({ state: 'visible' });
  await popup.locator('#queued-back').click();
  await capture(popup, 'Restart Orbit Two', 'restart-two');
  await popup.locator('#pending').waitFor({ state: 'visible' });
  await waitForQueue(popup, 2);
  console.log('RUN two offline captures persisted; fully restarting isolated browser');
  const restartIds = wire
    .filter((entry) => entry.company.startsWith('Restart Orbit'))
    .map((entry) => entry.captureId);
  assert.equal(restartIds.length, 0, 'Offline browser must not reach the stopped proxy');
  await context.close();
  context = null;
  let exited = false;
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      process.kill(originalPid, 0);
    } catch (error) {
      if (error.code === 'ESRCH') {
        exited = true;
        break;
      }
      throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(exited, 'The isolated browser process must fully exit');
  proxy = await listen(createProxy(), 3000);
  const restartedPid = await launch();
  assert.notEqual(restartedPid, originalPid);
  report.restart = { originalProcessExited: true, differentBrowserProcess: true };
  popup = await openPopup();
  await waitForQueue(popup, 0);
  const recovered = await db.prisma.application.findMany({
    where: { userId: owner.id, company: { startsWith: 'Restart Orbit' } },
  });
  assert.equal(recovered.length, 2);
  assert.equal(await db.prisma.captureEvent.count({ where: { userId: owner.id } }), 2);
  passed(
    'full browser process exit/relaunch preserves two captures and recovers through real alarms without duplicate events',
  );

  mode = 'DROP_ONCE';
  await capture(popup, 'Lost Reply Orbit', 'lost-reply');
  await popup.waitForFunction(
    () =>
      !document.getElementById('pending').hidden ||
      !document.getElementById('result').hidden ||
      !document.getElementById('error').hidden,
    null,
    { timeout: 20000 },
  );
  const outcome = await popup.debugState();
  console.log('RUN dropped-response outcome:', JSON.stringify(outcome));
  assert.ok(dropped?.captureEventId);
  const lostReceipt = { ...dropped };
  if (outcome.pending) {
    await popup.locator('#retry').click();
  }

  await popup.locator('#result-title').filter({ hasText: 'Already recorded' }).waitFor();
  assert.equal(
    await db.prisma.captureEvent.count({
      where: { userId: owner.id, captureId: lostReceipt.captureId },
    }),
    1,
  );
  assert.equal(
    await db.prisma.applicationEvent.count({
      where: { userId: owner.id, captureEventId: lostReceipt.captureEventId },
    }),
    1,
  );
  const lostWire = wire.filter((entry) => entry.company === 'Lost Reply Orbit');
  assert.ok(lostWire.length >= 2);
  assert.equal(new Set(lostWire.map((entry) => entry.captureId)).size, 1);
  passed(
    'accepted-but-dropped HTTP response retries the original UUID and returns Already recorded with one event',
  );

  const candidates = [];
  for (const suffix of ['a', 'b']) {
    candidates.push(
      await db.prisma.application.create({
        data: {
          userId: owner.id,
          company: 'Ambiguous Orbit',
          companyKey: normalizeCompany('Ambiguous Orbit'),
          roleTitle: 'Frontend Engineer',
          roleKey: roleKey('Frontend Engineer'),
          stage: 'SAVED',
          jobUrl: `https://example.test/ambiguous/${suffix}`,
          jobUrlKey: `https://example.test/ambiguous/${suffix}`,
        },
      }),
    );
  }
  await popup.locator('#back').click();
  await capture(popup, 'Ambiguous Orbit', 'ambiguous-new', true);
  await popup.locator('#result-title').filter({ hasText: 'Saved for review' }).waitFor();
  assert.equal(
    await db.prisma.application.count({ where: { userId: owner.id, company: 'Ambiguous Orbit' } }),
    2,
  );
  const reviewPageEvent = context.waitForEvent('page');
  await popup.locator('#open-result').click();
  const reviewPage = await reviewPageEvent;
  reviewPage.setDefaultTimeout(20000);
  await reviewPage.waitForURL('**/review');
  await reviewPage
    .getByRole('heading', { name: 'Ambiguous Orbit / Frontend Engineer', exact: true })
    .waitFor();
  await reviewPage.getByRole('radio', { name: 'Create separate application', exact: true }).check();
  await reviewPage
    .getByRole('button', { name: 'Create separate application', exact: true })
    .click();
  await reviewPage.getByRole('heading', { name: 'No pending reviews', exact: true }).waitFor();
  assert.equal(
    await db.prisma.application.count({ where: { userId: owner.id, company: 'Ambiguous Orbit' } }),
    3,
  );
  for (const candidate of candidates) {
    const current = await db.prisma.application.findUnique({ where: { id: candidate.id } });
    assert.equal(current.stage, 'SAVED');
    assert.equal(current.version, candidate.version);
  }
  passed(
    'ambiguous popup routes to real Review; explicit separate application leaves both candidates untouched',
  );

  const settings = await context.newPage();
  await settings.goto('http://localhost:5173/settings/coverage');
  await settings.getByRole('button', { name: 'Revoke', exact: true }).click();
  await settings.getByText('Revoked', { exact: false }).first().waitFor();
  popup = await openPopup();
  const beforeRevoked = await db.prisma.captureEvent.count({ where: { userId: owner.id } });
  await capture(popup, 'Revoked Orbit', 'revoked');
  await popup.locator('#pending-label').filter({ hasText: 'Reconnect' }).waitFor();
  await popup.locator('#queue-summary').click();
  await popup.getByText('Reconnect required', { exact: false }).waitFor();
  assert.equal(await db.prisma.captureEvent.count({ where: { userId: owner.id } }), beforeRevoked);
  await popup.locator('#connection-controls > summary').click();
  await popup.locator('#disconnect').click();
  await popup.locator('#error').filter({ hasText: 'Resolve or explicitly discard' }).waitFor();
  await popup.locator('#discard-pending').check();
  await popup.locator('#disconnect').click();
  await popup.locator('#connect').waitFor({ state: 'visible' });
  passed(
    'revoked credential blocks ingestion, retains pending work and requires explicit discard before disconnect',
  );
  report.completed = true;
} catch (error) {
  report.failure = { name: error.name, message: error.message.split('\n').slice(0, 3).join(' ') };
  throw error;
} finally {
  if (context) {
    await context.close().catch(() => {});
  }
  await stop(proxy);
  await stop(backend);
  if (owner) {
    assert.match(owner.email, /^phase4-isolated-\d+@example\.test$/);
    await db.prisma.user.deleteMany({ where: { id: owner.id, email: owner.email } });
    report.syntheticAccountRemoved = true;
  }
  await db.close();
  // Only the fresh profile created above is eligible for recursive cleanup.
  assert.ok(path.resolve(profile).startsWith(`${path.resolve(runRoot)}${path.sep}profile-`));
  await rm(profile, { recursive: true, force: true });
  report.isolatedProfileRemoved = true;
  await writeFile(path.join(runRoot, 'report.json'), JSON.stringify(report, null, 2));
}
