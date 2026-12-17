# Debug 记录

## 2026-12-17 — sessions 表建了又刪
- **现象**：初版 Schema 建有 `sessions` 表；新版文檔（AUTH.md / SCHEMA.md / harness）明確「不建 sessions 表」，驗證清單要求無 sessions 表
- **排查**：初版建表的理由是 Auth.js v5 Prisma Adapter 的型別介面包含 Session 模型，JWT 策略下 runtime 不會用到；新版文檔把無狀態定為硬約束，優於型別便利
- **根因**：文檔演進——sessions 從「可不建」升級為「禁止建」
- **解决**：遷移 `align_new_docs` 移除 Session 模型與 sessions 表；Auth.js 接線（T-005）時若 Adapter 型別要求 Session，用型別層處理（如 modelMapping/局部 Adapter），不得回頭建表
- **教训**：文檔層級有硬約束時，先遷就約束，工具鏈摩擦在型別層解決

## 2026-12-17 — Prisma 遷移想刪掉 raw SQL 建的索引
- **现象**：`prisma migrate dev --create-only` 產生的對齊遷移中，出現 `DROP INDEX idx_recovery_created/entity/user`
- **排查**：三個索引是 custom_indexes 遷移用 raw SQL 建的，未宣告在 schema.prisma；Prisma schema engine 無法表達 partial/函數式索引所以忽略它們，但對「可表達的普通索引」視為漂移要刪除
- **根因**：raw SQL 遷移建立的普通索引未同步宣告回 schema.prisma
- **解决**：三個索引用 `@@index(..., map: "idx_...")` 宣告進 schema.prisma，並從對齊遷移中移除 DROP 語句；partial（idx_recovery_status_retry）與函數式（idx_users_email_lower）Prisma 表達不了，保留在 raw SQL 遷移
- **教训**：所有 Prisma 可表達的索引一律宣告在 schema；raw SQL 只留 Prisma 表達不了的（partial/函數式/表達式索引）
