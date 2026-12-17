-- 自訂索引：Prisma schema 無法表達的 partial / 函數式索引（CLAUDE.md 索引策略）

-- 恢復日誌：恢復任務掃描入口（交付清單要求 EXPLAIN 驗證走此索引）
CREATE INDEX "idx_recovery_status_retry" ON "write_recovery_logs" ("status", "retry_count", "created_at")
  WHERE "status" IN ('pending', 'failed');

CREATE INDEX "idx_recovery_entity" ON "write_recovery_logs" ("entity_id", "created_at" DESC);
CREATE INDEX "idx_recovery_user" ON "write_recovery_logs" ("user_id", "created_at" DESC);
CREATE INDEX "idx_recovery_created" ON "write_recovery_logs" ("created_at");

-- 用戶：小寫 email 唯一（Prisma @unique 只對原始值唯一，需函數式索引兜底）
CREATE UNIQUE INDEX "idx_users_email_lower" ON "users" (lower("email"));
