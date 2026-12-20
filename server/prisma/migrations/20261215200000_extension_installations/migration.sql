CREATE TABLE "ExtensionInstallation" (
 "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "name" TEXT NOT NULL,
 "tokenHash" TEXT NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL,
 "revokedAt" TIMESTAMP(3), "lastSeenAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "ExtensionInstallation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ExtensionInstallation_tokenHash_key" ON "ExtensionInstallation"("tokenHash");
CREATE INDEX "ExtensionInstallation_userId_createdAt_idx" ON "ExtensionInstallation"("userId", "createdAt");
CREATE TABLE "ExtensionPairing" (
 "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "sessionId" TEXT NOT NULL,
 "codeHash" TEXT NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL, "consumedAt" TIMESTAMP(3),
 CONSTRAINT "ExtensionPairing_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 CONSTRAINT "ExtensionPairing_sessionId_userId_fkey" FOREIGN KEY ("sessionId", "userId") REFERENCES "Session"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ExtensionPairing_codeHash_key" ON "ExtensionPairing"("codeHash");
CREATE INDEX "ExtensionPairing_userId_expiresAt_idx" ON "ExtensionPairing"("userId", "expiresAt");
