-- CreateEnum
CREATE TYPE "IntegrationKind" AS ENUM ('GMAIL');

-- CreateEnum
CREATE TYPE "IntegrationStatus" AS ENUM ('CONNECTED', 'EXPIRED', 'REVOKED', 'DISCONNECTED', 'ERROR');

-- CreateEnum
CREATE TYPE "RemoteRevokeStatus" AS ENUM ('NOT_APPLICABLE', 'REVOKED', 'FAILED');

-- CreateEnum
CREATE TYPE "ThreadAssociationState" AS ENUM ('CANDIDATE', 'CONFIRMED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ConversationRequestState" AS ENUM ('OPEN', 'RESOLVED', 'CANCELLED');

-- AlterTable
ALTER TABLE "ActionTask" ADD COLUMN     "conversationRequestId" TEXT;

-- CreateTable
CREATE TABLE "IntegrationConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "IntegrationKind" NOT NULL,
    "externalAccountKey" TEXT NOT NULL,
    "status" "IntegrationStatus" NOT NULL DEFAULT 'CONNECTED',
    "generation" INTEGER NOT NULL DEFAULT 1,
    "lastAttemptAt" TIMESTAMP(3),
    "lastSuccessAt" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "coverageStart" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "disconnectedAt" TIMESTAMP(3),
    "remoteRevokeStatus" "RemoteRevokeStatus" NOT NULL DEFAULT 'NOT_APPLICABLE',
    "remoteRevokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IntegrationConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GmailConnection" (
    "connectionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "encryptedRefreshToken" TEXT,
    "keyVersion" INTEGER NOT NULL DEFAULT 1,
    "historyId" TEXT,
    "watchExpiresAt" TIMESTAMP(3),
    "syncGeneration" INTEGER NOT NULL DEFAULT 1,
    "requestedGeneration" INTEGER NOT NULL DEFAULT 0,
    "processedGeneration" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GmailConnection_pkey" PRIMARY KEY ("connectionId")
);

-- CreateTable
CREATE TABLE "OAuthAttempt" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "kind" "IntegrationKind" NOT NULL DEFAULT 'GMAIL',
    "stateHash" TEXT NOT NULL,
    "encryptedPkceVerifier" TEXT,
    "keyVersion" INTEGER NOT NULL DEFAULT 1,
    "redirectUri" TEXT NOT NULL,
    "targetConnectionId" TEXT,
    "connectionGeneration" INTEGER,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OAuthAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "externalThreadId" TEXT NOT NULL,
    "lastMessageAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationThread" (
    "userId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "associationState" "ThreadAssociationState" NOT NULL DEFAULT 'CONFIRMED',
    "evidenceEventId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationThread_pkey" PRIMARY KEY ("applicationId","conversationId")
);

-- CreateTable
CREATE TABLE "ConversationRequest" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "applicationId" TEXT,
    "contactId" TEXT,
    "requestKind" "RequestKind" NOT NULL,
    "originEventId" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "state" "ConversationRequestState" NOT NULL DEFAULT 'OPEN',
    "actualDueAt" TIMESTAMP(3),
    "dueDate" DATE,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "promisedDate" DATE,
    "resolutionEventId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConversationRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationPreference" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "ruleKey" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "config" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AutomationPreference_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "IntegrationConnection_kind_externalAccountKey_status_idx" ON "IntegrationConnection"("kind", "externalAccountKey", "status");

-- CreateIndex
CREATE INDEX "IntegrationConnection_userId_kind_status_idx" ON "IntegrationConnection"("userId", "kind", "status");

-- CreateIndex
CREATE UNIQUE INDEX "IntegrationConnection_id_userId_key" ON "IntegrationConnection"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "IntegrationConnection_userId_kind_externalAccountKey_key" ON "IntegrationConnection"("userId", "kind", "externalAccountKey");

-- CreateIndex
CREATE INDEX "GmailConnection_userId_idx" ON "GmailConnection"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "GmailConnection_connectionId_userId_key" ON "GmailConnection"("connectionId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "OAuthAttempt_stateHash_key" ON "OAuthAttempt"("stateHash");

-- CreateIndex
CREATE INDEX "OAuthAttempt_userId_expiresAt_idx" ON "OAuthAttempt"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "OAuthAttempt_expiresAt_idx" ON "OAuthAttempt"("expiresAt");

-- CreateIndex
CREATE INDEX "Conversation_userId_lastMessageAt_idx" ON "Conversation"("userId", "lastMessageAt");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_id_userId_key" ON "Conversation"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_userId_connectionId_externalThreadId_key" ON "Conversation"("userId", "connectionId", "externalThreadId");

-- CreateIndex
CREATE INDEX "ApplicationThread_userId_conversationId_associationState_idx" ON "ApplicationThread"("userId", "conversationId", "associationState");

-- CreateIndex
CREATE INDEX "ConversationRequest_userId_state_actualDueAt_idx" ON "ConversationRequest"("userId", "state", "actualDueAt");

-- CreateIndex
CREATE INDEX "ConversationRequest_userId_state_dueDate_idx" ON "ConversationRequest"("userId", "state", "dueDate");

-- CreateIndex
CREATE UNIQUE INDEX "ConversationRequest_id_userId_key" ON "ConversationRequest"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ConversationRequest_userId_conversationId_originEventId_req_key" ON "ConversationRequest"("userId", "conversationId", "originEventId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationPreference_userId_ruleKey_key" ON "AutomationPreference"("userId", "ruleKey");

-- CreateIndex
CREATE INDEX "ActionTask_userId_conversationRequestId_idx" ON "ActionTask"("userId", "conversationRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationEvent_id_userId_key" ON "ApplicationEvent"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "Session_id_userId_key" ON "Session"("id", "userId");

-- AddForeignKey
ALTER TABLE "ActionTask" ADD CONSTRAINT "ActionTask_conversationRequestId_userId_fkey" FOREIGN KEY ("conversationRequestId", "userId") REFERENCES "ConversationRequest"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntegrationConnection" ADD CONSTRAINT "IntegrationConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GmailConnection" ADD CONSTRAINT "GmailConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GmailConnection" ADD CONSTRAINT "GmailConnection_connectionId_userId_fkey" FOREIGN KEY ("connectionId", "userId") REFERENCES "IntegrationConnection"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OAuthAttempt" ADD CONSTRAINT "OAuthAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OAuthAttempt" ADD CONSTRAINT "OAuthAttempt_sessionId_userId_fkey" FOREIGN KEY ("sessionId", "userId") REFERENCES "Session"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_connectionId_userId_fkey" FOREIGN KEY ("connectionId", "userId") REFERENCES "IntegrationConnection"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationThread" ADD CONSTRAINT "ApplicationThread_applicationId_userId_fkey" FOREIGN KEY ("applicationId", "userId") REFERENCES "Application"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationThread" ADD CONSTRAINT "ApplicationThread_conversationId_userId_fkey" FOREIGN KEY ("conversationId", "userId") REFERENCES "Conversation"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationThread" ADD CONSTRAINT "ApplicationThread_evidenceEventId_userId_fkey" FOREIGN KEY ("evidenceEventId", "userId") REFERENCES "ApplicationEvent"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationRequest" ADD CONSTRAINT "ConversationRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationRequest" ADD CONSTRAINT "ConversationRequest_conversationId_userId_fkey" FOREIGN KEY ("conversationId", "userId") REFERENCES "Conversation"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationRequest" ADD CONSTRAINT "ConversationRequest_applicationId_userId_fkey" FOREIGN KEY ("applicationId", "userId") REFERENCES "Application"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationRequest" ADD CONSTRAINT "ConversationRequest_contactId_userId_fkey" FOREIGN KEY ("contactId", "userId") REFERENCES "Contact"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationPreference" ADD CONSTRAINT "AutomationPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Enforce at most one non-disconnected owner claim per provider account across users (§9.1)
CREATE UNIQUE INDEX "IntegrationConnection_kind_externalAccountKey_active_key"
ON "IntegrationConnection"("kind", "externalAccountKey")
WHERE "status" <> 'DISCONNECTED';

