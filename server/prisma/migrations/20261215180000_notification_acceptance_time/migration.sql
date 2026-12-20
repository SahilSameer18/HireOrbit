ALTER TABLE "NotificationOutbox" ADD COLUMN "acceptedAt" TIMESTAMP(3);
-- Historical acceptance times cannot be recovered from mutable updatedAt.
