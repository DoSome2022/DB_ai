-- ai_jobs 掃描 partial index（Prisma schema 表達唔到，獨立 migration；SCHEMA.md 第 8 節）
CREATE INDEX "idx_ai_jobs_status_retry" ON "ai_jobs" ("status", "retry_count", "created_at") WHERE "status" IN ('pending', 'failed');
