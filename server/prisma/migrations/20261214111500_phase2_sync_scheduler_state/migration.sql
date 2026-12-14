-- AlterTable
ALTER TABLE "GmailConnection" ADD COLUMN     "syncCursorMeta" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "SchedulerHeartbeat" (
    "key" TEXT NOT NULL,
    "lastTickAt" TIMESTAMP(3),
    "lastSuccessAt" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "jobsClaimed" INTEGER NOT NULL DEFAULT 0,
    "jobsSucceeded" INTEGER NOT NULL DEFAULT 0,
    "jobsFailed" INTEGER NOT NULL DEFAULT 0,
    "oldestDueAgeSec" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SchedulerHeartbeat_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "SchedulerNonce" (
    "nonce" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SchedulerNonce_pkey" PRIMARY KEY ("nonce")
);

-- CreateIndex
CREATE INDEX "SchedulerNonce_expiresAt_idx" ON "SchedulerNonce"("expiresAt");

