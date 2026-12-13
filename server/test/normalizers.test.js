import assert from 'node:assert/strict';
import test from 'node:test';

import { normalizeUrl, normalizeCompany, roleKey } from '../src/shared/normalizers.js';

test('URL keys remove known tracking while retaining job IDs, unknown values, path case, and repeated values', () => {
  assert.equal(
    normalizeUrl('https://EXAMPLE.com/Jobs/?utm_source=x&gh_jid=12&tag=b&tag=a#details'),
    'https://example.com/Jobs/?gh_jid=12&tag=b&tag=a',
  );
  assert.notEqual(normalizeUrl('https://example.com/?jobId=1'), normalizeUrl('https://example.com/?jobId=2'));
  assert.notEqual(normalizeUrl('https://example.com/Jobs'), normalizeUrl('https://example.com/jobs'));
  assert.notEqual(normalizeUrl('https://example.com/job'), normalizeUrl('https://example.com/job/'));
  assert.equal(normalizeUrl(null), null);

  for (const value of [12, 'javascript:alert(1)', 'https://user:password@example.com', 'bad url']) {
    assert.throws(() => normalizeUrl(value), { code: 'VALIDATION_ERROR' });
  }
});

test('company keys normalize legal suffixes without erasing distinctive company names', () => {
  assert.equal(normalizeCompany(' Acme Pvt. Ltd. '), normalizeCompany('ACME'));
  assert.notEqual(normalizeCompany('Acme Technologies'), normalizeCompany('Acme'));
  assert.notEqual(normalizeCompany('Acme'), normalizeCompany('Acme Labs'));
  assert.equal(normalizeCompany('Inc'), 'inc');
  assert.equal(normalizeCompany(''), null);
});

test('role keys retain seniority, employment type, and programming language distinctions', () => {
  assert.equal(roleKey('The Backend Developer Role'), 'backend developer');
  assert.notEqual(roleKey('Senior engineer'), roleKey('Junior engineer'));
  assert.notEqual(roleKey('C++ developer'), roleKey('C# developer'));
  assert.notEqual(roleKey('Engineer Intern'), roleKey('Engineer Full-time'));
  assert.equal(roleKey('.NET Developer'), '.net developer');
  assert.equal(roleKey(null), null);
});
