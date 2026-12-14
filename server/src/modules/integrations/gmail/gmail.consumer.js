import { extractTransientMail } from './gmail.extractor.js';

/**
 * Connect Gmail sync messages to transient recognition parsing and transactional conversation ingestion.
 */
export function createGmailCaptureConsumer({ db, recognitionService, conversationService }) {
  /** Parse one raw Gmail message in memory and commit or review via conversation/capture bridge. */
  return async function consumeGmailMessage({
    userId,
    connectionId,
    messageId,
    rawMessage,
    verifyFenceInTx,
    now,
  }) {
    const mail = extractTransientMail(rawMessage);
    const owner = await db.prisma.user.findUnique({
      where: { id: userId },
      select: { timezone: true },
    });

    const knownConversation = mail.threadId
      ? await db.prisma.conversation.findUnique({
          where: {
            userId_connectionId_externalThreadId: {
              userId,
              connectionId,
              externalThreadId: mail.threadId,
            },
          },
          select: { id: true },
        })
      : null;

    const approvedContact = mail.senderEmail
      ? await db.prisma.contact.findFirst({
          where: { userId, email: mail.senderEmail },
          select: { id: true },
        })
      : null;

    const parsed = await recognitionService.evaluateMessage({
      userId,
      mail,
      context: {
        knownThread: Boolean(knownConversation),
        approvedContact: Boolean(approvedContact),
      },
      defaultTimezone: owner?.timezone || 'Asia/Kolkata',
    });

    const outcome = await conversationService.ingestParsedGmailMessage({
      userId,
      connectionId,
      messageId: mail.messageId || messageId,
      threadId: mail.threadId,
      parsed,
      verifyFence: verifyFenceInTx,
      now,
    });

    return { disposition: outcome.disposition };
  };
}
