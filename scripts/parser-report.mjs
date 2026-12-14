import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractTransientMail } from '../server/src/modules/integrations/gmail/gmail.extractor.js';
import { parseGmailMessage } from '../server/src/modules/recognition/recognition.parser.js';
import { DEFAULT_RECOGNITION_RULES } from '../server/src/modules/recognition/recognition.rules.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_FIXTURE = path.join(ROOT_DIR, 'tests/fixtures/emails/gmail-holdout.json');

/** Load UTF-8 plaintext or HTML fixtures into the base64url structure Gmail returns. */
function hydrateRawMessage(rawMessage) {
  const clone = structuredClone(rawMessage);
  const parts = [clone.payload, ...(clone.payload?.parts || [])].filter(Boolean);

  for (const part of parts) {
    if (part.body?.text && !part.body.data) {
      part.body.data = Buffer.from(part.body.text, 'utf8').toString('base64url');
      delete part.body.text;
    }
  }

  return clone;
}

/** Load sanitized public holdout fixtures without persisting or logging raw mail content. */
function loadHoldoutFixtures(filePath = DEFAULT_FIXTURE) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw);
}

/** Evaluate deterministic recognition rules against labelled sanitized fixtures (§16.4 gates). */
export function evaluateHoldoutFixtures(fixtures) {
  const perRule = new Map();
  const failures = [];
  let dateChecks = 0;
  let dateCorrect = 0;
  let requestChecks = 0;
  let requestCorrect = 0;

  const touchMetric = (ruleKey) => {
    if (!perRule.has(ruleKey)) {
      perRule.set(ruleKey, { tp: 0, fp: 0, fn: 0, support: 0 });
    }
    return perRule.get(ruleKey);
  };

  for (const fixture of fixtures) {
    const mail = extractTransientMail(hydrateRawMessage(fixture.rawMessage));
    const shadowResult = parseGmailMessage({
      mail,
      context: fixture.context || {},
      rules: DEFAULT_RECOGNITION_RULES,
      defaultTimezone: 'Asia/Kolkata',
    });

    // §16.4 invariant: default SHADOW rules must never allow auto-commit.
    if (shadowResult.autoCommitAllowed !== false) {
      failures.push(`${fixture.id}: SHADOW default allowed autoCommitAllowed=true`);
    }

    if (shadowResult.rawTextPersisted !== false) {
      failures.push(`${fixture.id}: parser flagged rawTextPersisted !== false`);
    }

    const expectedRule = fixture.expectedRuleKey;
    const actualRule = shadowResult.ruleKey;
    touchMetric(expectedRule).support += 1;

    if (actualRule === expectedRule) {
      touchMetric(expectedRule).tp += 1;
    } else {
      touchMetric(expectedRule).fn += 1;
      touchMetric(actualRule).fp += 1;
      failures.push(`${fixture.id}: expected rule ${expectedRule} (${fixture.expectedEventKind}), got ${actualRule} (${shadowResult.eventKind})`);
    }

    if (fixture.expectedEventKind && shadowResult.eventKind !== fixture.expectedEventKind) {
      failures.push(`${fixture.id}: expected eventKind ${fixture.expectedEventKind}, got ${shadowResult.eventKind}`);
    }

    if (fixture.expectedDisposition && shadowResult.disposition !== fixture.expectedDisposition) {
      failures.push(`${fixture.id}: expected disposition ${fixture.expectedDisposition}, got ${shadowResult.disposition}`);
    }

    if (fixture.expectedChannel && shadowResult.channel !== fixture.expectedChannel) {
      failures.push(`${fixture.id}: expected channel ${fixture.expectedChannel}, got ${shadowResult.channel}`);
    }

    if (typeof fixture.expectedAmbiguousDate === 'boolean' && shadowResult.disposition === 'EVENT') {
      dateChecks += 1;
      const actualAmbiguous = Boolean(shadowResult.dateCandidate?.ambiguous);
      const kindMatches = !fixture.expectedDateKind || shadowResult.dateCandidate?.precision === fixture.expectedDateKind;
      const promiseMatches =
        !fixture.expectedPromisedDate || shadowResult.requestHints?.promisedDate === fixture.expectedPromisedDate;
      const instantMatches = !Object.hasOwn(fixture, 'expectedResolvedInstant') ||
        (shadowResult.dateCandidate?.resolvedInstant || null) === fixture.expectedResolvedInstant;
      const calendarMatches = !Object.hasOwn(fixture, 'expectedResolvedDate') ||
        (shadowResult.dateCandidate?.resolvedDate || null) === fixture.expectedResolvedDate;
      const hasExactLabels = fixture.expectedDateKind !== 'EXACT_DATETIME' ||
        (Object.hasOwn(fixture, 'expectedResolvedInstant') && Object.hasOwn(fixture, 'expectedResolvedDate'));

      if (actualAmbiguous === fixture.expectedAmbiguousDate && kindMatches && promiseMatches && instantMatches && calendarMatches && hasExactLabels) {
        dateCorrect += 1;
      } else {
        failures.push(`${fixture.id}: date mismatch (ambiguous=${actualAmbiguous}, precision=${shadowResult.dateCandidate?.precision}, promised=${shadowResult.requestHints?.promisedDate})`);
      }
    }

    if (Array.isArray(fixture.expectedRequests) && shadowResult.disposition === 'EVENT') {
      requestChecks += 1;
      const actualKeys = (shadowResult.requestHints?.requests || []).map((r) => r.requestKey).sort();
      const expectedKeys = [...fixture.expectedRequests].sort();

      if (JSON.stringify(actualKeys) === JSON.stringify(expectedKeys)) {
        requestCorrect += 1;
      } else {
        failures.push(`${fixture.id}: request keys mismatch expected=${JSON.stringify(expectedKeys)} got=${JSON.stringify(actualKeys)}`);
      }
    }

    if (Array.isArray(fixture.expectedResolvedKeys) && shadowResult.disposition === 'EVENT') {
      requestChecks += 1;
      const actualResolved = (shadowResult.requestHints?.resolvedKeys || []).sort();
      const expectedResolved = [...fixture.expectedResolvedKeys].sort();

      if (JSON.stringify(actualResolved) === JSON.stringify(expectedResolved)) {
        requestCorrect += 1;
      } else {
        failures.push(`${fixture.id}: resolved keys mismatch expected=${JSON.stringify(expectedResolved)} got=${JSON.stringify(actualResolved)}`);
      }
    }

    if (typeof fixture.expectedNoFollowUp === 'boolean') {
      if (Boolean(shadowResult.requestHints?.noFollowUpRequested) !== fixture.expectedNoFollowUp) {
        failures.push(`${fixture.id}: noFollowUpRequested mismatch`);
      }
    }

    // Verify ACTIVE promotion keeps ambiguous dates, terminal signals, and UNKNOWN_RELEVANT in review,
    // and verify owner kill switch forces DISABLED state.
    const activeRules = DEFAULT_RECOGNITION_RULES.map((rule) => ({ ...rule, state: 'ACTIVE' }));
    const activeResult = parseGmailMessage({ mail, context: fixture.context || {}, rules: activeRules });
    if (
      (activeResult.dateCandidate?.ambiguous ||
        activeResult.riskClass === 'TERMINAL_REQUIRES_USER' ||
        activeResult.eventKind === 'UNKNOWN_RELEVANT') &&
      activeResult.autoCommitAllowed
    ) {
      failures.push(`${fixture.id}: safety gate breached under ACTIVE state`);
    }

    const disabledResult = parseGmailMessage({
      mail,
      context: fixture.context || {},
      rules: activeRules,
      disabledRuleKeys: new Set([actualRule]),
    });
    if (disabledResult.autoCommitAllowed !== false) {
      failures.push(`${fixture.id}: kill switch failed to block auto-commit`);
    }
  }

  return {
    totalFixtures: fixtures.length,
    perRule: [...perRule.entries()].map(([ruleKey, stats]) => ({
      ruleKey,
      support: stats.support,
      tp: stats.tp,
      fp: stats.fp,
      fn: stats.fn,
      precision: stats.tp + stats.fp ? Number((stats.tp / (stats.tp + stats.fp)).toFixed(3)) : 1,
      recall: stats.tp + stats.fn ? Number((stats.tp / (stats.tp + stats.fn)).toFixed(3)) : 1,
    })),
    dateAccuracy: dateChecks ? Number((dateCorrect / dateChecks).toFixed(3)) : 1,
    requestAccuracy: requestChecks ? Number((requestCorrect / requestChecks).toFixed(3)) : 1,
    failures,
  };
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isCli) {
  const fixtures = loadHoldoutFixtures();
  const report = evaluateHoldoutFixtures(fixtures);

  console.log(`\n=== PARSER HOLDOUT EVALUATION (${report.totalFixtures} sanitized fixtures, zero raw mail retained) ===`);
  console.log('Rule Key                      Support  TP   FP   FN   Prec    Rec     Default State');
  console.log('------------------------------------------------------------------------------------');

  for (const row of report.perRule.sort((a, b) => a.ruleKey.localeCompare(b.ruleKey))) {
    const def = DEFAULT_RECOGNITION_RULES.find((r) => r.ruleKey === row.ruleKey);
    const defaultState = def?.defaultState || 'IGNORE';
    console.log(
      `${row.ruleKey.padEnd(29)} ${String(row.support).padStart(7)} ${String(row.tp).padStart(3)} ${String(row.fp).padStart(4)} ${String(row.fn).padStart(4)}   ${row.precision.toFixed(3)}   ${row.recall.toFixed(3)}   ${defaultState}`,
    );
  }

  console.log('------------------------------------------------------------------------------------');
  console.log(`Date-gate accuracy:    ${(report.dateAccuracy * 100).toFixed(1)}%`);
  console.log(`Request-hint accuracy: ${(report.requestAccuracy * 100).toFixed(1)}%`);
  console.log(`Safety / §16.4 issues: ${report.failures.length}`);

  if (report.failures.length > 0) {
    console.error('\nHoldout evaluation failures:');
    for (const failure of report.failures) {
      console.error(` - ${failure}`);
    }
    process.exitCode = 1;
  }
}
