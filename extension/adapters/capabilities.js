import registry from '../../server/src/config/platform-capabilities.json' with { type: 'json' };

/** Match only reviewed exact hosts/origins; a lookalike domain never inherits site access. */
export function capabilityFor(value) {
  let url;
  try {
    url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      return null;
    }
  } catch {
    return null;
  }
  return (
    registry.platforms.find(
      (entry) =>
        entry.hosts.includes(url.hostname) &&
        (!entry.origins || entry.origins.includes(url.origin)),
    ) || null
  );
}

/** Assisted portal adapter deliberately reads browser URL only, never restricted page content. */
export function assistedOpportunity(value) {
  const capability = capabilityFor(value);
  return {
    unavailable: true,
    platform: capability?.name || 'This site',
    mode: 'MANUAL_ENTRY',
    reason:
      'Enter the company and role, then confirm Saved or Applied. The current URL is included.',
    fields: { jobUrl: value },
  };
}

/** Registry changes alone cannot authorize a reader or automatic confirmation implementation. */
export function canReadPage(value) {
  const entry = capabilityFor(value);
  return (
    entry?.id === 'local-fixture' &&
    new URL(value).origin === 'http://localhost:4174' &&
    entry.mode === 'USER_INITIATED' &&
    entry.reader === 'generic-jsonld'
  );
}
