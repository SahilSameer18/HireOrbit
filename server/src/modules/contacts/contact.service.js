import { normalizeCompany, normalizeUrl } from '../../shared/normalizers.js';
import { cursorCondition, pageResult } from '../../shared/pagination.js';
import { withOwnerTransaction } from '../../shared/transaction.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';

/** Build contact reads, creation, and explicit owner-safe application associations. */
export function createContactService({ db }) {
  /** Return one stable page of the owner's contacts, optionally searched by name or employer. */
  async function list({ userId, query }) {
    const filters = [{ userId }, cursorCondition(query.cursor)];

    if (query.search) {
      filters.push({ OR: [
        { name: { contains: query.search, mode: 'insensitive' } },
        { company: { contains: query.search, mode: 'insensitive' } },
      ] });
    }

    const rows = await db.prisma.contact.findMany({
      where: { AND: filters },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });

    return pageResult(rows, query.limit);
  }

  /** Create a contact with validated URL/email fields and an owner-scoped audit record. */
  async function create({ userId, input }) {
    const profileUrl = normalizeUrl(input.profileUrl);

    return withOwnerTransaction(db, userId, async (tx) => {
      const contact = await tx.contact.create({
        data: {
          ...input,
          userId,
          companyKey: normalizeCompany(input.company),
          profileUrl,
          email: input.email?.toLowerCase(),
        },
      });

      await tx.auditLog.create({
        data: {
          userId,
          entityType: 'CONTACT',
          entityId: contact.id,
          action: 'CONTACT_CREATED',
          expectedVersion: 1,
          afterDiff: { contactId: contact.id },
        },
      });

      return contact;
    });
  }

  /** Link only same-owner records; repeated linking is a no-op and competing edits require a fresh version. */
  async function link({ userId, applicationId, contactId, expectedVersion }) {
    return withOwnerTransaction(db, userId, async (tx) => {
      const application = await tx.application.findFirst({ where: { id: applicationId, userId } });
      const contact = await tx.contact.findFirst({ where: { id: contactId, userId } });

      if (!application || !contact) {
        throw new NotFoundError();
      }

      const existing = await tx.applicationContact.findFirst({ where: { userId, applicationId, contactId } });

      if (existing) {
        return { contact, duplicate: true, applicationVersion: application.version };
      }

      if (application.version !== expectedVersion || application.archivedAt) {
        throw new ConflictError('Application changed or was archived');
      }

      await tx.applicationContact.create({ data: { userId, applicationId, contactId } });

      const updated = await tx.application.update({
        where: { id_userId: { id: applicationId, userId } },
        data: { version: { increment: 1 } },
      });
      const audit = await tx.auditLog.create({
        data: {
          userId,
          entityType: 'APPLICATION',
          entityId: applicationId,
          action: 'CONTACT_LINKED',
          expectedVersion: updated.version,
          afterDiff: { contactId },
        },
      });

      await tx.applicationEvent.create({
        data: {
          userId,
          applicationId,
          eventType: 'CONTACT_LINKED',
          causalKey: `contact:${audit.id}`,
          occurredAt: new Date(),
          metadata: { contactId, auditId: audit.id },
        },
      });

      return { contact, duplicate: false, applicationVersion: updated.version };
    });
  }

  return { list, create, link };
}
