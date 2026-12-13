import { matchCandidates } from './matching.policy.js';

const CANDIDATE_LIMIT = 50;

/** Apply only a company alias confirmed by this owner, retaining the captured display fields. */
export async function resolveCompanyAlias(tx, { userId, identity }) {
  if (!identity.companyKey) {
    return identity;
  }

  const alias = await tx.companyAlias.findUnique({
    where: { userId_aliasKey: { userId, aliasKey: identity.companyKey } },
  });

  return { ...identity, companyKey: alias?.confirmedCompanyKey || identity.companyKey };
}

/** Read bounded owner-scoped candidates and aliases using the caller's transaction client. */
export function createMatchingService() {
  /** Find compatible openings without confusing provider-event identity with application identity. */
  async function findMatch(tx, { userId, incoming }) {
    const identity = await resolveCompanyAlias(tx, { userId, identity: incoming });
    const companyKey = identity.companyKey;
    const conditions = [];

    if (companyKey) {
      conditions.push({ companyKey });
    }

    if (incoming.jobUrlKey) {
      conditions.push({ jobUrlKey: incoming.jobUrlKey });
    }

    if (incoming.externalJobId && incoming.externalJobNamespace) {
      conditions.push({
        externalJobId: incoming.externalJobId,
        externalJobNamespace: incoming.externalJobNamespace,
      });
    }

    let candidates = [];

    if (conditions.length > 0) {
      candidates = await tx.application.findMany({
        where: { userId, OR: conditions },
        orderBy: { id: 'asc' },
        take: CANDIDATE_LIMIT + 1,
      });
    }

    const result = matchCandidates({
      userId,
      incoming: identity,
      candidates: candidates.slice(0, CANDIDATE_LIMIT),
      overflow: candidates.length > CANDIDATE_LIMIT,
    });

    return { ...result, identity };
  }

  return { findMatch };
}
