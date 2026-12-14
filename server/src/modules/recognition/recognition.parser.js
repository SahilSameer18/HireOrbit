import { extractDateCandidate } from './date-parser.js';
import { DEFAULT_RECOGNITION_RULES } from './recognition.rules.js';

const PROMISED_UPDATE =
  /\b(?:(?:we|i)(?:['’]ll| will| hope to| expect to| aim to| plan to)?\s+(?:get back|update you|reach out|circle back)|you(?:['’]ll| will| can)?\s+hear back)\b([^.!?\n]*)/i;

const PORTAL_DOMAINS = [
  { channel: 'LINKEDIN', pattern: /(?:^|\.)linkedin\.com$/i },
  { channel: 'NAUKRI', pattern: /(?:^|\.)naukri\.com$/i },
  { channel: 'WELLFOUND', pattern: /(?:^|\.)(wellfound\.com|angel\.co)$/i },
  { channel: 'INTERNSHALA', pattern: /(?:^|\.)internshala\.com$/i },
  { channel: 'INSTAHYRE', pattern: /(?:^|\.)instahyre\.com$/i },
  { channel: 'CUTSHORT', pattern: /(?:^|\.)cutshort\.io$/i },
  {
    channel: 'CAREERS_PAGE',
    pattern:
      /(?:^|\.)(greenhouse\.io|greenhouse-mail\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|smartrecruiters\.com|workable\.com|zohorecruit\.[a-z.]+|darwinbox\.[a-z.]+)$/i,
  },
];

const FREE_OR_SHARED_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'outlook.com',
  'hotmail.com',
  'icloud.com',
  'proton.me',
  'protonmail.com',
  'linkedin.com',
  'naukri.com',
  'internshala.com',
  'wellfound.com',
  'instahyre.com',
  'cutshort.io',
  'greenhouse.io',
  'lever.co',
  'ashbyhq.com',
  'myworkdayjobs.com',
  'smartrecruiters.com',
  'workable.com',
]);

/** Determine whether a sender domain matches a portal/ATS infrastructure domain rather than an employer. */
function detectChannel(mail) {
  for (const entry of PORTAL_DOMAINS) {
    if (entry.pattern.test(mail.senderDomain)) {
      return entry.channel;
    }
  }

  if (mail.isSent) {
    return 'COLD_EMAIL';
  }

  if (mail.senderDomain && FREE_OR_SHARED_EMAIL_DOMAINS.has(mail.senderDomain.toLowerCase())) {
    return 'OTHER';
  }

  return 'OTHER';
}

/** Extract conservative structured entity fields without forwarding raw email text. */
function extractFields(mail, combinedText) {
  const fields = {};

  const urlMatch =
    /https:\/\/(?:[a-z0-9-]+\.)?(?:greenhouse\.io|lever\.co|jobs\.ashbyhq\.com|linkedin\.com\/jobs|naukri\.com\/job-listings|wellfound\.com\/jobs|internshala\.com\/internship)[^\s<>"')]+/i.exec(
      combinedText,
    );

  if (urlMatch) {
    fields.jobUrl = urlMatch[0];
    const ghIdMatch = /\/jobs\/([A-Za-z0-9_-]+)|[?&]gh_jid=([A-Za-z0-9_-]+)/i.exec(urlMatch[0]);

    if (ghIdMatch && /greenhouse\.io/i.test(urlMatch[0])) {
      fields.externalJobNamespace = 'GREENHOUSE';
      fields.externalJobId = ghIdMatch[1] || ghIdMatch[2];
    }
  }

  const companyMatch =
    /\b(?:application (?:to|at|for)|interview (?:with|at)|team at|welcome to)\s+([A-Z][A-Za-z0-9&.'-]{1,40}(?:\s+[A-Z][A-Za-z0-9&.'-]{1,25}){0,2})\b/.exec(
      combinedText,
    );

  if (companyMatch) {
    fields.company = companyMatch[1].trim();
  } else if (!mail.isSent && mail.senderDomain) {
    const cleanDomain = mail.senderDomain
      .toLowerCase()
      .replace(/^mail\.|^jobs\.|^careers\.|^recruiting\./, '');

    if (!FREE_OR_SHARED_EMAIL_DOMAINS.has(cleanDomain)) {
      const stem = cleanDomain.split('.')[0];

      if (stem && stem.length >= 2) {
        fields.company = stem.charAt(0).toUpperCase() + stem.slice(1);
      }
    }
  }

  const roleMatch =
    /\b(?:role|position|opportunity)(?:\s*(?::|of|for|as))\s+([A-Za-z][A-Za-z0-9/+.# -]{2,80}?)(?=\s*(?:at\b|\(|\[|\.|,|\n|$))/i.exec(
      combinedText,
    ) ||
    /\bapplying for (?:the )?([A-Za-z][A-Za-z0-9/+.# -]{2,80}?)(?=\s*(?:role\b|position\b|at\b|\.|,|\n|$))/i.exec(
      combinedText,
    );

  if (roleMatch) {
    fields.roleTitle = roleMatch[1].trim().slice(0, 120);
  }

  return fields;
}

/** Accept only an affirmative declarative reply clause, never a negation or a question. */
function hasAffirmativeReply(text, pattern) {
  return text
    .split(/[.\n;]+/)
    .some(
      (clause) =>
        !clause.includes('?') &&
        !/\b(?:not|never|no|haven't|hasn't|didn't|don't|cannot|can't|won't|unable|pending)\b/i.test(
          clause,
        ) &&
        pattern.test(clause),
    );
}

/** Detect granular typed open requests, partial outbound resolutions, promised update dates, and opt-outs. */
function extractRequestHints(
  text,
  eventKind,
  { isSent = false, defaultTimezone = 'Asia/Kolkata' } = {},
) {
  const requests = [];
  const resolvedKeys = [];

  if (!isSent) {
    if (
      eventKind === 'ASSESSMENT_REQUESTED' ||
      /\b(coding test|online assessment|take-home|assignment|hackerrank|codility|codesignal|mettl)\b/i.test(
        text,
      )
    ) {
      requests.push({
        requestKind: 'ASSESSMENT_REQUIRED',
        requestKey: 'assessment:main',
        title: 'Complete requested assessment',
      });
    }

    const docMatches = [
      {
        key: 'document:resume',
        title: 'Send updated resume/CV',
        pattern: /\b(?:send|share|upload|attach|provide)\b.{0,50}\b(?:updated\s+)?(?:resume|cv)\b/i,
      },
      {
        key: 'document:portfolio',
        title: 'Share portfolio or work samples',
        pattern:
          /\b(?:send|share|upload|attach|provide)\b.{0,50}\b(?:portfolio|github|work samples)\b/i,
      },
      {
        key: 'document:other',
        title: 'Provide requested documents',
        pattern:
          /\b(?:send|share|upload|attach|provide)\b.{0,50}\b(?:transcripts?|id\s*proof|payslips|references|documents?)\b/i,
      },
    ];

    for (const item of docMatches) {
      if (item.pattern.test(text)) {
        requests.push({
          requestKind: 'DOCUMENT_REQUIRED',
          requestKey: item.key,
          title: item.title,
        });
      }
    }

    if (
      eventKind === 'DOCUMENTS_REQUESTED' &&
      !requests.some((r) => r.requestKind === 'DOCUMENT_REQUIRED')
    ) {
      requests.push({
        requestKind: 'DOCUMENT_REQUIRED',
        requestKey: 'document:general',
        title: 'Provide requested documents',
      });
    }

    if (
      /\b(?:confirm|select|book|pick|let us know)\b.{0,45}\b(?:interview|slot|time)\b/i.test(
        text,
      ) &&
      ['INTERVIEW_INVITED', 'INTERVIEW_RESCHEDULED'].includes(eventKind)
    ) {
      requests.push({
        requestKind: 'INTERVIEW_CONFIRMATION',
        requestKey: 'interview:slot',
        title: 'Confirm interview slot',
      });
    }

    const replyTopics = [
      {
        key: 'reply:availability',
        title: 'Reply with availability',
        pattern:
          /\b(?:share|send|let (?:me|us) know|confirm)\b.{0,45}\b(?:availability|time slots?|when you(?:'re| are) free)\b/i,
      },
      {
        key: 'reply:compensation',
        title: 'Reply with expected compensation',
        pattern:
          /\b(?:share|send|let (?:me|us) know|confirm)\b.{0,45}\b(?:expected (?:ctc|salary|compensation)|salary expectations?|ctc)\b/i,
      },
      {
        key: 'reply:notice_period',
        title: 'Reply with notice period',
        pattern:
          /\b(?:share|send|let (?:me|us) know|confirm)\b.{0,45}\b(?:notice period|earliest joining|start date)\b/i,
      },
    ];

    for (const topic of replyTopics) {
      if (topic.pattern.test(text)) {
        requests.push({
          requestKind: 'REPLY_REQUIRED',
          requestKey: topic.key,
          title: topic.title,
        });
      }
    }

    if (
      eventKind === 'RECRUITER_REPLY' &&
      !requests.some((r) => r.requestKind === 'REPLY_REQUIRED') &&
      /\?|\bplease reply\b/i.test(text)
    ) {
      requests.push({
        requestKind: 'REPLY_REQUIRED',
        requestKey: 'reply:general',
        title: 'Reply to recruiter',
      });
    }
  } else {
    const topics = [
      [
        'reply:availability',
        /\b(?:my availability|i(?:'m| am| will be)?\s+(?:available|free)|works for me)\b/i,
      ],
      [
        'reply:compensation',
        /\b(?:expected (?:ctc|salary|compensation)|compensation expectations?|lpa|\$\d+)\b/i,
      ],
      ['reply:notice_period', /\b(?:notice period|days notice|can join|joining date)\b/i],
      ['document:resume', /\b(?:attached|enclosed|sending|here is)\b.{0,40}\b(?:resume|cv)\b/i],
      ['document:portfolio', /\b(?:attached|sharing|here is)\b.{0,40}\b(?:portfolio|github)\b/i],
      [
        'interview:slot',
        /\b(?:confirm(?:ing|ed)? (?:the )?(?:interview|slot|time)|accepted (?:the )?invite)\b/i,
      ],
      [
        'assessment:main',
        /\b(?:completed|submitted)\b.{0,40}\b(?:assessment|test|assignment|challenge)\b/i,
      ],
    ];

    for (const [key, pattern] of topics) {
      if (hasAffirmativeReply(text, pattern)) {
        resolvedKeys.push(key);
      }
    }
  }

  let promisedDate = null;
  let promisedAmbiguous = false;
  const promiseMatch = PROMISED_UPDATE.exec(text);

  if (!isSent && promiseMatch) {
    const parsedPromise = extractDateCandidate(promiseMatch[1], {
      defaultTimezone,
    });

    if (parsedPromise?.resolvedDate && !parsedPromise.ambiguous) {
      promisedDate = parsedPromise.resolvedDate;
    } else if (parsedPromise) {
      promisedAmbiguous = true;
    }
  }

  const dedupedRequests = Array.from(new Map(requests.map((r) => [r.requestKey, r])).values());

  return {
    requestKinds: [...new Set(dedupedRequests.map((r) => r.requestKind))],
    requests: dedupedRequests,
    resolvedKeys: [...new Set(resolvedKeys)],
    promisedDate,
    promisedAmbiguous,
    noFollowUpRequested:
      !isSent &&
      /\b(?:do not follow up|please don't follow up|no follow-?ups|refrain from following up)\b/i.test(
        text,
      ),
  };
}

/** Classify normalized mail against explicit rules using strict negative-phrasing and OOO precedence. */
function classifyNormalizedMail(mail, context = {}) {
  if (mail.isDraft) {
    return {
      ruleKey: 'draft-ignored',
      eventKind: 'NON_JOB_OR_OTHER',
      disposition: 'IGNORE',
    };
  }

  const text = `${mail.subjectText}\n${mail.bodyText}`;
  const isBounceSender = /^(?:mailer-daemon|postmaster|mail-daemon)@/i.test(mail.senderEmail);
  const isBounceText =
    /\b(delivery status notification|address not found|message not delivered|undeliverable|550\s+5\.1\.1|mailbox unavailable)\b/i.test(
      text,
    );

  if (isBounceSender || isBounceText) {
    return {
      ruleKey: 'bounce-dsn-v1',
      eventKind: 'BOUNCE',
      disposition: 'EVENT',
    };
  }

  const isOoo =
    /^auto-replied$/i.test(mail.autoSubmitted) ||
    mail.hasAutoReplyHeader ||
    /\b(out of office|ooo\b|auto[\s-]?reply|automatic reply|away from (?:my )?desk|currently on (?:annual )?leave)\b/i.test(
      text,
    );

  if (isOoo && !mail.isSent) {
    return {
      ruleKey: 'ooo-autoreply-v1',
      eventKind: 'OUT_OF_OFFICE',
      disposition: 'EVENT',
    };
  }

  const hasJobKeywords =
    /\b(application|applying|applied|candidate|interview|assessment|shortlisted|recruiter|hiring|resume|cv|opportunity|position|role|referral|offer|compensation|notice period)\b/i.test(
      text,
    );

  if (mail.isSent) {
    if (!hasJobKeywords && !context.knownThread && !context.approvedContact) {
      return {
        ruleKey: 'non-job-outgoing',
        eventKind: 'NON_JOB_OR_OTHER',
        disposition: 'IGNORE',
      };
    }

    const isFollowupPhrase =
      /\b(follow(?:ing)?[\s-]?up|checking in|any update|status of my application|circle back)\b/i.test(
        text,
      );

    if (context.knownThread || isFollowupPhrase) {
      return {
        ruleKey: 'sent-followup-v1',
        eventKind: 'FOLLOWUP_SENT',
        disposition: 'EVENT',
      };
    }

    if (
      /\b(apply|applying|application|resume|cv|referral|opportunity|role|position|hiring)\b/i.test(
        text,
      ) ||
      context.approvedContact
    ) {
      return {
        ruleKey: 'sent-outreach-v1',
        eventKind: 'OUTREACH_SENT',
        disposition: 'EVENT',
      };
    }

    return {
      ruleKey: 'non-job-outgoing',
      eventKind: 'NON_JOB_OR_OTHER',
      disposition: 'IGNORE',
    };
  }

  // Filter digests/prep guides cleanly before interview or confirmation checks.
  const isNewsletter =
    /\b(job alert|jobs for you|recommended jobs|top job picks|new jobs matching|daily jobs|weekly jobs|interview preparation|interview tips|prepare for your interview|webinar)\b/i.test(
      mail.subjectText,
    ) ||
    (mail.hasListUnsubscribe &&
      /\b(newsletter|digest|unsubscribe|prep|tips|blog|course|webinar)\b/i.test(text));

  if (isNewsletter) {
    return {
      ruleKey: 'newsletter-digest-v1',
      eventKind: 'NEWSLETTER_OR_DIGEST',
      disposition: 'IGNORE',
    };
  }

  const hasNegatedInterview =
    /\b(not|no|unable to|won't|will not)\b.{0,30}\b(schedule(?:d|ing)?|proceed(?:ing)?|mov(?:e|ing)\s+forward|interview)\b/i.test(
      text,
    );
  const offersAnInterview = /\boffer(?:ing)?\s+(?:you\s+)?(?:an?\s+)?interview\b/i.test(text);

  if (
    !offersAnInterview &&
    /\b(offer letter|formal offer|job offer|extend(?:ing)?\s+(?:you\s+)?an offer|pleased to offer\s+(?:you\s+)?(?:the\s+)?(?:role|position|employment))\b/i.test(
      text,
    )
  ) {
    return {
      ruleKey: 'offer-received-v1',
      eventKind: 'OFFER_RECEIVED',
      disposition: 'EVENT',
    };
  }

  if (
    /\b(interview|call|screen)\b.{0,30}\b(cancel(?:led|ed)?|called off)\b|\b(cancel(?:led|ed)?)\b.{0,25}\b(interview|call|screen)\b/i.test(
      text,
    )
  ) {
    return {
      ruleKey: 'interview-cancelled-v1',
      eventKind: 'INTERVIEW_CANCELLED',
      disposition: 'EVENT',
    };
  }

  if (
    /\b(unfortunately|not moving forward|regret to inform|not shortlisted|other candidates|position has been filled|decided not to proceed|won't be moving forward)\b/i.test(
      text,
    ) ||
    hasNegatedInterview
  ) {
    return {
      ruleKey: 'rejection-decision-v1',
      eventKind: 'REJECTED',
      disposition: 'EVENT',
    };
  }

  if (
    /\b(reschedul(?:e|ed|ing)|moved to|new time)\b.{0,40}\b(interview|screen|round|call)\b|\b(interview|screen|round)\b.{0,30}\b(reschedul(?:e|ed|ing)|postponed)\b/i.test(
      text,
    )
  ) {
    return {
      ruleKey: 'interview-rescheduled-v1',
      eventKind: 'INTERVIEW_RESCHEDULED',
      disposition: 'EVENT',
    };
  }

  const hasInterviewInviteSignal =
    !hasNegatedInterview &&
    /\b(interview (?:invitation|invite|scheduled|round|slot|with)|offer(?:ing)? (?:you )?(?:an? )?interview|schedule (?:a|an|your) (?:call|interview|screen)|phone screen|technical round|panel round|google meet|zoom meeting|calendly)\b/i.test(
      text,
    );

  if (hasInterviewInviteSignal) {
    return {
      ruleKey: 'interview-invited-v1',
      eventKind: 'INTERVIEW_INVITED',
      disposition: 'EVENT',
    };
  }

  if (
    /\b(online assessment|coding (?:challenge|test|assessment)|take-home assignment|hackerrank|codility|codesignal|mettl)\b/i.test(
      text,
    )
  ) {
    return {
      ruleKey: 'assessment-requested-v1',
      eventKind: 'ASSESSMENT_REQUESTED',
      disposition: 'EVENT',
    };
  }

  const asksRecruiterTopics =
    /\b(availability|schedule|notice period|compensation|expected (?:ctc|salary|compensation)|time slots?|when you(?:'re| are) free)\b/i.test(
      text,
    );

  if (
    !asksRecruiterTopics &&
    /\b(?:send|share|upload|attach|provide)\b.{0,40}\b(?:updated\s+)?(?:resume|cv|portfolio|transcripts?|documents?|payslips|references)\b/i.test(
      text,
    )
  ) {
    return {
      ruleKey: 'documents-requested-v1',
      eventKind: 'DOCUMENTS_REQUESTED',
      disposition: 'EVENT',
    };
  }

  if (
    /\b(your application (?:to|for|at|was sent|has been received|submitted)|thank you for applying|thanks for applying|application received|applied successfully|we received your application|successfully applied)\b/i.test(
      text,
    )
  ) {
    return {
      ruleKey: 'application-confirmed-v1',
      eventKind: 'APPLICATION_CONFIRMED',
      disposition: 'EVENT',
    };
  }

  const isAutomatedSender =
    /^(?:no-?reply|noreply|do-not-reply|notifications?)@/i.test(mail.senderEmail) ||
    Boolean(mail.autoSubmitted);

  if (
    isAutomatedSender &&
    /\b(received|thank you|acknowledge|reviewing your profile)\b/i.test(text)
  ) {
    return {
      ruleKey: 'acknowledgment-receipt-v1',
      eventKind: 'ACKNOWLEDGMENT',
      disposition: 'EVENT',
    };
  }

  if (
    !isAutomatedSender &&
    (hasJobKeywords || context.knownThread || context.approvedContact) &&
    /\b(availability|schedule|chat|call|notice period|compensation|salary|following up|next step|shortlisted|update on your|profile)\b/i.test(
      text,
    )
  ) {
    return {
      ruleKey: 'recruiter-reply-v1',
      eventKind: 'RECRUITER_REPLY',
      disposition: 'EVENT',
    };
  }

  if (context.knownThread || context.approvedContact || hasJobKeywords) {
    return {
      ruleKey: 'unknown-relevant-v1',
      eventKind: 'UNKNOWN_RELEVANT',
      disposition: 'EVENT',
    };
  }

  return {
    ruleKey: 'non-job-inbound',
    eventKind: 'NON_JOB_OR_OTHER',
    disposition: 'IGNORE',
  };
}

/**
 * Parse a transiently normalized Gmail message into a structured non-content event without keeping raw text.
 */
export function parseGmailMessage({
  mail,
  context = {},
  rules = DEFAULT_RECOGNITION_RULES,
  disabledRuleKeys = new Set(),
  defaultTimezone = 'Asia/Kolkata',
}) {
  const match = classifyNormalizedMail(mail, context);

  if (match.disposition === 'IGNORE') {
    return {
      disposition: 'IGNORE',
      eventKind: match.eventKind,
      ruleKey: match.ruleKey,
      ruleVersion: 1,
      ruleState: 'SHADOW',
      autoCommitAllowed: false,
      rawTextPersisted: false,
    };
  }

  const ruleDef = rules.find((entry) => entry.ruleKey === match.ruleKey) || {
    ruleKey: match.ruleKey,
    version: 1,
    state: 'SHADOW',
    defaultState: 'SHADOW',
    decisionClass: 'REVIEW_FALLBACK',
    riskClass: 'IMPORTANT_DETECTION',
  };
  const resolvedState = disabledRuleKeys.has(ruleDef.ruleKey)
    ? 'DISABLED'
    : ruleDef.state || ruleDef.defaultState || 'SHADOW';

  const combinedText = `${mail.subjectText}\n${mail.bodyText}`;
  const deadlineText = combinedText.replace(PROMISED_UPDATE, '');
  const dateCandidate = [
    'INTERVIEW_INVITED',
    'INTERVIEW_RESCHEDULED',
    'ASSESSMENT_REQUESTED',
    'OFFER_RECEIVED',
    'RECRUITER_REPLY',
  ].includes(match.eventKind)
    ? extractDateCandidate(deadlineText, { defaultTimezone })
    : null;
  const requestHints = extractRequestHints(combinedText, match.eventKind, {
    isSent: mail.isSent,
    defaultTimezone,
  });
  const fields = extractFields(mail, combinedText);
  const canAutoCommit =
    resolvedState === 'ACTIVE' &&
    ruleDef.riskClass !== 'TERMINAL_REQUIRES_USER' &&
    !dateCandidate?.ambiguous &&
    match.eventKind !== 'UNKNOWN_RELEVANT';

  return {
    disposition: 'EVENT',
    messageId: mail.messageId,
    threadId: mail.threadId,
    occurredAt: mail.occurredAt,
    isSent: Boolean(mail.isSent),
    senderEmail: mail.senderEmail || null,
    channel: detectChannel(mail),
    eventKind: match.eventKind,
    ruleKey: ruleDef.ruleKey,
    ruleVersion: ruleDef.version || 1,
    ruleState: resolvedState,
    decisionClass: ruleDef.decisionClass,
    riskClass: ruleDef.riskClass,
    autoCommitAllowed: canAutoCommit,
    fields,
    dateCandidate,
    requestHints,
    rawTextPersisted: false,
  };
}
