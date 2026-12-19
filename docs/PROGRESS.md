# 项目进度

## 当前阶段
- [x] Schema 對齊新文檔 — 完成（2026-12-17）

## 里程碑
| 阶段 | 状态 | 开始 | 完成 | 备注 |
|---|---|---|---|---|
| 环境初始化 | ✅ 已完成 | 2026-12-17 | 2026-12-17 | Node 22、Postgres 容器（127.0.0.1:5436）、Prisma 7.10.1 |
| Schema 建立 | ✅ 已完成 | 2026-12-17 | 2026-12-17 | 9 表（含 value_json）、無 sessions、user_id FK；3 個遷移 |
| 用户系统 | ✅ 已完成 | 2026-12-18 | 2026-12-18 | Auth.js v5 JWT（auth_token、TTL 15 分鐘）、守衛、寫入 API、seed；HTTP 測試 12/12 |
| 恢复日志 | ✅ 已完成 | 2026-12-17 | 2026-12-17 | withRecovery + 重放 + 冪等，冒煙測試 35/35 |
| MongoDB 对话记录 | ⏸ 已延後 | | | 等 WhatsApp 對話功能開發時啟動（見 TASKS.md T-006） |
| Docker/NPM | ✅ 已完成 | 2026-12-17 | 2026-12-18 | 四容器 healthy；NPM Proxy Host（db.local→nextjs:3000）已設並全鏈路驗證；SSL 待正式域名 |
| 讀取與管理面 | ✅ 已完成 | 2026-12-19 | 2026-12-19 | 讀取/刪除/Schema 管理/恢復日誌 API + 基本 UI + Redis cacheHandler |

## 最近更新
- 2026-12-19：T-008 完成——讀取 API（無 N+1）、實體刪除 on_delete 三行為、Schema 管理與恢復日誌管理 API（全走寫入恢復）、基本 UI、Redis cacheHandler；三套冒煙測試全綠（36/36 + 12/12 + 20/20）
- 2026-12-18：T-005 用户系统完成——Auth.js v5（JWT 策略、Cookie auth_token、TTL 15 分鐘、登入失敗不區分原因）、requireRole 守衛、POST /api/field-values（未登入 401/viewer 403/admin+editor 200）、/login 頁、seed 首個 admin；HTTP 冒煙測試 12/12
- 2026-12-17：T-007 Docker/NPM 主體完成——Next.js 16 App Router 骨架、standalone 映像（非 root）、四容器 compose（proxy/internal 雙網路）、/api/health（Postgres/Redis 狀態、Redis 停機降級 200）、安全響應頭；開發機 NPM 埠 8081/8444（80 被他專案佔用）
- 2026-12-17：Schema 對齊新文檔完成——`json` data_type（value_json + config.schema 校驗）、移除 sessions 表、user_id FK（SET NULL）、索引宣告回 schema 防漂移；冒煙測試 35/35
- 2026-12-17：總綱與 L1 文檔全面更新（新增 json data_type、MongoDB 对话记录、无状态 JWT/不建 sessions 表）
- 2026-12-17：完成 Prisma schema 與寫入恢復機制初版，冒煙測試 30/30 通過，git 初始提交
