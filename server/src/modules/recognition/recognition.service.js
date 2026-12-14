import { ConflictError, NotFoundError } from '../../utils/errors.js';
import { DEFAULT_RECOGNITION_RULES } from './recognition.rules.js';
import { parseGmailMessage } from './recognition.parser.js';

/**
 * Load versioned recognition rules and owner-level kill switches without leaking raw mail state.
 */
export function createRecognitionService({ db }) {
  /** Merge built-in versioned rules with persisted DB states and owner disable switches. */
  async function loadEffectiveRules({ userId }, tx = db.prisma) {
    const persistedRules = await tx.recognitionRule.findMany({
      where: {
        ownerScope: { in: ['SYSTEM', userId, `USER:${userId}`] },
      },
      orderBy: [{ version: 'desc' }],
    });

    const disabledPrefs = await tx.automationPreference.findMany({
      where: { userId, enabled: false },
      select: { ruleKey: true },
    });

    const disabledRuleKeys = new Set(disabledPrefs.map((pref) => pref.ruleKey));
    const byKey = new Map();

    for (const def of DEFAULT_RECOGNITION_RULES) {
      byKey.set(def.ruleKey, { ...def, state: def.defaultState });
    }

    for (const row of persistedRules) {
      const existing = byKey.get(row.ruleKey) || {};
      const preferUser = row.ownerScope !== 'SYSTEM';

      if (!byKey.has(row.ruleKey) || preferUser || row.version >= (existing.version || 0)) {
        byKey.set(row.ruleKey, {
          ...existing,
          ruleKey: row.ruleKey,
          version: row.version,
          eventKind: row.eventKind,
          state: row.state,
          qualityGateRef: row.qualityGateRef || null,
        });
      }
    }

    return {
      rules: Array.from(byKey.values()),
      disabledRuleKeys,
    };
  }

  /** Parse a transient normalized Gmail message under the authenticated owner's effective rules. */
  async function evaluateMessage({ userId, mail, context = {}, defaultTimezone = 'Asia/Kolkata' }) {
    const { rules, disabledRuleKeys } = await loadEffectiveRules({ userId });

    return parseGmailMessage({
      mail,
      context,
      rules,
      disabledRuleKeys,
      defaultTimezone,
    });
  }

  /** List effective merged recognition rules for inspection without exposing raw prompts or fixtures. */
  async function listRules({ userId }) {
    const { rules, disabledRuleKeys } = await loadEffectiveRules({ userId });

    return rules.map((rule) => ({
      ruleKey: rule.ruleKey,
      version: rule.version,
      eventKind: rule.eventKind,
      state: disabledRuleKeys.has(rule.ruleKey) ? 'DISABLED' : (rule.state || rule.defaultState || 'SHADOW'),
      ownerDisabled: disabledRuleKeys.has(rule.ruleKey),
      riskClass: rule.riskClass || 'IMPORTANT_DETECTION',
      qualityGateRef: rule.qualityGateRef || null,
    }));
  }

  /** Disable auto-commit for one rule key via this owner's AutomationPreference kill switch. */
  async function disableRule({ userId, ruleKey, expectedVersion = null }) {
    const { rules } = await loadEffectiveRules({ userId });
    const rule = rules.find((entry) => entry.ruleKey === ruleKey);

    if (!rule) {
      throw new NotFoundError('Recognition rule not found');
    }

    if (expectedVersion !== null && expectedVersion !== rule.version) {
      throw new ConflictError('Recognition rule version has changed');
    }

    await db.prisma.automationPreference.upsert({
      where: { userId_ruleKey: { userId, ruleKey } },
      create: {
        userId,
        ruleKey,
        enabled: false,
        config: { disabledAt: new Date().toISOString(), version: rule.version },
      },
      update: {
        enabled: false,
        config: { disabledAt: new Date().toISOString(), version: rule.version },
      },
    });

    return {
      ruleKey,
      version: rule.version,
      state: 'DISABLED',
      ownerDisabled: true,
    };
  }

  return {
    loadEffectiveRules,
    evaluateMessage,
    listRules,
    disableRule,
  };
}
