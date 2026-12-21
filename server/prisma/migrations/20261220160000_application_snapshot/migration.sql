CREATE TABLE "ApplicationSnapshot" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'USER_PASTE',
    "sourceUrl" TEXT,
    "contentHash" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ApplicationSnapshot_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ApplicationSnapshot_text_length" CHECK (char_length("text") BETWEEN 1 AND 25000),
    CONSTRAINT "ApplicationSnapshot_revision_positive" CHECK ("revision" > 0),
    CONSTRAINT "ApplicationSnapshot_source_allowed" CHECK ("source" = 'USER_PASTE')
);
CREATE UNIQUE INDEX "ApplicationSnapshot_applicationId_key" ON "ApplicationSnapshot"("applicationId");
CREATE UNIQUE INDEX "ApplicationSnapshot_applicationId_userId_key" ON "ApplicationSnapshot"("applicationId", "userId");
CREATE INDEX "ApplicationSnapshot_userId_idx" ON "ApplicationSnapshot"("userId");
ALTER TABLE "ApplicationSnapshot" ADD CONSTRAINT "ApplicationSnapshot_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationSnapshot" ADD CONSTRAINT "ApplicationSnapshot_applicationId_userId_fkey"
    FOREIGN KEY ("applicationId", "userId") REFERENCES "Application"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;
