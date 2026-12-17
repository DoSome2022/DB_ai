# Task 清单

规则：每个 task 唯一编号 T-xxx，状态 [ ] / [x]，完成后移入"已完成"并保留。

## 进行中

## 待办
- [ ] T-005 用户系统：Auth.js v5 接線（Cookie `auth_token`、無 sessions 表）、bcrypt、requireRole 守衛、seed 首個 admin
- [ ] T-006 MongoDB 对话记录：**已延後（2026-12-17 決定）**——等 WhatsApp 對話功能開發時再啟動。啟動前必讀 `docs/CONVERSATION.md`、`docs/ARCHITECTURE.md` MongoDB 段、`docs/INFRA.md` MongoDB 段、harness MongoDB 條目（容器 + 副本集 rs0、messages/conversations 集合、对话写入不走 write_recovery_logs、禁止跨库事务）
- [ ] T-007 Docker/NPM：四容器 compose、standalone Dockerfile、安全響應頭、/api/health 三服務健康檢查

## 已完成
- [x] T-001 环境初始化：Node 22 / Postgres 容器 / Prisma 7.10.1 / .env.local
- [x] T-002 Schema 建立：9 表 + 初始遷移 + 自訂索引遷移（partial index、lower(email)）
- [x] T-003 恢复日志：writeWithRecovery（先記意圖再寫資料）、重放機制、冪等、冒煙測試 30/30
- [x] T-004 Schema 對齊新文檔：`json` data_type + `value_json`、移除 sessions 表、`user_id` FK（SET NULL）、索引宣告回 schema 防漂移；冒煙測試 35/35
