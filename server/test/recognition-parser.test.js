import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import 'dotenv/config';
import {
  extractPrimaryBody,
  extractTransientMail,
  stripQuotedReplyAndSignature,
} from '../src/modules/integrations/gmail/gmail.extractor.js';
import { extractDateCandidate } from '../src/modules/recognition/date-parser.js';
import { parseGmailMessage } from '../src/modules/recognition/recognition.parser.js';
import { createRecognitionService } from '../src/modules/recognition/recognition.service.js';
import { createDb } from '../src/shared/db.js';

const hasDb = Boolean(process.env.DATABASE_URL);
if (process.env.REQUIRE_DB_TESTS === '1' && !hasDb) {
  throw new Error(
    'REQUIRE_DB_TESTS=1 requires DATABASE_URL; integration tests must not be skipped',
  );
}

function b64(text) {
  return Buffer.from(text, 'utf8').toString('base64url');
}

test('extractPrimaryBody prefers text/plain, converts HTML fallback, and ignores attachments', () => {
  const payload = {
    mimeType: 'multipart/mixed',
    parts: [
      {
        mimeType: 'multipart/alternative',
        parts: [
          { mimeType: 'text/plain', body: { data: b64('Clean primary message') } },
          { mimeType: 'text/html', body: { data: b64('<p>HTML alternate <b>ignored</b></p>') } },
        ],
      },
      {
        mimeType: 'text/plain',
        filename: 'interview-prep.txt',
        body: { data: b64('We extend you an offer in attachment') },
      },
    ],
  };

  assert.equal(extractPrimaryBody(payload), 'Clean primary message');

  const htmlOnly = {
    mimeType: 'text/html',
    body: {
      data: b64('<style>.x{}</style><div>Hello<br/>Round 2 scheduled<script>evil()</script></div>'),
    },
  };
  const extractedHtml = extractPrimaryBody(htmlOnly);
  assert.match(extractedHtml, /Hello\nRound 2 scheduled/);
  assert.ok(!extractedHtml.includes('evil()'));
});

test('stripQuotedReplyAndSignature removes quoted interview history and signatures', () => {
  const body = [
    'Thanks for sending your availability.',
    '',
    'On Mon, Dec 7, 2026 at 10:00 AM Recruiter wrote:',
    '> Interview invite for Staff Role at 3:00 PM',
    '-----Original Message-----',
    'We extend a formal job offer.',
    '-- ',
    'Available Monday to Friday',
  ].join('\n');

  assert.equal(stripQuotedReplyAndSignature(body), 'Thanks for sending your availability.');
});

test('extractDateCandidate extracts exact instants, calendar dates, and flags ambiguous deadlines', () => {
  const exactIso = extractDateCandidate('Slot confirmed for 2026-12-20T15:30:00+05:30 via Meet.');
  assert.equal(exactIso.precision, 'EXACT_DATETIME');
  assert.equal(exactIso.ambiguous, false);
  assert.equal(exactIso.resolvedInstant, '2026-12-20T10:00:00.000Z');

  const exactIana = extractDateCandidate(
    'Technical round on Dec 20, 2026 at 11:00 AM (Asia/Kolkata).',
  );
  assert.equal(exactIana.precision, 'EXACT_DATETIME');
  assert.equal(exactIana.ambiguous, false);
  assert.equal(exactIana.resolvedInstant, '2026-12-20T05:30:00.000Z');

  const ambiguousIst = extractDateCandidate('Interview scheduled for 20 Dec 2026 at 11:00 AM IST.');
  assert.equal(ambiguousIst.ambiguous, true);
  assert.equal(ambiguousIst.resolvedInstant, null);
  assert.equal(ambiguousIst.ambiguityReason, 'AMBIGUOUS_TIMEZONE_ABBREVIATION');

  const missingTz = extractDateCandidate('Call on Dec 21, 2026 at 2:00 PM.');
  assert.equal(missingTz.ambiguous, true);
  assert.equal(missingTz.resolvedInstant, null);
  assert.equal(missingTz.ambiguityReason, 'TIMEZONE_MISSING');

  const dateOnly = extractDateCandidate('Please complete the assessment by 24 December 2026.');
  assert.equal(dateOnly.precision, 'DATE_ONLY');
  assert.equal(dateOnly.ambiguous, false);
  assert.equal(dateOnly.resolvedDate, '2026-12-24');
  assert.equal(dateOnly.resolvedInstant, null);

  for (const ambiguousText of [
    'Complete the coding challenge within 48 hours.',
    'Can we meet on Friday?',
    'Let us speak tomorrow.',
    'Let us talk at 11 AM.',
  ]) {
    const res = extractDateCandidate(ambiguousText);
    assert.equal(res.ambiguous, true);
    assert.equal(res.resolvedInstant, null);
  }

  assert.equal(extractDateCandidate('Version 1.23 guide. Office hours Monday to Friday.'), null);
});

test('parseGmailMessage handles negative phrasings, OOO, bounces, Sent outreach/follow-up, unknown senders, and leaks zero raw mail text', () => {
  const cases = [
    {
      name: 'OOO with Calendly link stays OUT_OF_OFFICE',
      raw: {
        id: 'm1',
        threadId: 't1',
        labelIds: ['INBOX'],
        payload: {
          headers: [
            { name: 'From', value: 'Recruiter <recruiter@acme.com>' },
            { name: 'Subject', value: 'Re: Interview schedule' },
            { name: 'Auto-Submitted', value: 'auto-replied' },
          ],
          mimeType: 'text/plain',
          body: {
            data: b64(
              'I am out of office until Monday. You can pick a time later at calendly.com/acme.',
            ),
          },
        },
      },
      expectedKind: 'OUT_OF_OFFICE',
      expectedDisposition: 'EVENT',
    },
    {
      name: 'Interview prep newsletter stays NEWSLETTER_OR_DIGEST (IGNORED)',
      raw: {
        id: 'm2',
        threadId: 't2',
        labelIds: ['INBOX'],
        payload: {
          headers: [
            { name: 'From', value: 'Newsletter <tips@prep.example>' },
            { name: 'Subject', value: '10 interview tips and preparation guide' },
            { name: 'List-Unsubscribe', value: '<mailto:unsub@prep.example>' },
          ],
          mimeType: 'text/plain',
          body: { data: b64('Prepare for your upcoming technical round.') },
        },
      },
      expectedKind: 'NEWSLETTER_OR_DIGEST',
      expectedDisposition: 'IGNORE',
    },
    {
      name: 'Offer you an interview does NOT trigger OFFER_RECEIVED',
      raw: {
        id: 'm3',
        threadId: 't3',
        labelIds: ['INBOX'],
        payload: {
          headers: [
            { name: 'From', value: 'Talent <talent@stripe.com>' },
            { name: 'Subject', value: 'Next step: interview invite' },
          ],
          mimeType: 'text/plain',
          body: {
            data: b64(
              'We are pleased to offer you an interview on 2026-12-21T16:00:00Z for Backend Engineer.',
            ),
          },
        },
      },
      expectedKind: 'INTERVIEW_INVITED',
      expectedDisposition: 'EVENT',
    },
    {
      name: 'Negated interview does NOT trigger INTERVIEW_INVITED',
      raw: {
        id: 'm4',
        threadId: 't4',
        labelIds: ['INBOX'],
        payload: {
          headers: [
            { name: 'From', value: 'Hiring <jobs@example.io>' },
            { name: 'Subject', value: 'Update on your application' },
          ],
          mimeType: 'text/plain',
          body: {
            data: b64('After careful review, we will not schedule an interview at this time.'),
          },
        },
      },
      expectedKind: 'REJECTED',
      expectedDisposition: 'EVENT',
    },
    {
      name: 'Bounce DSN separates cleanly from rejections',
      raw: {
        id: 'm5',
        threadId: 't5',
        labelIds: ['INBOX'],
        payload: {
          headers: [
            { name: 'From', value: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>' },
            { name: 'Subject', value: 'Delivery Status Notification (Failure)' },
          ],
          mimeType: 'text/plain',
          body: { data: b64('550 5.1.1 Address not found. Message not delivered.') },
        },
      },
      expectedKind: 'BOUNCE',
      expectedDisposition: 'EVENT',
    },
    {
      name: 'Unrelated outgoing mail is ignored while sent outreach and follow-up are captured',
      raw: {
        id: 'm6',
        threadId: 't6',
        labelIds: ['SENT'],
        payload: {
          headers: [
            { name: 'From', value: 'Me <me@gmail.com>' },
            { name: 'Subject', value: 'Dinner tonight?' },
          ],
          mimeType: 'text/plain',
          body: { data: b64('Want to grab coffee or dinner around 7?') },
        },
      },
      expectedKind: 'NON_JOB_OR_OTHER',
      expectedDisposition: 'IGNORE',
    },
    {
      name: 'Draft messages are never counted as sent outreach',
      raw: {
        id: 'm7',
        threadId: 't7',
        labelIds: ['SENT', 'DRAFT'],
        payload: {
          headers: [
            { name: 'From', value: 'Me <me@gmail.com>' },
            { name: 'Subject', value: 'Application for Engineer role' },
          ],
          mimeType: 'text/plain',
          body: { data: b64('Applying for Backend Engineer role, resume attached.') },
        },
      },
      expectedKind: 'NON_JOB_OR_OTHER',
      expectedDisposition: 'IGNORE',
    },
    {
      name: 'Sent reply on known thread classifies as FOLLOWUP_SENT',
      raw: {
        id: 'm8',
        threadId: 'known-thread',
        labelIds: ['SENT'],
        payload: {
          headers: [
            { name: 'From', value: 'Me <me@gmail.com>' },
            { name: 'Subject', value: 'Re: Backend Engineer' },
          ],
          mimeType: 'text/plain',
          body: { data: b64('Checking in on the status of my application.') },
        },
      },
      context: { knownThread: true },
      expectedKind: 'FOLLOWUP_SENT',
      expectedDisposition: 'EVENT',
    },
    {
      name: 'Unknown sender in known thread stays visible as UNKNOWN_RELEVANT instead of dropped',
      raw: {
        id: 'm9',
        threadId: 'known-thread-2',
        labelIds: ['INBOX'],
        payload: {
          headers: [
            { name: 'From', value: 'Coordinator <unknown@agency.example>' },
            { name: 'Subject', value: 'Quick note' },
          ],
          mimeType: 'text/plain',
          body: { data: b64('Just circling back regarding your next conversation.') },
        },
      },
      context: { knownThread: true },
      expectedKind: 'UNKNOWN_RELEVANT',
      expectedDisposition: 'EVENT',
    },
    {
      name: 'Approved contact outside portal domain captures outreach/reply cleanly',
      raw: {
        id: 'm10',
        threadId: 't10',
        labelIds: ['INBOX'],
        payload: {
          headers: [
            { name: 'From', value: 'Founder <founder@stealth.example>' },
            { name: 'Subject', value: 'Next steps' },
          ],
          mimeType: 'text/plain',
          body: { data: b64('Can you share your availability for a chat next steps?') },
        },
      },
      context: { approvedContact: true },
      expectedKind: 'RECRUITER_REPLY',
      expectedDisposition: 'EVENT',
    },
  ];

  for (const tc of cases) {
    const mail = extractTransientMail(tc.raw);
    const parsed = parseGmailMessage({ mail, context: tc.context || {} });
    assert.equal(parsed.eventKind, tc.expectedKind, tc.name);
    assert.equal(parsed.disposition, tc.expectedDisposition, tc.name);
    assert.equal(parsed.rawTextPersisted, false, tc.name);

    const serialized = JSON.stringify(parsed);
    assert.equal(parsed.subjectText, undefined);
    assert.equal(parsed.bodyText, undefined);
    assert.ok(!serialized.includes('We are pleased to offer you an interview'));
    assert.ok(!serialized.includes('Prepare for your upcoming technical round'));
  }
});

test(
  'RecognitionService defaults new rules to SHADOW and enforces owner kill switches',
  { skip: !hasDb && 'DATABASE_URL not set' },
  async (t) => {
    const db = createDb({ connectionString: process.env.DATABASE_URL });
    const recognitionService = createRecognitionService({ db });
    const suffix = crypto.randomUUID().slice(0, 8);
    const email = `test-2.4-${suffix}@example.test`;
    let userId;

    t.after(async () => {
      await db.prisma.recognitionRule.deleteMany({ where: { ownerScope: userId || 'none' } });
      if (userId) {
        await db.prisma.user.deleteMany({ where: { id: userId } });
      }
      await db.close();
    });

    const user = await db.prisma.user.create({
      data: { email, passwordHash: 'hash' },
    });
    userId = user.id;

    const rawConfirm = {
      id: 'm-confirm',
      threadId: 't-confirm',
      labelIds: ['INBOX'],
      payload: {
        headers: [
          { name: 'From', value: 'no-reply@ashbyhq.com' },
          { name: 'Subject', value: 'Application received for Product Engineer at Acme' },
        ],
        mimeType: 'text/plain',
        body: { data: b64('Thank you for applying to Acme for Role: Product Engineer.') },
      },
    };

    const mail = extractTransientMail(rawConfirm);

    // Default state is SHADOW so autoCommitAllowed must be false.
    const shadowResult = await recognitionService.evaluateMessage({ userId, mail });
    assert.equal(shadowResult.eventKind, 'APPLICATION_CONFIRMED');
    assert.equal(shadowResult.ruleState, 'SHADOW');
    assert.equal(shadowResult.autoCommitAllowed, false);

    // Explicit ACTIVE promotion enables autoCommitAllowed; AutomationPreference kill switch disables immediately.
    await db.prisma.recognitionRule.create({
      data: {
        ownerScope: userId,
        ruleKey: 'application-confirmed-v1',
        version: 1,
        eventKind: 'APPLICATION_CONFIRMED',
        validatedConfig: {},
        state: 'ACTIVE',
        qualityGateRef: `synthetic-test:${suffix}:application-confirmed-v1:1`,
      },
    });

    const activeResult = await recognitionService.evaluateMessage({ userId, mail });
    assert.equal(activeResult.ruleState, 'ACTIVE');
    assert.equal(activeResult.autoCommitAllowed, true);

    await db.prisma.automationPreference.create({
      data: {
        userId,
        ruleKey: 'application-confirmed-v1',
        enabled: false,
      },
    });

    const killedResult = await recognitionService.evaluateMessage({ userId, mail });
    assert.equal(killedResult.ruleState, 'DISABLED');
    assert.equal(killedResult.autoCommitAllowed, false);
  },
);
