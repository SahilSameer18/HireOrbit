import test from 'node:test';
import assert from 'node:assert/strict';
import { safeJobUrl, buildCapture, readOpportunity } from '../capture/reader.js';

test('explicit capture validates fields and preserves job identifiers', () => {
  assert.equal(safeJobUrl('javascript:alert(1)'), null);
  assert.equal(safeJobUrl('https://secret@example.test/job'), null);
  const result = buildCapture(
    {
      company: 'Orbit',
      roleTitle: 'Engineer',
      jobUrl: 'https://example.test/?jobId=12',
    },
    'LISTING_SAVED',
  );
  assert.equal(result.kind, 'LISTING_SAVED');
  assert.match(result.fields.jobUrl, /jobId=12/);
  assert.throws(() =>
    buildCapture({ company: '', roleTitle: 'Engineer' }, 'APPLICATION_CONFIRMED'),
  );
  assert.throws(() => buildCapture({}, 'OFFER_RECEIVED'));
});

test('reader treats competing JobPosting records as ambiguous', () => {
  globalThis.location = { href: 'https://example.test/job' };
  globalThis.document = {
    title: 'Jobs',
    querySelectorAll: () => [
      {
        textContent: JSON.stringify([
          { '@type': 'JobPosting', title: 'One' },
          { '@type': 'JobPosting', title: 'Two' },
        ]),
      },
    ],
  };
  const result = readOpportunity();
  assert.equal(result.multiple, true);
  assert.equal(result.fields.roleTitle, '');
  delete globalThis.document;
  delete globalThis.location;
});

test('reader bounds malformed metadata and extracts a single structured job without running page code', () => {
  globalThis.location = { href: 'https://example.test/jobs?id=42' };
  let scripts = [
    { textContent: '{invalid' },
    {
      textContent: JSON.stringify({
        '@graph': [
          {
            '@type': 'JobPosting',
            title: '<b>Engineer</b>',
            hiringOrganization: { name: 'Orbit' },
            jobLocation: { address: { addressLocality: 'Remote' } },
          },
        ],
      }),
    },
  ];
  globalThis.document = { title: 'Page title', querySelectorAll: () => scripts };
  try {
    const result = readOpportunity();
    assert.equal(result.fields.company, 'Orbit');
    assert.equal(result.fields.roleTitle, 'Engineer');
    assert.equal(result.fields.location, 'Remote');
    assert.equal(result.fields.jobUrl, location.href);
    scripts = [{ textContent: 'x'.repeat(150001) }];
    assert.equal(readOpportunity().fields.roleTitle, 'Page title');
  } finally {
    delete globalThis.document;
    delete globalThis.location;
  }
});
