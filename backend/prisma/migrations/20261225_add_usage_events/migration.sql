-- CreateTable: usage_events (idempotente y aditiva)
CREATE TABLE IF NOT EXISTS "usage_events" (
    "id" TEXT NOT NULL,
    "business" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "feature" TEXT,
    "statusCode" INTEGER,
    "durationMs" INTEGER,
    "userName" TEXT,
    "sessionId" TEXT,
    "deviceType" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "usage_events_business_source_createdAt_idx" ON "usage_events"("business", "source", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "usage_events_event_createdAt_idx" ON "usage_events"("event", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "usage_events_feature_createdAt_idx" ON "usage_events"("feature", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "usage_events_actor_createdAt_idx" ON "usage_events"("actor", "createdAt");
