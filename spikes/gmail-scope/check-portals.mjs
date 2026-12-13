import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PRIVATE_DIR = path.join(__dirname, 'private');
const CLIENT_SECRET_PATH = path.join(PRIVATE_DIR, 'client_secret.json');
const TOKEN_PATH = path.join(PRIVATE_DIR, 'token.json');

const LOOKBACK_DAYS = Number(process.env.LOOKBACK_DAYS || 365);

const PORTALS = [
  { name: 'LinkedIn', from: 'from:(linkedin.com OR @e.linkedin.com)' },
  { name: 'Naukri', from: 'from:naukri.com' },
  { name: 'Internshala', from: 'from:internshala.com' },
  { name: 'Wellfound', from: 'from:(wellfound.com OR angel.co)' },
  { name: 'Instahyre', from: 'from:instahyre.com' },
  { name: 'Cutshort', from: 'from:cutshort.io' },
  { name: 'Unstop', from: 'from:(unstop.com OR dare2compete.com)' },
  { name: 'Hirist', from: 'from:(hirist.com OR hirist.tech)' },
  { name: 'Foundit', from: 'from:foundit.in' },
  { name: 'Superset', from: 'from:joinsuperset.com' },
  { name: 'Greenhouse', from: 'from:greenhouse.io' },
  { name: 'Lever', from: 'from:lever.co' },
  { name: 'Workday', from: 'from:myworkdayjobs.com' },
  { name: 'Ashby', from: 'from:ashbyhq.com' },
  { name: 'SmartRecruiters', from: 'from:smartrecruiters.com' },
  { name: 'Workable', from: 'from:workablemail.com' },
  { name: 'Zoho Recruit', from: 'from:zohorecruit.com' },
  { name: 'Darwinbox', from: 'from:darwinbox.in' },
];

async function readJson(filePath) {
  return JSON.parse(await fs.readFile(filePath, 'utf8'));
}

async function getAccessToken() {
  const clientData = await readJson(CLIENT_SECRET_PATH);
  const cfg = clientData.installed || clientData.web;
  const saved = await readJson(TOKEN_PATH);

  if (saved.access_token && saved.expires_at && Date.now() < saved.expires_at - 60_000) {
    return saved.access_token;
  }
  if (!saved.refresh_token) {
    throw new Error('No cached refresh_token found. Run node spikes/gmail-scope/check-gmail.mjs first.');
  }

  const body = new URLSearchParams({
    client_id: cfg.client_id,
    client_secret: cfg.client_secret,
    grant_type: 'refresh_token',
    refresh_token: saved.refresh_token,
  });

  const res = await fetch(cfg.token_uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const refreshed = await res.json();
  if (!res.ok) {
    throw new Error(`Token refresh failed (${res.status}): ${refreshed.error || 'unknown'}`);
  }

  const updated = {
    ...saved,
    ...refreshed,
    expires_at: Date.now() + (refreshed.expires_in || 3600) * 1000,
  };
  await fs.writeFile(TOKEN_PATH, JSON.stringify(updated, null, 2));
  return updated.access_token;
}

async function countMessages(token, query, maxCap = 500) {
  let count = 0;
  let pageToken = '';

  while (count < maxCap) {
    const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const res = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=100&q=${encodeURIComponent(query)}${pageParam}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!res.ok) {
      throw new Error(`Gmail API ${res.status}`);
    }
    const page = await res.json();
    const batchLen = Array.isArray(page.messages) ? page.messages.length : 0;
    count += batchLen;
    if (!page.nextPageToken) return { count, capped: false };
    pageToken = page.nextPageToken;
  }

  return { count, capped: true };
}

async function run() {
  const token = await getAccessToken();
  console.log(`\nChecking portal presence via messages.list only (last ${LOOKBACK_DAYS} days, cap 500/query)...\n`);

  const rows = [];
  for (const portal of PORTALS) {
    const totalRes = await countMessages(token, `newer_than:${LOOKBACK_DAYS}d ${portal.from}`);
    let appRes = { count: 0, capped: false };
    if (totalRes.count > 0) {
      appRes = await countMessages(
        token,
        `newer_than:${LOOKBACK_DAYS}d ${portal.from} (applied OR application OR interview OR assessment OR shortlisted OR "thank you for" OR unlocked OR message OR reply)`,
      );
    }
    rows.push({ name: portal.name, totalRes, appRes });
  }

  console.log('Portal               Total(365d)   Apply/Reply-Matched');
  console.log('--------------------------------------------------------');
  for (const r of rows) {
    const totalStr = `${r.totalRes.count}${r.totalRes.capped ? '+' : ''}`.padStart(6);
    const appStr = `${r.appRes.count}${r.appRes.capped ? '+' : ''}`.padStart(8);
    console.log(`${r.name.padEnd(20)} ${totalStr}        ${appStr}`);
  }
  console.log('\nDone (0 message bodies fetched).\n');
}

run().catch((err) => {
  console.error('Portal check failed:', err.message);
  process.exit(1);
});
