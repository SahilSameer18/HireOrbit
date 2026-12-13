import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyEvent,
  computeBackoffMs,
  detectPortalFromHeaders,
  extractPrimaryBody,
  hasActionableDate,
  parseGoogleErrorReason,
  stripQuotedAndSignature,
} from './check-gmail.mjs';

function encodeB64Url(text) {
  return Buffer.from(text, 'utf8').toString('base64url');
}

test('classifier rejects newsletter, OOO+Calendly, and "offer you an interview" false positives', () => {
  assert.equal(
    classifyEvent({
      from: 'Career Digest <digest@example.com>',
      subject: 'Interview preparation newsletter: top 10 questions',
      headers: [{ name: 'List-Unsubscribe', value: '<mailto:unsub@example.com>' }],
      body: 'Here is how to prepare for your next interview.',
    }),
    'NEWSLETTER_OR_DIGEST',
  );

  assert.equal(
    classifyEvent({
      from: 'Recruiter <recruiter@example.com>',
      subject: 'Re: Backend Engineer',
      headers: [{ name: 'Auto-Submitted', value: 'auto-replied' }],
      body: 'I am out of office until Monday. You can still grab time via Calendly.',
    }),
    'OUT_OF_OFFICE',
  );

  assert.equal(
    classifyEvent({
      from: 'HR <hr@example.com>',
      subject: 'Next steps for Backend Role',
      body: 'We are pleased to offer you an interview with our engineering team on Friday at 11:00 AM.',
    }),
    'INTERVIEW_INVITED',
  );

  assert.equal(
    classifyEvent({
      from: 'No-Reply <noreply@example.com>',
      subject: 'Application received',
      body: 'Thank you for applying. If shortlisted, we will contact you for a possible interview.',
    }),
    'APPLICATION_CONFIRMED',
  );

  assert.equal(
    classifyEvent({
      from: 'Naukri <noreply@naukri.com>',
      subject: 'Applied successfully: Node.js Developer',
      body: 'You have applied successfully to Acme Corp.',
    }),
    'APPLICATION_CONFIRMED',
  );
});

test('date helper ignores version numbers and office-hours ranges while catching real deadlines', () => {
  assert.equal(hasActionableDate('Please review Version 1.23 of the guide.'), false);
  assert.equal(hasActionableDate('Available Monday to Friday for questions.'), false);
  assert.equal(hasActionableDate('Interview scheduled on 15 Dec at 11:30 AM IST.'), true);
  assert.equal(hasActionableDate('Complete the coding test within 48 hours.'), true);
});

test('extractPrimaryBody prefers plain text over HTML and ignores attachments', () => {
  const payload = {
    mimeType: 'multipart/mixed',
    parts: [
      {
        mimeType: 'multipart/alternative',
        parts: [
          { mimeType: 'text/plain', body: { data: encodeB64Url('Plain body content') } },
          { mimeType: 'text/html', body: { data: encodeB64Url('<p>HTML body content</p>') } },
        ],
      },
      {
        mimeType: 'text/plain',
        filename: 'notes.txt',
        headers: [{ name: 'Content-Disposition', value: 'attachment; filename="notes.txt"' }],
        body: { data: encodeB64Url('Attachment mentions interview offer') },
      },
    ],
  };

  const body = extractPrimaryBody(payload);
  assert.equal(body, 'Plain body content');
});

test('stripQuotedAndSignature removes quoted replies and signatures', () => {
  const raw = [
    'Thank you for applying for Backend Engineer.',
    '',
    '--',
    'My signature: available Monday to Friday 10:00 AM',
    '',
    'On Mon, Dec 1, 2026 at 10:00 AM HR wrote:',
    '> Earlier interview details here',
  ].join('\n');

  assert.equal(stripQuotedAndSignature(raw), 'Thank you for applying for Backend Engineer.');
});

test('detectPortalFromHeaders inspects sender/subject only, ignoring unrelated body mentions', () => {
  assert.equal(detectPortalFromHeaders('LinkedIn Jobs <jobs-noreply@linkedin.com>', 'Application sent'), 'LinkedIn');
  assert.equal(detectPortalFromHeaders('Recruiter <hr@acme.com>', 'Next steps'), 'Direct/Unknown');
});

test('structured Google error parsing and exponential jittered backoff', () => {
  const raw = JSON.stringify({
    error: {
      code: 403,
      message: 'Quota exceeded',
      errors: [{ reason: 'userRateLimitExceeded' }],
    },
  });
  assert.equal(parseGoogleErrorReason(raw).reason, 'userRateLimitExceeded');
  assert.equal(computeBackoffMs(0, true, () => 0.5), 4500);
  assert.equal(computeBackoffMs(1, true, () => 0), 8000);
});
