import { cursorCondition, pageResult } from '../../shared/pagination.js';
import { withOwnerTransaction } from '../../shared/transaction.js';
import { ConflictError, NotFoundError, ValidationError } from '../../utils/errors.js';
import { applyTaskChanges, publicTask } from '../tasks/task.service.js';
import { resolveCompanyAlias } from '../matching/matching.service.js';
import { prepareIdentity, snapshotApplication } from './application.service.js';

export const APPLICATION_SELECT = {
  id: true,
  company: true,
  roleTitle: true,
  jobUrl: true,
  externalJobId: true,
  externalJobNamespace: true,
  location: true,
  salaryText: true,
  stage: true,
  appliedAt: true,
  lastMeaningfulAt: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  archivedAt: true,
};

/** Build owner-scoped record APIs while reusing capture for application creation and lifecycle events. */
export function createApplicationService({ db, captureService }) {
  /** Page immutable creation positions so new inserts or metadata edits do not duplicate list rows. */
  async function list({ userId, query }) {
    const filters = [
      { userId, archivedAt: query.archived ? { not: null } : null },
      cursorCondition(query.cursor),
    ];

    if (query.stage) {
      filters.push({ stage: query.stage });
    }

    if (query.channel) {
      filters.push({ touchpoints: { some: { userId, channel: query.channel } } });
    }

    if (query.search) {
      filters.push({ OR: [
        { company: { contains: query.search, mode: 'insensitive' } },
        { roleTitle: { contains: query.search, mode: 'insensitive' } },
      ] });
    }

    const rows = await db.prisma.application.findMany({
      where: { AND: filters },
      select: APPLICATION_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });

    return pageResult(rows, query.limit);
  }

  /** Return a complete owner-scoped timeline and related records without exposing source envelopes. */
  async function detail({ userId, id }) {
    const application = await db.prisma.application.findFirst({
      where: { id, userId },
      select: {
        ...APPLICATION_SELECT,
        events: {
          orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true, eventType: true, occurredAt: true, recordedAt: true,
            previousStage: true, newStage: true, metadata: true,
            captureEvent: { select: { id: true, captureSource: true, evidenceClass: true } },
          },
        },
        touchpoints: { orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] },
        contacts: { include: { contact: true } },
        tasks: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });

    if (!application) {
      throw new NotFoundError();
    }

    application.tasks = application.tasks.map(publicTask);

    return application;
  }

  /** Create through the same validated, idempotent path used by quick capture. */
  async function create({ userId, envelope }) {
    return captureService.ingest({ userId, envelope });
  }

  /** Correct editable metadata with optimistic version checks, an audit snapshot, and timeline entry. */
  async function patch({ userId, id, changes }) {
    return withOwnerTransaction(db, userId, async (tx) => {
      const current = await tx.application.findFirst({ where: { id, userId } });

      if (!current) {
        throw new NotFoundError();
      }

      const { expectedVersion, ...fields } = changes;

      if (current.version !== expectedVersion) {
        throw new ConflictError('Application has changed');
      }

      let identity = prepareIdentity({ ...current, ...fields });

      if (fields.company !== undefined) {
        identity = await resolveCompanyAlias(tx, { userId, identity });
      }

      if (!identity.companyKey || !identity.roleKey) {
        throw new ValidationError('Company and role must contain meaningful text');
      }

      const application = await tx.application.update({
        where: { id_userId: { id, userId } },
        data: {
          ...fields,
          companyKey: fields.company !== undefined ? identity.companyKey : current.companyKey,
          roleKey: fields.roleTitle !== undefined ? identity.roleKey : current.roleKey,
          jobUrlKey: fields.jobUrl !== undefined ? identity.jobUrlKey : current.jobUrlKey,
          version: { increment: 1 },
        },
      });
      const audit = await tx.auditLog.create({
        data: {
          userId,
          entityType: 'APPLICATION',
          entityId: id,
          action: 'APPLICATION_EDITED',
          expectedVersion: application.version,
          beforeDiff: { application: snapshotApplication(current), tasks: [] },
          afterDiff: { application: snapshotApplication(application), tasks: [] },
        },
      });

      await tx.applicationEvent.create({
        data: {
          userId,
          applicationId: id,
          eventType: 'METADATA_CORRECTED',
          causalKey: `edit:${audit.id}`,
          occurredAt: new Date(),
          previousStage: current.stage,
          newStage: application.stage,
          metadata: { auditId: audit.id },
        },
      });

      return { application, auditId: audit.id };
    });
  }

  /** Archive without deleting evidence; cancel only open actions and notifications which remain unsent. */
  async function archive({ userId, id, expectedVersion }) {
    return withOwnerTransaction(db, userId, async (tx) => {
      const current = await tx.application.findFirst({ where: { id, userId } });

      if (!current) {
        throw new NotFoundError();
      }

      if (current.archivedAt) {
        return { application: current, duplicate: true };
      }

      if (current.version !== expectedVersion) {
        throw new ConflictError('Application has changed');
      }

      const tasks = await applyTaskChanges(tx, {
        userId,
        applicationId: id,
        event: { id: `archive:${id}:${expectedVersion}` },
        changes: { create: [], cancelIds: [], cancelTypes: [], cancelAll: true },
      });
      const now = new Date();
      const application = await tx.application.update({
        where: { id_userId: { id, userId } },
        data: { archivedAt: now, version: { increment: 1 } },
      });
      const audit = await tx.auditLog.create({
        data: {
          userId,
          entityType: 'APPLICATION',
          entityId: id,
          action: 'APPLICATION_ARCHIVED',
          expectedVersion: application.version,
          beforeDiff: { application: snapshotApplication(current), tasks: tasks.before },
          afterDiff: { application: snapshotApplication(application), tasks: tasks.after },
        },
      });

      await tx.applicationEvent.create({
        data: {
          userId,
          applicationId: id,
          eventType: 'ARCHIVED',
          causalKey: `archive:${audit.id}`,
          occurredAt: now,
          previousStage: current.stage,
          newStage: application.stage,
          metadata: { auditId: audit.id },
        },
      });

      return { application, auditId: audit.id, duplicate: false };
    });
  }

  /** Bind a manually recorded event to one owner-verified application and its expected version. */
  async function recordEvent({ userId, id, input }) {
    const { expectedVersion, ...event } = input;

    return captureService.ingest({
      userId,
      applicationId: id,
      expectedVersion,
      envelope: {
        schemaVersion: 1,
        captureSource: 'MANUAL',
        evidence: { type: 'USER_CONFIRMED' },
        ...event,
      },
    });
  }

  /** Record channel/contact evidence without implicitly treating an arbitrary touchpoint as a recruiter reply. */
  async function addTouchpoint({ userId, id, input }) {
    return recordEvent({
      userId,
      id,
      input: {
        expectedVersion: input.expectedVersion,
        captureId: input.captureId,
        kind: 'TOUCHPOINT_RECORDED',
        channel: input.channel,
        occurredAt: input.occurredAt,
        fields: {},
        touchpoint: {
          direction: input.direction,
          purpose: input.purpose,
          ...(input.contactId ? { contactId: input.contactId } : {}),
        },
      },
    });
  }

  /** Read touchpoint history only after verifying the application owner. */
  async function touchpoints({ userId, id }) {
    const application = await db.prisma.application.findFirst({ where: { id, userId }, select: { id: true } });

    if (!application) {
      throw new NotFoundError();
    }

    return db.prisma.touchpoint.findMany({
      where: { userId, applicationId: id },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    });
  }

  return { list, detail, create, patch, archive, recordEvent, addTouchpoint, touchpoints };
}
