const NAMED_HTML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/**
 * Lookup one case-insensitive header value from a Gmail message header array.
 */
export function getMimeHeader(headers = [], name) {
  const target = String(name || '').toLowerCase();

  return headers.find((header) => String(header?.name || '').toLowerCase() === target)?.value || '';
}

/**
 * Decode a Gmail base64url payload chunk safely into UTF-8 text.
 */
function decodeBase64UrlText(encoded = '') {
  if (!encoded || typeof encoded !== 'string') {
    return '';
  }

  return Buffer.from(encoded, 'base64url').toString('utf8');
}

/**
 * Decode simple HTML payloads into readable plain text without keeping markup tags or scripts.
 */
export function decodeHtmlToPlainText(html = '') {
  if (!html) {
    return '';
  }

  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&([a-z]+);/gi, (full, key) => NAMED_HTML_ENTITIES[key.toLowerCase()] ?? full)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/**
 * Determine whether a MIME part represents a file attachment that must be ignored.
 */
export function isAttachmentMimePart(part) {
  if (part?.filename && String(part.filename).trim().length > 0) {
    return true;
  }

  const disposition = getMimeHeader(part?.headers || [], 'Content-Disposition');
  return /^attachment\b/i.test(disposition.trim());
}

/**
 * Extract only the single primary message body (preferring text/plain over text/html, ignoring attachments).
 */
export function extractPrimaryBody(payload) {
  if (!payload || isAttachmentMimePart(payload)) {
    return '';
  }

  const mimeType = String(payload.mimeType || '').toLowerCase();

  if (mimeType === 'text/plain' && payload.body?.data) {
    return decodeBase64UrlText(payload.body.data).trim();
  }

  if (mimeType === 'text/html' && payload.body?.data) {
    return decodeHtmlToPlainText(decodeBase64UrlText(payload.body.data));
  }

  if (Array.isArray(payload.parts)) {
    const validParts = payload.parts.filter((part) => !isAttachmentMimePart(part));

    for (const part of validParts) {
      if (String(part.mimeType || '').toLowerCase() === 'text/plain' && part.body?.data) {
        const text = decodeBase64UrlText(part.body.data).trim();

        if (text) {
          return text;
        }
      }
    }

    for (const part of validParts) {
      if (String(part.mimeType || '').toLowerCase().startsWith('multipart/')) {
        const nested = extractPrimaryBody(part);

        if (nested) {
          return nested;
        }
      }
    }

    for (const part of validParts) {
      if (String(part.mimeType || '').toLowerCase() === 'text/html' && part.body?.data) {
        const text = decodeHtmlToPlainText(decodeBase64UrlText(part.body.data));

        if (text) {
          return text;
        }
      }
    }
  }

  return '';
}

/**
 * Strip quoted historical reply chains and signature footers in memory before parsing.
 */
export function stripQuotedReplyAndSignature(text = '') {
  if (!text) {
    return '';
  }

  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const kept = [];

  for (const line of lines) {
    const trimmed = line.trim();

    if (/^On .+wrote:\s*$/i.test(trimmed)) {
      break;
    }

    if (/^-{2,}\s*(?:Original Message|Forwarded message)\s*-{2,}$/i.test(trimmed)) {
      break;
    }

    if (/^(?:From|Sent|Date):\s+.+@/i.test(trimmed) && kept.length > 0) {
      break;
    }

    if (/^--\s*$/.test(trimmed) || /^_{4,}$/.test(trimmed)) {
      break;
    }

    if (/^Sent from my (?:iPhone|iPad|Android|Galaxy)/i.test(trimmed)) {
      break;
    }

    if (trimmed.startsWith('>')) {
      continue;
    }

    kept.push(line);
  }

  return kept.join('\n').trim();
}

/**
 * Parse comma-separated email header addresses into normalized lowercase email tokens.
 */
export function parseAddressHeader(headerValue = '') {
  if (!headerValue) {
    return [];
  }

  const matches = headerValue.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];

  return [...new Set(matches.map((addr) => addr.trim().toLowerCase()))];
}

/**
 * Normalize a raw Gmail API message purely in memory; callers must never persist or log its text fields.
 */
export function extractTransientMail(rawMessage) {
  const payload = rawMessage?.payload || {};
  const headers = Array.isArray(payload.headers) ? payload.headers : [];
  const labelIds = Array.isArray(rawMessage?.labelIds) ? rawMessage.labelIds : [];

  const fromHeader = getMimeHeader(headers, 'From');
  const toHeader = getMimeHeader(headers, 'To');
  const replyToHeader = getMimeHeader(headers, 'Reply-To');
  const subjectText = getMimeHeader(headers, 'Subject').trim();
  const autoSubmitted = getMimeHeader(headers, 'Auto-Submitted').trim();
  const autoReplyHeader = getMimeHeader(headers, 'X-Autoreply').trim();
  const listUnsubscribe = getMimeHeader(headers, 'List-Unsubscribe').trim();

  const senderAddresses = parseAddressHeader(fromHeader);
  const senderEmail = senderAddresses[0] || '';
  const senderDomain = senderEmail.includes('@') ? senderEmail.split('@')[1] : '';
  const senderNameMatch = /^"?([^"<]+)"?\s*</.exec(fromHeader.trim());
  const senderName = senderNameMatch ? senderNameMatch[1].trim() : '';

  const internalMs = Number(rawMessage?.internalDate);
  const occurredAt = Number.isFinite(internalMs) && internalMs > 0
    ? new Date(internalMs).toISOString()
    : new Date().toISOString();

  const primaryBody = extractPrimaryBody(payload);
  const cleanBody = stripQuotedReplyAndSignature(primaryBody).slice(0, 4000);
  const isDraft = labelIds.includes('DRAFT');
  const isSent = labelIds.includes('SENT') && !isDraft;

  return {
    messageId: rawMessage?.id ? String(rawMessage.id) : '',
    threadId: rawMessage?.threadId ? String(rawMessage.threadId) : '',
    occurredAt,
    labelIds,
    isSent,
    isDraft,
    senderEmail,
    senderDomain,
    senderName,
    recipientEmails: parseAddressHeader(toHeader),
    replyToEmails: parseAddressHeader(replyToHeader),
    autoSubmitted,
    hasAutoReplyHeader: Boolean(autoReplyHeader),
    hasListUnsubscribe: Boolean(listUnsubscribe),
    subjectText,
    bodyText: cleanBody,
  };
}
