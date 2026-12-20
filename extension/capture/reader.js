/** Read bounded JobPosting JSON-LD after explicit user activation on an allowed page. */
export function readOpportunity() {
  const url = location.href;
  const postings = [];
  let bytes = 0;
  let visited = 0;

  function collect(value, depth = 0) {
    if (!value || depth > 8 || ++visited > 500) {
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        collect(item, depth + 1);
      }
      return;
    }
    if (typeof value !== 'object') {
      return;
    }
    const types = [].concat(value['@type'] || []);
    if (types.includes('JobPosting')) {
      postings.push(value);
    }
    if (value['@graph']) {
      collect(value['@graph'], depth + 1);
    }
  }

  for (const element of Array.from(
    document.querySelectorAll('script[type="application/ld+json"]'),
  ).slice(0, 12)) {
    const text = element.textContent || '';
    bytes += text.length;
    if (bytes > 150000) {
      break;
    }
    try {
      collect(JSON.parse(text));
    } catch {
      /* Malformed page metadata falls back to manual fields. */
    }
  }
  const job = postings.length === 1 ? postings[0] : null;
  const clip = (value) =>
    typeof value === 'string'
      ? value
          .replace(/<[^>]*>/g, '')
          .trim()
          .slice(0, 200)
      : '';
  return {
    pageUrl: url,
    multiple: postings.length > 1,
    fields: {
      company: clip(job?.hiringOrganization?.name),
      roleTitle: clip(job?.title || (postings.length ? '' : document.title)),
      jobUrl: url,
      location: clip(job?.jobLocation?.address?.addressLocality),
    },
  };
}

/** Reject dangerous URL schemes and credentials while preserving job-identifying queries. */
export function safeJobUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** Construct only the explicit Saved/Applied contract; page evidence cannot authorize automation. */
export function buildCapture(
  fields,
  kind,
  { captureId = crypto.randomUUID(), occurredAt = new Date().toISOString() } = {},
) {
  if (!['LISTING_SAVED', 'APPLICATION_CONFIRMED'].includes(kind)) {
    throw new Error('Choose Saved or Applied.');
  }
  const company = String(fields.company || '').trim();
  const roleTitle = String(fields.roleTitle || '').trim();
  const jobUrl = safeJobUrl(fields.jobUrl);
  if (
    !company ||
    !roleTitle ||
    company.length > 200 ||
    roleTitle.length > 200 ||
    !jobUrl ||
    jobUrl.length > 2048
  ) {
    throw new Error('Enter a company, role and valid job URL.');
  }
  const optional = {};
  for (const key of ['location', 'salaryText']) {
    const value = String(fields[key] || '').trim();
    if (value.length > 200) {
      throw new Error('Keep optional details under 200 characters.');
    }
    if (value) {
      optional[key] = value;
    }
  }
  return {
    captureId,
    kind,
    occurredAt,
    fields: { company, roleTitle, jobUrl, ...optional },
  };
}
