# Task 清单

规则：每个 task 唯一编号 T-xxx，状态 [ ] / [x]，完成后移入"已完成"并保留。

## 进行中

## 待办
- [ ] T-006 MongoDB 对话记录：**已延後（2026-12-17 決定）**——等 WhatsApp 對話功能開發時再啟動。啟動前必讀 `docs/CONVERSATION.md`、`docs/ARCHITECTURE.md` MongoDB 段、`docs/INFRA.md` MongoDB 段、harness MongoDB 條目（容器 + 副本集 rs0、messages/conversations 集合、对话写入不走 write_recovery_logs、禁止跨库事务）
- [ ] T-007 後續（條件性）：正式域名就緒後——NPM UI 加 SSL 憑證（Let's Encrypt、Force SSL + HTTP/2）、compose 埠改回 80/443（HTTP-01 需 80）、管理員密碼在 UI 改掉初始值

## 已完成
- [x] T-001 环境初始化：Node 22 / Postgres 容器 / Prisma 7.10.1 / .env.local
- [x] T-002 Schema 建立：9 表 + 初始遷移 + 自訂索引遷移（partial index、lower(email)）
- [x] T-003 恢复日志：writeWithRecovery（先記意圖再寫資料）、重放機制、冪等、冒煙測試 30/30
- [x] T-004 Schema 對齊新文檔：`json` data_type + `value_json`、移除 sessions 表、`user_id` FK（SET NULL）、索引宣告回 schema 防漂移；冒煙測試 35/35
- [x] T-007 Docker/NPM 主體：四容器 compose（proxy/internal 雙網路）、standalone Dockerfile（node:22-alpine 非 root + migrate 一次性服務）、安全響應頭、/api/health（Postgres/Redis 即時狀態，Redis 停機降級 200、Postgres 停機 503）、NPM 卷持久化；開發機埠 8081/8444（80 被他專案佔用）
- [x] T-005 用户系统：Auth.js v5（JWT、Cookie `auth_token`、TTL 15 分鐘、登入失敗不區分原因）、bcryptjs 哈希、requireRole 守衛、POST /api/field-values（401/403/200 全鏈路）、/login 頁、seed 首個 admin（環境變數）；HTTP 冒煙測試 12/12
- [x] T-008 讀取與管理面：讀取 API（實體欄位值無 N+1 / 列表 / 依值篩選 / 反向查找）、實體刪除（on_delete restrict/set_null/cascade 應用層執行 + 可重放）、Schema 管理 API（admin、全走寫入恢復）、恢復日誌管理 API（查看 + 觸發重放）、基本 UI（/、/types/[slug]、/entities/[id]、/admin）、Redis cacheHandler（共享快取、降級不拋錯）；冒煙測試 20/20
