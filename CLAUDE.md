# 项目总纲（供 Claude 使用）

## 阅读协议（强制，未完成禁止编码）

每次会话开始，按顺序执行并**在 docs/READING_STATE.md 打勾**：

1. 读本文件
2. 读 `docs/PROGRESS.md`、`docs/TASKS.md`
3. 读 `docs/READING_STATE.md`，确认上次阅读状态
4. 按当前 task 类型读对应 L1 文档（见下表）
5. 开始 task 前读 `.claude/commands/harness.md`
6. 涉及排查/修复时读 `docs/DEBUG_LOG.md`、`docs/ERROR_LOG.md`
7. 全部读完后，在 `docs/READING_STATE.md` 写入本次会话时间戳与已读文件清单，**然后才能编码**

**禁止**：未在 READING_STATE.md 打勾就开始写代码；只读部分文件就声称"已读"。

## L1 文档索引（按 task 类型读）

| Task 类型 | 必读文档 |
|---|---|
| 数据库/Schema 变更 | `docs/SCHEMA.md` |
| 写入逻辑/恢复重放 | `docs/RECOVERY_LOG.md`、`docs/SCHEMA.md` |
| 认证/权限/用户 | `docs/AUTH.md` |
| Docker/NPM/Redis/部署 | `docs/INFRA.md` |
| 架构/选型疑问 | `docs/ARCHITECTURE.md` |
| AI/LLM/embedding/对话 AI/ai_jobs/worker | `docs/AI.md`、`docs/SCHEMA.md`、`docs/CONVERSATION.md` |
| 資料層任何改動 / AI 自我學習 | `docs/DATA_HARNESS.md`（資料處理總覽，L1+） |
| WhatsApp 对话/Webhook/验证码/群组/媒体入口 | `docs/WHATSAPP.md`、`docs/CONVERSATION.md` |
| 媒体上传/OSS/识别/生命週期 | `docs/MEDIA.md` |
| 任何 task | `.claude/commands/harness.md` |

## 硬约束（不可违反，详见对应 L1 文档）

- **无状态**：不用 session 表、不用 Redis session、不用 `express-session`；JWT 存 Cookie 名 `auth_token`，`HttpOnly`/`Secure`/`SameSite`/`Path=/`；JWT 不进响应体与 `localStorage`
- **Redis 只读缓存**：不存业务数据、不存恢复日志、不做写入队列
- **恢复日志先记意图再写数据**：`pending` → 写入 → `succeeded`/`failed`；`payload` 存用户原始输入
- **用户删除用 `SET NULL`**：禁止 `CASCADE` 丢失归属历史
- **权限在 Server Action / Route Handler 入口校验**：不依赖 UI 隐藏
- **禁止 `prisma db push`**：一律走 migrate
- **PostgreSQL 承载关系模型**（entity_types / field_definitions / field_relations / field_values / write_recovery_logs / 用户系统）；**MongoDB 仅限对话记录**，禁止跨库事务，详见 `docs/ARCHITECTURE.md`

## 文档维护职责

| 文件 | 何时更新 |
|---|---|
| `docs/PROGRESS.md` | 里程碑状态变化 |
| `docs/TASKS.md` | 任务开始/完成（编号 `T-xxx`） |
| `docs/DEBUG_LOG.md` | 排查问题解决后 |
| `docs/ERROR_LOG.md` | 捕获运行期错误 |
| `docs/READING_STATE.md` | 每次会话读完文档后 |

完成后**必须**更新 PROGRESS 与 TASKS；解决问题**必须**落 DEBUG_LOG 或 ERROR_LOG，禁止只口头说明。

## 技术栈速查

Next.js 16（standalone）· PostgreSQL 16 · Prisma · **MongoDB（仅对话记录）** · Redis 7（只读缓存）· Nginx Proxy Manager · Auth.js v5（JWT）· Docker Compose