-- CreateEnum
CREATE TYPE "CaptureSource" AS ENUM ('EXTENSION', 'GMAIL', 'PWA_SHARE', 'QUICK_CAPTURE', 'TELEGRAM', 'CSV', 'CALENDAR', 'FORWARD', 'MANUAL');

-- CreateEnum
CREATE TYPE "InteractionChannel" AS ENUM ('LINKEDIN', 'NAUKRI', 'WELLFOUND', 'INTERNSHALA', 'INSTAHYRE', 'CUTSHORT', 'CAREERS_PAGE', 'COLD_EMAIL', 'WHATSAPP', 'TELEGRAM', 'REFERRAL', 'PHONE', 'OTHER', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "TouchpointDirection" AS ENUM ('OUTBOUND', 'INBOUND', 'INTERNAL');

-- CreateEnum
CREATE TYPE "TouchpointPurpose" AS ENUM ('DISCOVERED', 'SUBMITTED', 'OUTREACH', 'FOLLOWUP', 'REPLY', 'SCREENING', 'ASSESSMENT', 'INTERVIEW', 'DOCUMENTS', 'OFFER', 'REJECTION', 'OTHER');

-- CreateEnum
CREATE TYPE "ApplicationStage" AS ENUM ('SAVED', 'OUTREACH_SENT', 'APPLIED', 'IN_CONTACT', 'SCREENING', 'ASSESSMENT', 'INTERVIEW', 'OFFER', 'ACCEPTED', 'JOINED', 'REJECTED', 'WITHDRAWN', 'CLOSED');

-- CreateEnum
CREATE TYPE "CaptureEventState" AS ENUM ('RECEIVED', 'COMMITTED', 'NEEDS_REVIEW', 'IGNORED', 'FAILED');

-- CreateEnum
CREATE TYPE "EvidenceClass" AS ENUM ('USER_CONFIRMED', 'SUPPORTED_CONFIRMATION', 'KNOWN_THREAD', 'CANDIDATE_MATCH', 'WEAK_MATCH', 'RULE_EXTRACTED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "ReviewState" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "ReviewPriority" AS ENUM ('URGENT', 'NORMAL', 'LOW');

-- CreateEnum
CREATE TYPE "ActionTaskType" AS ENUM ('COLD_FOLLOWUP', 'PORTAL_CHECKIN', 'POST_INTERVIEW_FOLLOWUP', 'REPLY_REQUIRED', 'ASSESSMENT_DEADLINE', 'INTERVIEW', 'OFFER_DEADLINE', 'CONFIRM_DETAILS', 'RECONNECT_SOURCE');

-- CreateEnum
CREATE TYPE "ActionTaskState" AS ENUM ('OPEN', 'DONE', 'CANCELLED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "JobState" AS ENUM ('PENDING', 'LEASED', 'SUCCEEDED', 'FAILED', 'DEAD_LETTER', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OutboxState" AS ENUM ('QUEUED', 'SENDING', 'ACCEPTED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('TELEGRAM', 'IN_APP', 'EXTENSION', 'WEB_PUSH');

-- CreateEnum
CREATE TYPE "ContactKind" AS ENUM ('RECRUITER', 'HIRING_MANAGER', 'REFERRAL', 'COORDINATOR', 'OTHER');

-- CreateEnum
CREATE TYPE "SourceCapability" AS ENUM ('AUTOMATIC_VALIDATED', 'ASSISTED', 'UNSUPPORTED', 'DISABLED');

-- CreateEnum
CREATE TYPE "SourceHealth" AS ENUM ('HEALTHY', 'STALE', 'DISCONNECTED', 'DEGRADED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "CoverageGapState" AS ENUM ('OPEN', 'RESOLVED', 'ACKNOWLEDGED');

-- CreateEnum
CREATE TYPE "RuleState" AS ENUM ('DRAFT', 'SHADOW', 'ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "RequestKind" AS ENUM ('REPLY_REQUIRED', 'DOCUMENT_REQUIRED', 'ASSESSMENT_REQUIRED', 'INTERVIEW_CONFIRMATION');

-- CreateEnum
CREATE TYPE "BotActionType" AS ENUM ('CONFIRM_CAPTURE', 'IGNORE_CAPTURE', 'MARK_TASK_DONE', 'SNOZE_TASK', 'MARK_SENT', 'SKIP_TASK');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invite" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "allowedEmail" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Invite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Application" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "companyKey" TEXT NOT NULL,
    "roleTitle" TEXT NOT NULL,
    "roleKey" TEXT NOT NULL,
    "jobUrl" TEXT,
    "jobUrlKey" TEXT,
    "externalJobId" TEXT,
    "externalJobNamespace" TEXT,
    "location" TEXT,
    "salaryText" TEXT,
    "stage" "ApplicationStage" NOT NULL DEFAULT 'APPLIED',
    "appliedAt" TIMESTAMP(3),
    "lastMeaningfulAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "Application_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Contact" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "company" TEXT,
    "companyKey" TEXT,
    "role" TEXT,
    "email" TEXT,
    "profileUrl" TEXT,
    "kind" "ContactKind" NOT NULL DEFAULT 'RECRUITER',
    "noFollowUp" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationContact" (
    "userId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApplicationContact_pkey" PRIMARY KEY ("applicationId","contactId")
);

-- CreateTable
CREATE TABLE "CaptureEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "connectionId" TEXT,
    "captureId" TEXT NOT NULL,
    "captureSource" "CaptureSource" NOT NULL,
    "channel" "InteractionChannel" NOT NULL,
    "externalEventId" TEXT,
    "externalThreadId" TEXT,
    "kind" TEXT NOT NULL,
    "normalizedFields" JSONB NOT NULL,
    "evidenceClass" "EvidenceClass" NOT NULL,
    "ruleVersion" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "state" "CaptureEventState" NOT NULL DEFAULT 'RECEIVED',

    CONSTRAINT "CaptureEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SourceReceipt" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "externalEventKey" TEXT NOT NULL,
    "disposition" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiryAt" TIMESTAMP(3),

    CONSTRAINT "SourceReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Touchpoint" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "captureEventId" TEXT,
    "contactId" TEXT,
    "channel" "InteractionChannel" NOT NULL,
    "direction" "TouchpointDirection" NOT NULL,
    "purpose" "TouchpointPurpose" NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Touchpoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "captureEventId" TEXT,
    "eventType" TEXT NOT NULL,
    "causalKey" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "previousStage" "ApplicationStage",
    "newStage" "ApplicationStage",

    CONSTRAINT "ApplicationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyAlias" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "aliasKey" TEXT NOT NULL,
    "confirmedCompanyKey" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyAlias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "captureEventId" TEXT NOT NULL,
    "candidates" JSONB NOT NULL DEFAULT '[]',
    "proposedChanges" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "priority" "ReviewPriority" NOT NULL DEFAULT 'NORMAL',
    "state" "ReviewState" NOT NULL DEFAULT 'PENDING',
    "version" INTEGER NOT NULL DEFAULT 1,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReviewItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActionTask" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "applicationId" TEXT,
    "contactId" TEXT,
    "type" "ActionTaskType" NOT NULL,
    "logicalKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3),
    "dueDate" DATE,
    "remindAt" TIMESTAMP(3),
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "state" "ActionTaskState" NOT NULL DEFAULT 'OPEN',
    "generation" INTEGER NOT NULL DEFAULT 1,
    "originEventId" TEXT,
    "policyKey" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActionTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationOutbox" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "taskId" TEXT,
    "generation" INTEGER NOT NULL DEFAULT 1,
    "type" TEXT NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "dedupKey" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "state" "OutboxState" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "leaseUntil" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "providerMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationOutbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Job" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "userId" TEXT,
    "connectionId" TEXT,
    "payloadIds" JSONB NOT NULL DEFAULT '{}',
    "dedupKey" TEXT,
    "state" "JobState" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "runAfter" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMP(3),
    "fenceToken" INTEGER NOT NULL DEFAULT 0,
    "lastErrorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Job_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoverageGap" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "connectionId" TEXT,
    "capability" "SourceCapability" NOT NULL,
    "observedFrom" TIMESTAMP(3) NOT NULL,
    "observedUntil" TIMESTAMP(3),
    "reason" TEXT NOT NULL,
    "state" "CoverageGapState" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoverageGap_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecognitionRule" (
    "id" TEXT NOT NULL,
    "ownerScope" TEXT NOT NULL DEFAULT 'SYSTEM',
    "ruleKey" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "eventKind" TEXT NOT NULL,
    "validatedConfig" JSONB NOT NULL,
    "state" "RuleState" NOT NULL DEFAULT 'SHADOW',
    "qualityGateRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecognitionRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotAction" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "bindingId" TEXT NOT NULL,
    "actionType" "BotActionType" NOT NULL,
    "targetId" TEXT NOT NULL,
    "expectedVersion" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BotAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "beforeDiff" JSONB NOT NULL DEFAULT '{}',
    "afterDiff" JSONB NOT NULL DEFAULT '{}',
    "expectedVersion" INTEGER NOT NULL,
    "revertedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Invite_tokenHash_key" ON "Invite"("tokenHash");

-- CreateIndex
CREATE INDEX "Invite_allowedEmail_idx" ON "Invite"("allowedEmail");

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");

-- CreateIndex
CREATE INDEX "Session_userId_expiresAt_idx" ON "Session"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "Application_userId_stage_archivedAt_idx" ON "Application"("userId", "stage", "archivedAt");

-- CreateIndex
CREATE INDEX "Application_userId_companyKey_idx" ON "Application"("userId", "companyKey");

-- CreateIndex
CREATE INDEX "Application_userId_jobUrlKey_idx" ON "Application"("userId", "jobUrlKey");

-- CreateIndex
CREATE INDEX "Application_userId_externalJobNamespace_externalJobId_idx" ON "Application"("userId", "externalJobNamespace", "externalJobId");

-- CreateIndex
CREATE UNIQUE INDEX "Application_id_userId_key" ON "Application"("id", "userId");

-- CreateIndex
CREATE INDEX "Contact_userId_companyKey_idx" ON "Contact"("userId", "companyKey");

-- CreateIndex
CREATE UNIQUE INDEX "Contact_id_userId_key" ON "Contact"("id", "userId");

-- CreateIndex
CREATE INDEX "ApplicationContact_userId_contactId_idx" ON "ApplicationContact"("userId", "contactId");

-- CreateIndex
CREATE INDEX "CaptureEvent_userId_state_receivedAt_idx" ON "CaptureEvent"("userId", "state", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CaptureEvent_id_userId_key" ON "CaptureEvent"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "CaptureEvent_userId_captureId_key" ON "CaptureEvent"("userId", "captureId");

-- CreateIndex
CREATE INDEX "SourceReceipt_userId_expiryAt_idx" ON "SourceReceipt"("userId", "expiryAt");

-- CreateIndex
CREATE UNIQUE INDEX "SourceReceipt_userId_sourceKey_externalEventKey_key" ON "SourceReceipt"("userId", "sourceKey", "externalEventKey");

-- CreateIndex
CREATE INDEX "Touchpoint_userId_applicationId_occurredAt_idx" ON "Touchpoint"("userId", "applicationId", "occurredAt");

-- CreateIndex
CREATE INDEX "ApplicationEvent_userId_applicationId_occurredAt_idx" ON "ApplicationEvent"("userId", "applicationId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationEvent_userId_applicationId_causalKey_key" ON "ApplicationEvent"("userId", "applicationId", "causalKey");

-- CreateIndex
CREATE UNIQUE INDEX "CompanyAlias_userId_aliasKey_key" ON "CompanyAlias"("userId", "aliasKey");

-- CreateIndex
CREATE INDEX "ReviewItem_userId_state_priority_createdAt_idx" ON "ReviewItem"("userId", "state", "priority", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ReviewItem_captureEventId_userId_key" ON "ReviewItem"("captureEventId", "userId");

-- CreateIndex
CREATE INDEX "ActionTask_userId_state_dueAt_idx" ON "ActionTask"("userId", "state", "dueAt");

-- CreateIndex
CREATE INDEX "ActionTask_userId_state_dueDate_idx" ON "ActionTask"("userId", "state", "dueDate");

-- CreateIndex
CREATE UNIQUE INDEX "ActionTask_id_userId_key" ON "ActionTask"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ActionTask_userId_logicalKey_generation_key" ON "ActionTask"("userId", "logicalKey", "generation");

-- CreateIndex
CREATE INDEX "NotificationOutbox_state_nextAttemptAt_scheduledAt_idx" ON "NotificationOutbox"("state", "nextAttemptAt", "scheduledAt");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationOutbox_userId_dedupKey_key" ON "NotificationOutbox"("userId", "dedupKey");

-- CreateIndex
CREATE UNIQUE INDEX "Job_dedupKey_key" ON "Job"("dedupKey");

-- CreateIndex
CREATE INDEX "Job_state_runAfter_leaseUntil_idx" ON "Job"("state", "runAfter", "leaseUntil");

-- CreateIndex
CREATE INDEX "CoverageGap_userId_sourceKey_state_idx" ON "CoverageGap"("userId", "sourceKey", "state");

-- CreateIndex
CREATE UNIQUE INDEX "RecognitionRule_ownerScope_ruleKey_version_key" ON "RecognitionRule"("ownerScope", "ruleKey", "version");

-- CreateIndex
CREATE INDEX "BotAction_userId_expiresAt_idx" ON "BotAction"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "AuditLog_userId_createdAt_idx" ON "AuditLog"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_userId_entityType_entityId_idx" ON "AuditLog"("userId", "entityType", "entityId");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contact" ADD CONSTRAINT "Contact_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationContact" ADD CONSTRAINT "ApplicationContact_applicationId_userId_fkey" FOREIGN KEY ("applicationId", "userId") REFERENCES "Application"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationContact" ADD CONSTRAINT "ApplicationContact_contactId_userId_fkey" FOREIGN KEY ("contactId", "userId") REFERENCES "Contact"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaptureEvent" ADD CONSTRAINT "CaptureEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SourceReceipt" ADD CONSTRAINT "SourceReceipt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Touchpoint" ADD CONSTRAINT "Touchpoint_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Touchpoint" ADD CONSTRAINT "Touchpoint_applicationId_userId_fkey" FOREIGN KEY ("applicationId", "userId") REFERENCES "Application"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Touchpoint" ADD CONSTRAINT "Touchpoint_captureEventId_userId_fkey" FOREIGN KEY ("captureEventId", "userId") REFERENCES "CaptureEvent"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Touchpoint" ADD CONSTRAINT "Touchpoint_contactId_userId_fkey" FOREIGN KEY ("contactId", "userId") REFERENCES "Contact"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationEvent" ADD CONSTRAINT "ApplicationEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationEvent" ADD CONSTRAINT "ApplicationEvent_applicationId_userId_fkey" FOREIGN KEY ("applicationId", "userId") REFERENCES "Application"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationEvent" ADD CONSTRAINT "ApplicationEvent_captureEventId_userId_fkey" FOREIGN KEY ("captureEventId", "userId") REFERENCES "CaptureEvent"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyAlias" ADD CONSTRAINT "CompanyAlias_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewItem" ADD CONSTRAINT "ReviewItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewItem" ADD CONSTRAINT "ReviewItem_captureEventId_userId_fkey" FOREIGN KEY ("captureEventId", "userId") REFERENCES "CaptureEvent"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionTask" ADD CONSTRAINT "ActionTask_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionTask" ADD CONSTRAINT "ActionTask_applicationId_userId_fkey" FOREIGN KEY ("applicationId", "userId") REFERENCES "Application"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionTask" ADD CONSTRAINT "ActionTask_contactId_userId_fkey" FOREIGN KEY ("contactId", "userId") REFERENCES "Contact"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationOutbox" ADD CONSTRAINT "NotificationOutbox_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationOutbox" ADD CONSTRAINT "NotificationOutbox_taskId_userId_fkey" FOREIGN KEY ("taskId", "userId") REFERENCES "ActionTask"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoverageGap" ADD CONSTRAINT "CoverageGap_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotAction" ADD CONSTRAINT "BotAction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Partial unique index for provider event idempotency (§9.1)
CREATE UNIQUE INDEX "CaptureEvent_userId_connectionId_externalEventId_key"
ON "CaptureEvent"("userId", "connectionId", "externalEventId")
WHERE "connectionId" IS NOT NULL AND "externalEventId" IS NOT NULL;
