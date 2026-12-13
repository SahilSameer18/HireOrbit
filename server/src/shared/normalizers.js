import { ValidationError } from '../utils/errors.js';

const TRACKING_PARAMETERS = new Set(['trk', 'ref', 'refid', 'source', 'fbclid', 'gclid']);

/** Validate optional text before building a comparison key without changing display data. */
function optionalText(value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }

  if (typeof value !== 'string') {
    throw new ValidationError('Expected a text value');
  }

  return value.trim() || null;
}

/** Remove known tracking parameters while preserving job identity and URL path semantics. */
export function normalizeUrl(value) {
  const text = optionalText(value);

  if (!text) {
    return null;
  }

  let url;

  try {
    url = new URL(text);
  } catch {
    throw new ValidationError('Invalid job URL');
  }

  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new ValidationError('Job URLs must use HTTP/HTTPS without credentials');
  }

  url.hash = '';

  // Snapshot names first: deleting entries while walking the live iterator skips parameters.
  const parameterNames = Array.from(url.searchParams.keys());

  for (const name of parameterNames) {
    const key = name.toLowerCase();

    if (TRACKING_PARAMETERS.has(key) || key.startsWith('utm_') || key.startsWith('mc_')) {
      url.searchParams.delete(name);
    }
  }

  // Stable sorting preserves the order of repeated values for the same parameter.
  url.searchParams.sort();

  return url.href;
}

/** Normalize company names conservatively; uncertain employer aliases require confirmation. */
export function normalizeCompany(value) {
  const text = optionalText(value);

  if (!text) {
    return null;
  }

  const normalized = text.toLowerCase()
    .replace(/[.]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

  const withoutSuffix = normalized.replace(
    /(?:\s+(?:private limited|pvt ltd|pvt limited|pvt|ltd|limited|llp|incorporated|inc))+$/u,
    '',
  ).trim();

  // Keep "technologies": removing it can collapse genuinely different employers.
  return withoutSuffix || normalized || null;
}

/** Normalize role wording without discarding seniority, employment type, or technology tokens. */
export function roleKey(value) {
  const text = optionalText(value);

  if (!text) {
    return null;
  }

  const normalized = text.toLowerCase()
    .replace(/[^\p{L}\p{N}+#.]+/gu, ' ')
    .split(/\s+/)
    .filter((token) => token && !['the', 'a', 'an', 'for', 'position', 'role'].includes(token))
    .join(' ');

  return normalized || null;
}
