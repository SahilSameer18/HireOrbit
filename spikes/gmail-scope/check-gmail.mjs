import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { exec } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PRIVATE_DIR = path.join(__dirname, 'private');
const CLIENT_SECRET_PATH = path.join(PRIVATE_DIR, 'client_secret.json');
const TOKEN_PATH = path.join(PRIVATE_DIR, 'token.json');

const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const LOOKBACK_DAYS = Number(process.env.LOOKBACK_DAYS || 180);
const MAX_MESSAGES = Number(process.env.MAX_MESSAGES || 250);
const FETCH_CONCURRENCY = 3;
const BATCH_DELAY_MS = 250;

const PORTAL_SENDER_RULES = [
  { name: 'LinkedIn', regex: /(@|\.)linkedin\.com\b|\blinkedin\b/i },
  { name: 'Naukri', regex: /(@|\.)naukri\.com\b|\bnaukri\b/i },
  { name: 'Internshala', regex: /(@|\.)internshala\.com\b|\binternshala\b/i },
  { name: 'Wellfound', regex: /(@|\.)(wellfound\.com|angel\.co)\b|\b(wellfound|angellist)\b/i },
  { name: 'Instahyre', regex: /(@|\.)instahyre\.com\b|\binstahyre\b/i },
  { name: 'Cutshort', regex: /(@|\.)cutshort\.io\b|\bcutshort\b/i },
  { name: 'Unstop/Hirist/Foundit', regex: /(@|\.)(unstop\.com|hirist\.(com|tech)|foundit\.in)\b/i },
  {
    name: 'ATS/CareerSite',
    regex: /(@|\.)(greenhouse\.io|lever\.co|myworkdayjobs\.com|ashbyhq\.com|smartrecruiters\.com|icims\.com|bamboohr\.com|jobvite\.com|rippling\.com|joinsuperset\.com|darwinbox\.in|zohorecruit\.)/i,
  },
];

// Require ':' for clock times so version numbers like "1.23" do not match.
// Exclude weekday range phrases like "Monday to Friday" via stripQuotedAndSignature / regex.
const ACTIONABLE_DATE_REGEX =
  /\b(\d{1,2}:\d{2}\s*(?:am|pm)?|\d{1,2}\s*(?:am|pm)|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2}(?:,?\s+\d{4})?|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*(?:,?\s+\d{4})?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})|\d{4}-\d{2}-\d{2}|within\s+\d+\s*(?:hours?|hrs?|days?)|tomorrow|(?:on|this|next)\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/i;

const QUOTA_ERROR_REASONS = new Set([
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'quotaExceeded',
  'dailyLimitExceeded',
]);

let sharedCooldownUntil = 0;

function base64Url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeBase64Url(str = '') {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(padded, 'base64').toString('utf8');
}

function openBrowser(url) {
  const cmd =
    process.platform === 'win32'
      ? `start "" "${url}"`
      : process.platform === 'darwin'
        ? `open "${url}"`
        : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

async function readJson(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

async function loadClientConfig() {
  const data = await readJson(CLIENT_SECRET_PATH);
  const cfg = data.installed || data.web;
  if (!cfg?.client_id || !cfg?.client_secret) {
    throw new Error(`Invalid OAuth client file at ${CLIENT_SECRET_PATH}`);
  }
  return cfg;
}

async function exchangeToken(clientCfg, params) {
  const body = new URLSearchParams({
    client_id: clientCfg.client_id,
    client_secret: clientCfg.client_secret,
    ...params,
  });
  const res = await fetch(clientCfg.token_uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(`Token exchange failed (${res.status}): ${json.error || 'unknown'}`);
  }
  return json;
}

async function getAccessToken(clientCfg) {
  try {
    const saved = await readJson(TOKEN_PATH);
    if (saved.access_token && saved.expires_at && Date.now() < saved.expires_at - 60_000) {
      return saved.access_token;
    }
    if (saved.refresh_token) {
      const refreshed = await exchangeToken(clientCfg, {
        grant_type: 'refresh_token',
        refresh_token: saved.refresh_token,
      });
      const updated = {
        ...saved,
        ...refreshed,
        expires_at: Date.now() + (refreshed.expires_in || 3600) * 1000,
      };
      await fs.writeFile(TOKEN_PATH, JSON.stringify(updated, null, 2));
      return updated.access_token;
    }
  } catch {
    // No valid cached token yet; proceed to interactive OAuth loopback.
  }

  const codeVerifier = base64Url(crypto.randomBytes(32));
  const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
  const state = base64Url(crypto.randomBytes(16));

  let authCode;
  let redirectUri;

  await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url, 'http://127.0.0.1');
      if (reqUrl.pathname !== '/callback') {
        res.writeHead(404).end('Not found');
        return;
      }
      if (reqUrl.searchParams.get('state') !== state) {
        res.writeHead(400).end('State mismatch');
        server.close();
        reject(new Error('OAuth state mismatch'));
        return;
      }
      const err = reqUrl.searchParams.get('error');
      if (err) {
        res.writeHead(400).end(`OAuth error: ${err}`);
        server.close();
        reject(new Error(`OAuth rejected: ${err}`));
        return;
      }
      authCode = reqUrl.searchParams.get('code');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<h2>HireOrbit Phase 0 Gmail check authorized.</h2><p>You can close this tab and return to the terminal.</p>');
      server.close();
      resolve();
    });

    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      redirectUri = `http://127.0.0.1:${port}/callback`;

      const params = new URLSearchParams({
        client_id: clientCfg.client_id,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: SCOPE,
        access_type: 'offline',
        prompt: 'consent',
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      });

      const authUrl = `${clientCfg.auth_uri}?${params.toString()}`;
      console.log('\nOpening Google sign-in in your browser...');
      console.log('If it does not open automatically, open this URL:\n', authUrl, '\n');
      openBrowser(authUrl);
    });

    server.on('error', reject);
  });

  const tokens = await exchangeToken(clientCfg, {
    grant_type: 'authorization_code',
    code: authCode,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier,
  });

  const saved = {
    ...tokens,
    expires_at: Date.now() + (tokens.expires_in || 3600) * 1000,
  };
  await fs.writeFile(TOKEN_PATH, JSON.stringify(saved, null, 2));
  return saved.access_token;
}

export function parseGoogleErrorReason(rawText) {
  try {
    const parsed = JSON.parse(rawText);
    const reason = parsed?.error?.errors?.[0]?.reason || parsed?.error?.status || 'unknown';
    return { reason, message: parsed?.error?.message || rawText.slice(0, 180) };
  } catch {
    return { reason: 'unknown', message: rawText.slice(0, 180) };
  }
}

export function computeBackoffMs(attempt, isQuota, randomFn = Math.random) {
  const base = isQuota ? 4000 : 1000;
  const exponential = Math.min(64_000, base * (2 ** attempt));
  const jitter = Math.floor(randomFn() * 1000);
  return exponential + jitter;
}

async function gmailGet(token, endpoint, attempt = 0) {
  const now = Date.now();
  if (sharedCooldownUntil > now) {
    await new Promise((r) => setTimeout(r, sharedCooldownUntil - now));
  }

  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${endpoint}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.ok) {
    return res.json();
  }

  const errText = await res.text();
  const { reason } = parseGoogleErrorReason(errText);
  const isQuota403 = res.status === 403 && QUOTA_ERROR_REASONS.has(reason);
  const retryable = res.status === 429 || res.status >= 500 || isQuota403;

  if (retryable && attempt < 4) {
    const waitMs = computeBackoffMs(attempt, isQuota403 || res.status === 429);
    sharedCooldownUntil = Math.max(sharedCooldownUntil, Date.now() + waitMs);
    console.log(`  Gmail ${res.status} (${reason}); shared cooldown ${Math.round(waitMs / 1000)}s...`);
    await new Promise((r) => setTimeout(r, waitMs));
    return gmailGet(token, endpoint, attempt + 1);
  }

  throw new Error(`Gmail API ${res.status} (${reason})`);
}

async function listAllMatchingMessages(token, query, maxTotal) {
  const collected = [];
  let pageToken = '';

  while (collected.length < maxTotal) {
    const batchLimit = Math.min(100, maxTotal - collected.length);
    const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const page = await gmailGet(
      token,
      `messages?maxResults=${batchLimit}&q=${encodeURIComponent(query)}${pageParam}`,
    );
    if (Array.isArray(page.messages)) {
      collected.push(...page.messages);
    }
    if (!page.nextPageToken) break;
    pageToken = page.nextPageToken;
  }

  return collected;
}

export function getHeader(headers = [], name) {
  return headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || '';
}

function isAttachmentPart(part) {
  if (part?.filename && part.filename.length > 0) return true;
  const disposition = getHeader(part?.headers || [], 'Content-Disposition');
  return /^attachment\b/i.test(disposition);
}

function decodeHtmlToText(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<\/(p|div|br|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/**
 * Extract only the primary message body (never concatenating text/plain + text/html
 * or attachment parts), preferring text/plain over text/html.
 */
export function extractPrimaryBody(payload) {
  if (!payload || isAttachmentPart(payload)) return '';

  const mime = (payload.mimeType || '').toLowerCase();
  if (mime === 'text/plain' && payload.body?.data) {
    return decodeBase64Url(payload.body.data).trim();
  }
  if (mime === 'text/html' && payload.body?.data) {
    return decodeHtmlToText(decodeBase64Url(payload.body.data));
  }

  if (Array.isArray(payload.parts)) {
    const validParts = payload.parts.filter((part) => !isAttachmentPart(part));

    // For multipart/alternative (or nested containers), prefer plain text first.
    for (const part of validParts) {
      if ((part.mimeType || '').toLowerCase() === 'text/plain' && part.body?.data) {
        const text = decodeBase64Url(part.body.data).trim();
        if (text) return text;
      }
    }
    for (const part of validParts) {
      if ((part.mimeType || '').toLowerCase().startsWith('multipart/')) {
        const nested = extractPrimaryBody(part);
        if (nested) return nested;
      }
    }
    for (const part of validParts) {
      if ((part.mimeType || '').toLowerCase() === 'text/html' && part.body?.data) {
        const text = decodeHtmlToText(decodeBase64Url(part.body.data));
        if (text) return text;
      }
    }
  }

  return '';
}

/**
 * Strip quoted reply threads and trailing signatures before classification/date checks.
 */
export function stripQuotedAndSignature(text = '') {
  if (!text) return '';
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const kept = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^On .+wrote:\s*$/i.test(trimmed)) break;
    if (/^-{2,}\s*Original Message\s*-{2,}$/i.test(trimmed)) break;
    if (/^From:\s.+@/i.test(trimmed) && kept.length > 0) break;
    if (/^--\s*$/.test(trimmed)) break;
    if (/^My signature:/i.test(trimmed)) break;
    if (trimmed.startsWith('>')) continue;
    kept.push(line);
  }

  return kept.join('\n').trim();
}

export function detectPortalFromHeaders(from = '', subject = '') {
  for (const rule of PORTAL_SENDER_RULES) {
    if (rule.regex.test(from)) return rule.name;
  }
  for (const rule of PORTAL_SENDER_RULES) {
    if (rule.regex.test(subject)) return rule.name;
  }
  return 'Direct/Unknown';
}

export function hasActionableDate(text = '') {
  if (!text) return false;
  const cleaned = text.replace(/\b(monday|mon)\s*(?:to|-|–)\s*(friday|fri)\b/gi, ' ');
  return ACTIONABLE_DATE_REGEX.test(cleaned);
}

export function classifyEvent({ from = '', subject = '', body = '', headers = [], isSent = false }) {
  const cleanBody = stripQuotedAndSignature(body);
  const text = `${subject}\n${cleanBody.slice(0, 2500)}`;

  const listUnsubscribe = getHeader(headers, 'List-Unsubscribe');
  const autoSubmitted = getHeader(headers, 'Auto-Submitted');

  if (isSent) {
    return /\b(application|applying|resume|cv|opportunity|role|referral|follow[\s-]?up|hiring|developer|engineer|intern)\b/i.test(text)
      ? 'OUTREACH_SENT'
      : 'NON_JOB_OR_OTHER';
  }

  if (
    /^auto-replied$/i.test(autoSubmitted) ||
    /\b(out of office|ooo\b|auto[\s-]?reply|automatic reply|away from my desk)\b/i.test(text)
  ) {
    return 'OUT_OF_OFFICE';
  }

  if (
    /\b(job alert|jobs for you|recommended jobs|top job picks|new jobs matching|daily job|weekly jobs|newsletter|interview preparation|interview tips|prepare for your interview|coding tips|webinar|unsubscribe)\b/i.test(
      subject,
    ) ||
    (listUnsubscribe && /\b(newsletter|digest|unsubscribe|prep|tips|blog|course|webinar)\b/i.test(text))
  ) {
    return 'NEWSLETTER_OR_DIGEST';
  }

  const hasNegatedInterview = /\b(not|no|unable to|won't|will not)\b.{0,25}\b(interview|proceed|move forward)\b/i.test(text);
  const offersAnInterview = /\boffer (?:you )?(?:an? )?interview\b/i.test(text);

  if (
    !offersAnInterview &&
    /\b(offer letter|job offer|formal offer|extend (?:you )?an offer|pleased to offer (?:you )?(?:the )?(?:role|position|employment))\b/i.test(
      text,
    )
  ) {
    return 'OFFER_RECEIVED';
  }

  if (
    /\b(unfortunately|not moving forward|regret to inform|other candidates|not shortlisted|position has been filled|decided not to proceed|won't be moving forward)\b/i.test(
      text,
    ) ||
    hasNegatedInterview
  ) {
    return 'REJECTED';
  }

  const isExplicitConfirmation =
    /\b(your application (?:to|for|at|was sent|has been received|submitted)|thank you for applying|thanks for applying|thank you for your interest|application received|applied successfully|we received your application|successfully applied)\b/i.test(
      text,
    );

  const hasInterviewSchedulingSignal =
    /\b(interview (?:invitation|invite|scheduled|round|slot|with)|offer (?:you )?(?:an? )?interview|schedule (?:a|an|your) (?:call|interview|screen)|phone screen|technical round|google meet|zoom link|calendly|book a slot)\b/i.test(
      text,
    );

  if (isExplicitConfirmation && !hasInterviewSchedulingSignal) {
    return 'APPLICATION_CONFIRMED';
  }

  if (hasInterviewSchedulingSignal && !hasNegatedInterview) {
    return 'INTERVIEW_INVITED';
  }

  if (
    /\b(assessment|coding test|online test|hackerrank|codility|codesignal|take[\s-]?home|test link|coding challenge)\b/i.test(
      text,
    )
  ) {
    return 'ASSESSMENT_REQUESTED';
  }

  if (isExplicitConfirmation) {
    return 'APPLICATION_CONFIRMED';
  }

  if (
    /\b(shortlisted|resume|availability|notice period|ctc|expected salary|share your|following up|next steps|recruiter|unlocked your profile|viewed your profile)\b/i.test(
      text,
    ) ||
    /\b(hr|talent|recruit)/i.test(from)
  ) {
    return 'RECRUITER_OR_PORTAL_UPDATE';
  }

  return 'NON_JOB_OR_OTHER';
}

async function run() {
  const clientCfg = await loadClientConfig();
  const token = await getAccessToken(clientCfg);

  const skipQueryFilter = process.env.NO_Q === '1';
  const query =
    `newer_than:${LOOKBACK_DAYS}d -"job alert" -"jobs for you" -"recommended jobs" -"top job picks" -"new jobs matching" (application OR applied OR applying OR interview OR assessment OR recruiter OR hiring OR shortlist OR offer OR resume OR "thank you for applying" OR "thank you for your interest" OR "next steps" OR Naukri OR LinkedIn OR Internshala OR Wellfound OR Instahyre OR Cutshort OR Unstop OR Hirist OR Foundit OR Greenhouse OR Lever OR Workday OR Ashby)`;

  const messageRefs = skipQueryFilter
    ? await listAllMatchingMessages(token, `newer_than:${LOOKBACK_DAYS}d`, MAX_MESSAGES)
    : await listAllMatchingMessages(token, query, MAX_MESSAGES);

  console.log(
    `Scanning ${messageRefs.length} messages (window=${LOOKBACK_DAYS}d, qFilter=${!skipQueryFilter}, in-memory only)...`,
  );

  const portalCounts = new Map();
  const portalConfirmedCounts = new Map();
  const eventCountsHeadersOnly = new Map();
  const eventCountsWithBody = new Map();

  let actionEventsTotal = 0;
  let dateInHeaders = 0;
  let dateOnlyInBody = 0;
  let dateInNeither = 0;
  let caughtOnlyWithBody = 0;

  for (let i = 0; i < messageRefs.length; i += FETCH_CONCURRENCY) {
    const batch = messageRefs.slice(i, i + FETCH_CONCURRENCY);
    const messages = await Promise.all(
      batch.map((ref) => gmailGet(token, `messages/${ref.id}?format=full`)),
    );

    for (const msg of messages) {
      const headers = msg.payload?.headers || [];
      const from = getHeader(headers, 'From');
      const subject = getHeader(headers, 'Subject');
      const isSent = (msg.labelIds || []).includes('SENT');
      const body = extractPrimaryBody(msg.payload);
      const cleanBody = stripQuotedAndSignature(body);

      const headerEvent = classifyEvent({ from, subject, headers, body: '', isSent });
      const fullEvent = classifyEvent({ from, subject, headers, body, isSent });
      const portal = detectPortalFromHeaders(from, subject);

      eventCountsHeadersOnly.set(headerEvent, (eventCountsHeadersOnly.get(headerEvent) || 0) + 1);
      eventCountsWithBody.set(fullEvent, (eventCountsWithBody.get(fullEvent) || 0) + 1);

      const isJobSignal = !['NON_JOB_OR_OTHER', 'NEWSLETTER_OR_DIGEST'].includes(fullEvent);
      if (isJobSignal) {
        portalCounts.set(portal, (portalCounts.get(portal) || 0) + 1);
        if (fullEvent === 'APPLICATION_CONFIRMED') {
          portalConfirmedCounts.set(portal, (portalConfirmedCounts.get(portal) || 0) + 1);
        }
        if (['NON_JOB_OR_OTHER', 'NEWSLETTER_OR_DIGEST'].includes(headerEvent)) {
          caughtOnlyWithBody += 1;
        }
      }

      if (['INTERVIEW_INVITED', 'ASSESSMENT_REQUESTED', 'OFFER_RECEIVED'].includes(fullEvent)) {
        actionEventsTotal += 1;
        const inHeader = hasActionableDate(subject);
        const inBody = hasActionableDate(cleanBody);
        if (inHeader) dateInHeaders += 1;
        else if (inBody) dateOnlyInBody += 1;
        else dateInNeither += 1;
      }
    }

    if (i > 0 && i % 30 === 0) {
      console.log(`  Processed ${i}/${messageRefs.length}...`);
    }
    if (i + FETCH_CONCURRENCY < messageRefs.length) {
      await new Promise((r) => setTimeout(r, BATCH_DELAY_MS));
    }
  }

  console.log(`\n=== EXPLORATORY GMAIL HEADERS-VS-BODY SCAN (${LOOKBACK_DAYS}d, max ${MAX_MESSAGES}) ===`);
  console.log(`Note: exploratory regex counts (unvalidated); qFilter=${!skipQueryFilter} pre-filters messages & excludes job alerts.`);
  console.log(`Messages inspected: ${messageRefs.length}`);
  console.log(`Candidate job signals detected only with body: ${caughtOnlyWithBody}`);

  console.log('\n--- Sender/Header Portals (Candidate signals | Confirmed regex matches) ---');
  for (const [portal, total] of [...portalCounts.entries()].sort((a, b) => b[1] - a[1])) {
    const conf = portalConfirmedCounts.get(portal) || 0;
    console.log(`${portal.padEnd(22)} signals=${String(total).padStart(3)}  confirmations=${String(conf).padStart(3)}`);
  }

  console.log('\n--- Exploratory Event Breakdown (Headers-only vs Headers+Body) ---');
  const allKinds = new Set([...eventCountsHeadersOnly.keys(), ...eventCountsWithBody.keys()]);
  for (const kind of [...allKinds].sort()) {
    const hCount = eventCountsHeadersOnly.get(kind) || 0;
    const fCount = eventCountsWithBody.get(kind) || 0;
    console.log(`${kind.padEnd(28)} headersOnly=${String(hCount).padStart(3)}  withBody=${String(fCount).padStart(3)}`);
  }

  console.log('\n--- Exploratory Date-Token Check (Interview / Assessment / Offer) ---');
  console.log(`Actionable candidates:        ${actionEventsTotal}`);
  console.log(`Date/time token in Subject:   ${dateInHeaders}`);
  console.log(`Date/time token ONLY in Body: ${dateOnlyInBody}`);
  console.log(`No date token matched:        ${dateInNeither}`);
  console.log('\nProvisional note: validate against manually labelled examples before locking final rules.\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch((err) => {
    console.error('Phase 0 Gmail check failed:', err.message);
    process.exit(1);
  });
}
