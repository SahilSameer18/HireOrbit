import assert from 'node:assert/strict';
import test from 'node:test';
import registry from '../../server/src/config/platform-capabilities.json' with { type: 'json' };
import { capabilityFor, canReadPage, assistedOpportunity } from '../adapters/capabilities.js';
import { readFile } from 'node:fs/promises';

test('seven portal modes fail closed across listing, apply, success, failure and layout changes', async () => {
  const fixtures = JSON.parse(
    await readFile(new URL('../../tests/fixtures/portals/assisted-states.json', import.meta.url)),
  );
  const portals = registry.platforms.filter((entry) => entry.id !== 'local-fixture');
  assert.equal(portals.length, 7);
  for (const portal of portals) {
    assert.equal(portal.mode, 'DISABLED');
    for (const state of fixtures.states) {
      const url = `https://${portal.hosts[0]}${state.path}`;
      assert.equal(canReadPage(url), false);
      assert.equal(capabilityFor(url).id, portal.id);
      const assisted = assistedOpportunity(url);
      assert.equal(assisted.mode, 'MANUAL_ENTRY');
      assert.equal(assisted.fields.company, undefined);
      assert.equal(assisted.fields.jobUrl, url);
      assert.equal(assisted.kind, undefined);
    }
    assert.equal(capabilityFor(`https://${portal.hosts[0]}.evil.test/job`), null);
  }
  assert.equal(canReadPage('http://localhost:4174/job?id=42'), true);
  // A registry edit cannot grant the owned test reader access to a real portal.
  const fixture = registry.platforms.find((entry) => entry.id === 'local-fixture');
  const previous = { hosts: fixture.hosts, origins: fixture.origins };
  try {
    fixture.hosts = ['reader.example.test'];
    fixture.origins = ['https://reader.example.test'];
    assert.equal(canReadPage('https://reader.example.test/job'), false);
  } finally {
    Object.assign(fixture, previous);
  }
  assert.equal(canReadPage('http://localhost:9999/job'), false);
  assert.equal(canReadPage('https://unknown.test/job'), false);
  assert.equal(capabilityFor('https://secret@linkedin.com/jobs'), null);
  assert.equal(capabilityFor('javascript:alert(1)'), null);
});
