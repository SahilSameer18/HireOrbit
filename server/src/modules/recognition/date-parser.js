const MONTHS = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const AMBIGUOUS_TZ_ABBR = new Set([
  'IST',
  'CST',
  'EST',
  'PST',
  'MST',
  'EDT',
  'CDT',
  'PDT',
  'BST',
  'AST',
  'SST',
]);

/**
 * Format validated numeric year, month, and day as canonical YYYY-MM-DD.
 */
function formatCalendarDate(year, month, day) {
  const dt = new Date(Date.UTC(year, month - 1, day));

  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null;
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Parse 12-hour or 24-hour clock string into normalized 24h { hour, minute }.
 */
function parseClockTime(hourRaw, minuteRaw = '0', meridiem = '') {
  let hour = Number(hourRaw);
  const minute = Number(minuteRaw || 0);

  if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute < 0 || minute > 59) {
    return null;
  }

  const mer = String(meridiem || '').toUpperCase();

  if (mer && (hour < 1 || hour > 12)) {
    return null;
  }

  if (mer === 'PM' && hour < 12) {
    hour += 12;
  } else if (mer === 'AM' && hour === 12) {
    hour = 0;
  }

  if (hour < 0 || hour > 23) {
    return null;
  }

  return { hour, minute };
}

/**
 * Convert wall-clock date/time in an explicit IANA zone to a UTC ISO instant safely using Intl.
 */
function resolveIanaDateTime({ year, month, day, hour, minute, timeZone }) {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
    const candidates = new Set();

    // Offsets on both sides of a transition expose nonexistent and duplicated wall-clock times.
    for (const delta of [-36, 0, 36]) {
      const probe = guess + delta * 60 * 60 * 1000;
      const parts = Object.fromEntries(
        formatter.formatToParts(new Date(probe)).map((p) => [p.type, p.value]),
      );
      const represented = Date.UTC(
        Number(parts.year),
        Number(parts.month) - 1,
        Number(parts.day),
        Number(parts.hour) % 24,
        Number(parts.minute),
        Number(parts.second),
      );
      const candidate = guess - (represented - probe);
      const roundTrip = Object.fromEntries(
        formatter.formatToParts(new Date(candidate)).map((p) => [p.type, p.value]),
      );

      if (
        Number(roundTrip.year) === year &&
        Number(roundTrip.month) === month &&
        Number(roundTrip.day) === day &&
        Number(roundTrip.hour) % 24 === hour &&
        Number(roundTrip.minute) === minute
      ) {
        candidates.add(new Date(candidate).toISOString());
      }
    }

    return candidates.size === 1 ? [...candidates][0] : null;
  } catch {
    return null;
  }
}

/** Keep rejected or competing date evidence visible for confirmation without inventing a deadline. */
function ambiguousCandidate(reason, timezone) {
  return {
    precision: 'AMBIGUOUS_DATETIME',
    ambiguous: true,
    resolvedInstant: null,
    resolvedDate: null,
    timezone,
    ambiguityReason: reason,
  };
}

/**
 * Strip non-deadline noise (version strings, office-hour weekday ranges, URLs) before inspecting dates.
 */
function sanitizeTextForDateScan(text = '') {
  return text
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\b(?:v|version)\s*\d+(?:\.\d+){1,3}\b/gi, ' ')
    .replace(
      /\b(?:monday|mon|tuesday|tue|wednesday|wed|thursday|thu)\s*(?:to|through|-|–)\s*(?:friday|fri|saturday|sat)\b/gi,
      ' ',
    );
}

/**
 * Extract structured exact or intentionally-flagged ambiguous date/timing semantics without guessing deadlines.
 */
export function extractDateCandidate(text = '', { defaultTimezone = 'Asia/Kolkata' } = {}) {
  const cleaned = sanitizeTextForDateScan(text);

  if (!cleaned.trim()) {
    return null;
  }

  const dateTokens =
    cleaned.match(
      /\b\d{4}-\d{2}-\d{2}(?=T|\b)|\b\d{1,2}\s+(?:jan\w*|feb\w*|mar\w*|apr\w*|may|jun\w*|jul\w*|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*)\s+\d{4}\b|\b(?:jan\w*|feb\w*|mar\w*|apr\w*|may|jun\w*|jul\w*|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*)\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\b/gi,
    ) || [];

  if (new Set(dateTokens.map((token) => token.toLowerCase())).size > 1) {
    return ambiguousCandidate('MULTIPLE_DATES', defaultTimezone);
  }

  // 1. Explicit ISO 8601 instant with numeric offset or Z.
  const isoInstantMatch =
    /\b(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:?\d{2})\b/i.exec(cleaned);

  if (isoInstantMatch) {
    const instants =
      cleaned.match(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::?\d{2})?(?:Z|[+-]\d{2}:?\d{2})\b/gi) || [];

    if (new Set(instants).size > 1) {
      return ambiguousCandidate('MULTIPLE_TIMES', defaultTimezone);
    }
    const parsed = new Date(isoInstantMatch[0]);
    const [year, month, day] = isoInstantMatch[1].split('-').map(Number);
    const clock = parseClockTime(isoInstantMatch[2], isoInstantMatch[3]);

    const zone = isoInstantMatch[5].replace(':', '');
    const offsetHour = zone.toUpperCase() === 'Z' ? 0 : Number(zone.slice(1, 3));
    const offsetMinute = zone.toUpperCase() === 'Z' ? 0 : Number(zone.slice(3, 5));

    if (offsetHour > 14 || offsetMinute > 59 || (offsetHour === 14 && offsetMinute !== 0)) {
      return ambiguousCandidate('INVALID_TIMEZONE_OFFSET', defaultTimezone);
    }

    if (
      formatCalendarDate(year, month, day) &&
      clock &&
      Number(isoInstantMatch[4] || 0) <= 59 &&
      !Number.isNaN(parsed.getTime())
    ) {
      return {
        precision: 'EXACT_DATETIME',
        ambiguous: false,
        resolvedInstant: parsed.toISOString(),
        resolvedDate: isoInstantMatch[1],
        timezone: isoInstantMatch[5].toUpperCase() === 'Z' ? 'UTC' : defaultTimezone,
        ambiguityReason: null,
      };
    }

    return ambiguousCandidate('INVALID_DATETIME', defaultTimezone);
  }

  // 2. Named month date (e.g. "Dec 20, 2026" or "20 December 2026") optionally paired with time + timezone.
  const dmyMatch =
    /\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{4})\b/i.exec(
      cleaned,
    );
  const mdyMatch =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,)?\s+(\d{4})\b/i.exec(
      cleaned,
    );
  const isoDateMatch = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(cleaned);

  let calendarDate = null;
  let dateParts = null;

  if (dmyMatch) {
    const month = MONTHS[dmyMatch[2].toLowerCase()];
    const day = Number(dmyMatch[1]);
    const year = Number(dmyMatch[3]);
    calendarDate = formatCalendarDate(year, month, day);
    dateParts = { year, month, day };
  } else if (mdyMatch) {
    const month = MONTHS[mdyMatch[1].toLowerCase()];
    const day = Number(mdyMatch[2]);
    const year = Number(mdyMatch[3]);
    calendarDate = formatCalendarDate(year, month, day);
    dateParts = { year, month, day };
  } else if (isoDateMatch) {
    const year = Number(isoDateMatch[1]);
    const month = Number(isoDateMatch[2]);
    const day = Number(isoDateMatch[3]);
    calendarDate = formatCalendarDate(year, month, day);
    dateParts = { year, month, day };
  }

  const timeWithZoneMatch =
    /\b(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\s*(?:\(?([A-Za-z_]+(?:\/[A-Za-z_]+)+|(?:UTC|GMT)?[+-]\d{1,2}(?::?\d{2})?|UTC|GMT|[A-Z]{2,4})\)?)?/i.exec(
      cleaned,
    );
  const militaryTimeMatch = !timeWithZoneMatch
    ? /\b([01]?\d|2[0-3]):([0-5]\d)\s*((?:UTC|GMT)?[+-]\d{1,2}(?::?\d{2})?|UTC|GMT|[A-Za-z_]+(?:\/[A-Za-z_]+)+|[A-Z]{2,4})?\b/.exec(
        cleaned,
      )
    : null;
  const matchedTime = timeWithZoneMatch || militaryTimeMatch;
  const dateMatch = dmyMatch || mdyMatch || isoDateMatch;

  if (dateMatch && !calendarDate) {
    return ambiguousCandidate('INVALID_CALENDAR_DATE', defaultTimezone);
  }

  const clockText = cleaned.replace(/(?:UTC|GMT)?[+-]\d{1,2}:\d{2}\b/gi, '');
  const clockTokens =
    clockText.match(/\b\d{1,2}(?::?\d{2})?\s*(?:AM|PM)\b|\b\d{1,2}:\d{2}\b/gi) || [];

  if (new Set(clockTokens.map((token) => token.toUpperCase().replace(/\s/g, ''))).size > 1) {
    return ambiguousCandidate('MULTIPLE_TIMES', defaultTimezone);
  }

  if (calendarDate && dateParts && matchedTime) {
    const clock = timeWithZoneMatch
      ? parseClockTime(matchedTime[1], matchedTime[2], matchedTime[3])
      : parseClockTime(matchedTime[1], matchedTime[2], '');
    const zoneToken = timeWithZoneMatch ? matchedTime[4] : matchedTime[3];

    const left = Math.min(
      dateMatch.index + dateMatch[0].length,
      matchedTime.index + matchedTime[0].length,
    );
    const right = Math.max(dateMatch.index, matchedTime.index);

    if (/[.!?;\n]/.test(cleaned.slice(left, right)) || right - left > 100) {
      return ambiguousCandidate('UNRELATED_DATE_AND_TIME', defaultTimezone);
    }

    if (!clock) {
      return ambiguousCandidate('INVALID_CLOCK_TIME', defaultTimezone);
    }

    if (clock) {
      const candidateTime = `${String(clock.hour).padStart(2, '0')}:${String(clock.minute).padStart(2, '0')}`;

      if (
        zoneToken &&
        (zoneToken.toUpperCase() === 'UTC' ||
          /^(?:UTC|GMT)?(?:[+-]\d{1,2}(?::?\d{2})?)?$/i.test(zoneToken))
      ) {
        const tzUpper = zoneToken.toUpperCase();
        const offsetMatch = /^(?:UTC|GMT)?([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(tzUpper);
        const offsetMinutes = offsetMatch
          ? (offsetMatch[1] === '+' ? 1 : -1) *
            (Number(offsetMatch[2]) * 60 + Number(offsetMatch[3] || 0))
          : 0;

        if (
          offsetMatch &&
          (Number(offsetMatch[2]) > 14 ||
            Number(offsetMatch[3] || 0) > 59 ||
            (Number(offsetMatch[2]) === 14 && Number(offsetMatch[3] || 0) !== 0))
        ) {
          return ambiguousCandidate('INVALID_TIMEZONE_OFFSET', defaultTimezone);
        }
        const instant = new Date(
          Date.UTC(
            dateParts.year,
            dateParts.month - 1,
            dateParts.day,
            clock.hour,
            clock.minute,
            0,
          ) -
            offsetMinutes * 60_000,
        );

        return {
          precision: 'EXACT_DATETIME',
          ambiguous: false,
          resolvedInstant: instant.toISOString(),
          resolvedDate: calendarDate,
          timezone: tzUpper === 'UTC' ? 'UTC' : defaultTimezone,
          ambiguityReason: null,
        };
      }

      if (zoneToken && zoneToken.includes('/')) {
        const resolvedInstant = resolveIanaDateTime({
          ...dateParts,
          hour: clock.hour,
          minute: clock.minute,
          timeZone: zoneToken,
        });

        if (resolvedInstant) {
          return {
            precision: 'EXACT_DATETIME',
            ambiguous: false,
            resolvedInstant,
            resolvedDate: calendarDate,
            timezone: zoneToken,
            ambiguityReason: null,
          };
        }

        return ambiguousCandidate('AMBIGUOUS_OR_INVALID_LOCAL_TIME', defaultTimezone);
      }

      // Flag ambiguous timezone abbreviations (e.g. IST/CST/EST/PST without offset) or missing timezone (§8.3).
      const reason =
        zoneToken && AMBIGUOUS_TZ_ABBR.has(zoneToken.toUpperCase())
          ? 'AMBIGUOUS_TIMEZONE_ABBREVIATION'
          : 'TIMEZONE_MISSING';

      return {
        precision: 'AMBIGUOUS_DATETIME',
        ambiguous: true,
        resolvedInstant: null,
        resolvedDate: calendarDate,
        candidateTime,
        candidateZoneLabel: zoneToken || null,
        timezone: defaultTimezone,
        ambiguityReason: reason,
      };
    }
  }

  if (calendarDate) {
    return {
      precision: 'DATE_ONLY',
      ambiguous: false,
      resolvedInstant: null,
      resolvedDate: calendarDate,
      timezone: defaultTimezone,
      ambiguityReason: null,
    };
  }

  // 3. Relative/partial clues must remain flagged as ambiguous without inventing dates or UTC instants.
  const withinHoursMatch = /\bwithin\s+(\d{1,3})\s*(?:hours?|hrs?)\b/i.exec(cleaned);

  if (withinHoursMatch) {
    return {
      precision: 'RELATIVE_HOURS',
      ambiguous: true,
      resolvedInstant: null,
      resolvedDate: null,
      timezone: defaultTimezone,
      relativeHours: Number(withinHoursMatch[1]),
      ambiguityReason: 'RELATIVE_HOURS',
    };
  }

  const weekdayMatch =
    /\b(?:this|next|on|by)?\s*(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.exec(
      cleaned,
    );

  if (weekdayMatch) {
    return {
      precision: 'DAY_OF_WEEK_ONLY',
      ambiguous: true,
      resolvedInstant: null,
      resolvedDate: null,
      timezone: defaultTimezone,
      weekday: weekdayMatch[1].toUpperCase(),
      ambiguityReason: 'DAY_OF_WEEK_ONLY',
    };
  }

  if (/\b(tomorrow|today|by eod|end of day|next week)\b/i.test(cleaned)) {
    return {
      precision: 'RELATIVE_DAY',
      ambiguous: true,
      resolvedInstant: null,
      resolvedDate: null,
      timezone: defaultTimezone,
      ambiguityReason: 'RELATIVE_DAY_EXPRESSION',
    };
  }

  if (matchedTime) {
    return {
      precision: 'TIME_ONLY',
      ambiguous: true,
      resolvedInstant: null,
      resolvedDate: null,
      timezone: defaultTimezone,
      ambiguityReason: 'DATE_MISSING',
    };
  }

  return null;
}
