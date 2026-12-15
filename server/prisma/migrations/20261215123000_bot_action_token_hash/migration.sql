-- Add cryptographic capability hash column for BotAction callback tokens
ALTER TABLE "BotAction" ADD COLUMN "tokenHash" TEXT;

-- Backfill any pre-existing rows deterministically before enforcing NOT NULL
UPDATE "BotAction"
SET "tokenHash" = encode(sha256("id"::bytea), 'hex')
WHERE "tokenHash" IS NULL;

ALTER TABLE "BotAction" ALTER COLUMN "tokenHash" SET NOT NULL;

CREATE UNIQUE INDEX "BotAction_tokenHash_key" ON "BotAction"("tokenHash");
CREATE INDEX "BotAction_expiresAt_idx" ON "BotAction"("expiresAt");
