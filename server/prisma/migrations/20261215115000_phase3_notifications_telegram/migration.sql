-- CreateEnum
CREATE TYPE "NotificationPriority" AS ENUM ('URGENT', 'NORMAL', 'LOW');

-- AlterEnum
ALTER TYPE "IntegrationKind" ADD VALUE 'TELEGRAM';

-- AlterEnum
ALTER TYPE "OutboxState" ADD VALUE 'DEAD_LETTER';

-- DropIndex
DROP INDEX "NotificationOutbox_state_nextAttemptAt_scheduledAt_idx";

-- AlterTable
ALTER TABLE "BotAction" ADD COLUMN     "bindingGeneration" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "outcomeCode" TEXT,
ADD COLUMN     "outcomeVersion" INTEGER;

-- AlterTable
ALTER TABLE "NotificationOutbox" ADD COLUMN     "bindingGeneration" INTEGER,
ADD COLUMN     "bindingId" TEXT,
ADD COLUMN     "fenceToken" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "priority" "NotificationPriority" NOT NULL DEFAULT 'NORMAL',
ADD COLUMN     "readAt" TIMESTAMP(3),
ADD COLUMN     "reviewItemId" TEXT,
ADD COLUMN     "reviewVersion" INTEGER;

-- AlterTable
ALTER TABLE "SchedulerHeartbeat" ADD COLUMN     "notificationsClaimed" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "notificationsFailed" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "notificationsSent" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "oldestNotificationDueSec" INTEGER;

-- CreateTable
CREATE TABLE "TelegramBinding" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "telegramUserId" TEXT NOT NULL,
    "chatId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "pairedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "blockedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramBinding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelegramPairingAttempt" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "supersededAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelegramPairingAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelegramUpdateReceipt" (
    "id" TEXT NOT NULL,
    "botKey" TEXT NOT NULL,
    "updateId" TEXT NOT NULL,
    "userId" TEXT,
    "disposition" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelegramUpdateReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TelegramBinding_connectionId_key" ON "TelegramBinding"("connectionId");

-- CreateIndex
CREATE INDEX "TelegramBinding_userId_isActive_idx" ON "TelegramBinding"("userId", "isActive");

-- CreateIndex
CREATE INDEX "TelegramBinding_chatId_isActive_idx" ON "TelegramBinding"("chatId", "isActive");

-- CreateIndex
CREATE INDEX "TelegramBinding_telegramUserId_isActive_idx" ON "TelegramBinding"("telegramUserId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramBinding_id_userId_key" ON "TelegramBinding"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramBinding_connectionId_userId_key" ON "TelegramBinding"("connectionId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramPairingAttempt_codeHash_key" ON "TelegramPairingAttempt"("codeHash");

-- CreateIndex
CREATE INDEX "TelegramPairingAttempt_userId_expiresAt_idx" ON "TelegramPairingAttempt"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "TelegramPairingAttempt_userId_consumedAt_supersededAt_idx" ON "TelegramPairingAttempt"("userId", "consumedAt", "supersededAt");

-- CreateIndex
CREATE INDEX "TelegramPairingAttempt_expiresAt_idx" ON "TelegramPairingAttempt"("expiresAt");

-- CreateIndex
CREATE INDEX "TelegramUpdateReceipt_expiresAt_idx" ON "TelegramUpdateReceipt"("expiresAt");

-- CreateIndex
CREATE INDEX "TelegramUpdateReceipt_userId_expiresAt_idx" ON "TelegramUpdateReceipt"("userId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramUpdateReceipt_botKey_updateId_key" ON "TelegramUpdateReceipt"("botKey", "updateId");

-- CreateIndex
CREATE INDEX "BotAction_userId_bindingId_expiresAt_idx" ON "BotAction"("userId", "bindingId", "expiresAt");

-- CreateIndex
CREATE INDEX "NotificationOutbox_state_priority_nextAttemptAt_scheduledAt_idx" ON "NotificationOutbox"("state", "priority", "nextAttemptAt", "scheduledAt");

-- CreateIndex
CREATE INDEX "NotificationOutbox_userId_channel_readAt_createdAt_idx" ON "NotificationOutbox"("userId", "channel", "readAt", "createdAt");

-- CreateIndex
CREATE INDEX "NotificationOutbox_leaseUntil_idx" ON "NotificationOutbox"("leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "ReviewItem_id_userId_key" ON "ReviewItem"("id", "userId");

-- AddForeignKey
ALTER TABLE "NotificationOutbox" ADD CONSTRAINT "NotificationOutbox_bindingId_userId_fkey" FOREIGN KEY ("bindingId", "userId") REFERENCES "TelegramBinding"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationOutbox" ADD CONSTRAINT "NotificationOutbox_reviewItemId_userId_fkey" FOREIGN KEY ("reviewItemId", "userId") REFERENCES "ReviewItem"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotAction" ADD CONSTRAINT "BotAction_bindingId_userId_fkey" FOREIGN KEY ("bindingId", "userId") REFERENCES "TelegramBinding"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramBinding" ADD CONSTRAINT "TelegramBinding_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramBinding" ADD CONSTRAINT "TelegramBinding_connectionId_userId_fkey" FOREIGN KEY ("connectionId", "userId") REFERENCES "IntegrationConnection"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramPairingAttempt" ADD CONSTRAINT "TelegramPairingAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramPairingAttempt" ADD CONSTRAINT "TelegramPairingAttempt_sessionId_userId_fkey" FOREIGN KEY ("sessionId", "userId") REFERENCES "Session"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramUpdateReceipt" ADD CONSTRAINT "TelegramUpdateReceipt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Enforce at most one active Telegram binding per owner, chatId, and telegramUserId.
CREATE UNIQUE INDEX "TelegramBinding_userId_active_key"
ON "TelegramBinding"("userId")
WHERE "isActive" = true;

CREATE UNIQUE INDEX "TelegramBinding_chatId_active_key"
ON "TelegramBinding"("chatId")
WHERE "isActive" = true;

CREATE UNIQUE INDEX "TelegramBinding_telegramUserId_active_key"
ON "TelegramBinding"("telegramUserId")
WHERE "isActive" = true;

-- Enforce at most one non-disconnected TELEGRAM connection per owner.
CREATE UNIQUE INDEX "IntegrationConnection_userId_telegram_active_key"
ON "IntegrationConnection"("userId")
WHERE "kind" = 'TELEGRAM' AND "status" <> 'DISCONNECTED';

-- Enforce Telegram outbox rows always bind to a concrete binding and generation.
ALTER TABLE "NotificationOutbox"
ADD CONSTRAINT "NotificationOutbox_telegram_binding_check"
CHECK ("channel" <> 'TELEGRAM' OR ("bindingId" IS NOT NULL AND "bindingGeneration" IS NOT NULL));
