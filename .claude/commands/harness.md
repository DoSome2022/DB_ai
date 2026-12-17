# Harness：执行清单

> Claude 开始新 task 前必须读本文件（或调用 `/harness`）。所有条目为强制规则。

## 工作流
会话开始 → 读 CLAUDE.md → 读 docs/PROGRESS.md → 读 docs/TASKS.md
→ 读 docs/READING_STATE.md → 按 task 类型读 L1 文档
→ 读本文件 → 确认当前 task → 编码
→ 更新 PROGRESS.md / TASKS.md / READING_STATE.md
→ 有问题则追加 DEBUG_LOG.md / ERROR_LOG.md

text

未读完上述文件前**禁止编码**。

## 环境与初始化

- [ ] `create-next-app` 初始化 Next.js 16，App Router
- [ ] 安装：`prisma`、`@prisma/client`、`next-auth@beta`、`@auth/prisma-adapter`、`pg`、`ioredis`、`mongodb`、`zod`、`bcrypt`（或 `argon2`）
- [ ] `DATABASE_URL`、`REDIS_URL`、`MONGODB_URI`、`AUTH_SECRET` 写入 `.env.local`，加入 `.gitignore`
- [ ] Prisma 用 `pg` 驱动连接 Docker 内 Postgres，连接串指向 `postgres:5432`
- [ ] MongoDB 客户端连接 `mongo:27017`，连接串带 `replicaSet=rs0`
- [ ] `prisma generate` 加入 `postinstall` 或构建步骤
- [ ] 创建 `docs/` 下全部文件（含 `CONVERSATION.md`）且非空

## Prisma 实现规则

- [ ] 主键 `String @id @default(uuid())`，`@map` 映射 snake_case 列名，`@@map` 映射表名
- [ ] `field_definitions`：`@@unique([entityTypeId, slug])`
- [ ] `field_values`：`@@unique([entityId, fieldId])`
- [ ] `field_values.entityTypeId` 冗余字段随 `entityId` 同步写入
- [ ] `config` 用 `Json` 类型，写入前 Zod 按 `dataType` 分支校验
- [ ] `dataType = reference` 时 `valueReferenceId` 非空，写入前校验目标实体存在
- [ ] `dataType = json` 时写 `value_json`，按 `config.schema`（若声明）做 Zod 校验；未声明则校验为合法 JSON 对象
- [ ] `field_values` 按 `dataType` 只写对应值列，其余留 NULL，**禁止**同一行填多个值列
- [ ] 用户关联用 `onDelete: SetNull`，**禁止** `Cascade`
- [ ] `on_delete` 关联行为在应用层实现，删除实体前检查 `relation_index`

## 迁移与开发流程

- [ ] 开发期 `prisma migrate dev`，生产 `prisma migrate deploy`
- [ ] **禁止**生产环境 `prisma db push`
- [ ] 迁移文件提交版本控制
- [ ] schema 变更后跑 `prisma generate`，检查类型是否破坏现有查询
- [ ] 容器启动执行 `prisma migrate deploy`

## 写入恢复日志

- [ ] **先记意图再写数据**：事务外插 `pending` → 事务内写入 → 成功 `succeeded` / 失败 `failed`
- [ ] `idempotency_key` 服务端生成，重放前检查未 `succeeded`
- [ ] `payload` 只存用户原始输入
- [ ] 恢复任务扫描 `failed` 且 `retry_count < MAX_RETRY`
- [ ] 重放成功 `recovered`；失败 `retry_count++`
- [ ] 重放数据 `created_by` 继承原日志 `user_id`，`actor_type = 'system'`
- [ ] **禁止** Redis 存恢复日志、**禁止**对日志自身做恢复记录、**禁止** `payload` 存敏感明文
- [ ] **禁止**对话记录走 `write_recovery_logs`（恢复日志只覆盖 PostgreSQL 写入）

## 用户系统与认证

- [ ] **无状态**：不用 session 表、不用 Redis session、不用 `express-session`
- [ ] JWT 自包含 `userId` + 过期时间，签名验证
- [ ] JWT 存 Cookie `auth_token`，`HttpOnly`/`Secure`（生产）/`SameSite`/`Path=/`
- [ ] **禁止** JWT 进响应体或 `localStorage`
- [ ] Auth.js v5 + Prisma Adapter，JWT 策略，不建 `sessions` 表
- [ ] `AUTH_SECRET` 环境变量，密码 `bcrypt`/`argon2`，登录失败不泄露邮箱
- [ ] 首个 admin 通过 seed 脚本，凭证从环境变量读
- [ ] 角色变更后旧 JWT TTL（≤ 15 分钟）内失效
- [ ] 权限在 Server Action / Route Handler 入口校验，统一 `requireRole()` 守卫
- [ ] INSERT 设 `created_by`/`updated_by`；UPDATE 只改 `updated_by`
- [ ] **禁止**信任客户端传入用户 ID，一律从 `auth()` 取 `session.user.id`

## 安全响应头

- [ ] `next.config.js` 的 `headers()` 配置五个头
- [ ] CSP 先 Report-Only；HSTS 仅生产

## Redis 缓存

- [ ] Redis 共享缓存处理器，`cacheMaxMemorySize: 0`
- [ ] 命令超时 ≤ 2s，失败降级
- [ ] `allkeys-lru`，`maxmemory 256mb`
- [ ] **禁止** Redis 暴露到 `proxy` 网络或宿主机

## MongoDB（仅对话记录）

- [ ] MongoDB 容器加入 `internal` 网络，不发布端口，数据卷持久化
- [ ] 启用副本集（`--replSet rs0`），`MONGODB_URI` 带 `replicaSet=rs0`
- [ ] 集合：`messages`、`conversations`，索引按 `docs/CONVERSATION.md`
- [ ] 对话文档引用实体存 `entity_id` 字符串，**禁止**跨库原子事务
- [ ] 对话写入不走 `write_recovery_logs`，由 MongoDB 副本集与驱动重试保证
- [ ] 生产启用 `MONGO_INITDB_ROOT_USERNAME` / `MONGO_INITDB_ROOT_PASSWORD`
- [ ] **禁止** MongoDB 暴露到 `proxy` 网络或宿主机
- [ ] **禁止** MongoDB 存关系模型数据（字段定义、字段值、恢复日志、用户）

## Docker / NPM

- [ ] 多阶段 Dockerfile，`node:22-alpine`，非 root 用户
- [ ] `output: "standalone"`
- [ ] 健康检查 `/api/health` 验证 PostgreSQL、Redis、MongoDB 三者可达
- [ ] 只有 NPM 发布宿主机端口（80/443/127.0.0.1:81）
- [ ] NPM 卷持久化；PostgreSQL 卷持久化；MongoDB 卷持久化
- [ ] NPM 转发 `nextjs:3000`，Websockets 开启，Let's Encrypt + Force SSL

## 文档维护

| 文件 | 何时更新 |
|---|---|
| `docs/PROGRESS.md` | 里程碑状态变化 |
| `docs/TASKS.md` | 任务开始/完成 |
| `docs/DEBUG_LOG.md` | 排查问题解决后 |
| `docs/ERROR_LOG.md` | 捕获运行期错误 |
| `docs/READING_STATE.md` | 每次会话读完文档后 |

## 禁止事项汇总

- [ ] **禁止** MongoDB 承载关系模型数据（entity_types / field_definitions / field_relations / field_values / write_recovery_logs / 用户系统）
- [ ] **禁止**跨 PostgreSQL 与 MongoDB 做原子事务
- [ ] **禁止**对话记录走 `write_recovery_logs`
- [ ] **禁止**应用层手写 join 替代 `field_relations`
- [ ] **禁止** `field_values` 所有值塞进单个 `text` 列
- [ ] **禁止**未建索引对 `field_values` 跨实体聚合
- [ ] **禁止**跳过 Zod 校验直接写 `config` JSONB 或 `value_json`
- [ ] **禁止**对 `value_json` 无脑建全列 GIN 索引；索引按 `config.indexKeys` 建表达式索引并带 `field_id` 限定
- [ ] **禁止** `CASCADE` 删除用户关联数据
- [ ] **禁止** Redis 存业务数据或恢复日志
- [ ] **禁止**有状态 session
- [ ] **禁止** JWT 出现在响应体或 `localStorage`
- [ ] **禁止** MongoDB 暴露到 `proxy` 网络或宿主机

## 交付前验证清单

### 数据库与自定义字段
- [ ] 3 种以上 `data_type` 字段写入读回成功（含 `json` 类型）
- [ ] `reference` 字段 `relation_index` 正确记录
- [ ] `on_delete = restrict` 阻断
- [ ] 查询实体全部字段无 N+1
- [ ] `json` 类型字段写入任意嵌套对象成功，`value_json` 内容正确
- [ ] `field_values` 行只有一个值列非空（按 `data_type` 对应）

### 恢复日志
- [ ] 模拟唯一约束冲突：`failed`，`payload` 与用户输入一致
- [ ] 修复后重放：`recovered`
- [ ] 重复 `idempotency_key` 不产生重复数据
- [ ] kill 进程后超时 `pending` 转 `failed`
- [ ] `payload` 仅原始输入
- [ ] 扫描走 `idx_recovery_status_retry`（EXPLAIN）

### 用户系统与认证
- [ ] 未登录 401，`viewer` 403
- [ ] Cookie 名 `auth_token`，属性完整
- [ ] 响应体与 `localStorage` 无 JWT
- [ ] 无 `sessions` 表 / Redis session / `express-session`
- [ ] `created_by`/`updated_by` 正确
- [ ] 删用户数据保留，`created_by` null
- [ ] 改角色 JWT TTL 内失效
- [ ] 登录失败不区分原因
- [ ] 重放归属继承原 `user_id`
- [ ] 五个安全响应头已配

### MongoDB 对话记录
- [ ] MongoDB 容器 healthy，无端口发布
- [ ] 副本集已初始化（`rs.status()` 返回 PRIMARY）
- [ ] `/api/health` 含 `mongo: connected`
- [ ] 写入一条消息，`messages` 集合有记录，`content` 任意结构保存成功
- [ ] 对话文档 `entity_id` 引用可回查 PostgreSQL
- [ ] 停止 MongoDB 后非对话功能正常，对话接口降级不返回 500
- [ ] `messages` 索引 `{ conversation_id: 1, timestamp: -1 }` 已建（EXPLAIN 验证）

### 文档体系
- [ ] `docs/` 全部文件已创建且非空（含 `CONVERSATION.md`）
- [ ] `READING_STATE.md` 本会话已更新
- [ ] `TASKS.md` 与 `PROGRESS.md` 同步

### 基础设施
- [ ] 四容器（Postgres/Redis/MongoDB/Next.js）+ NPM 均 healthy
- [ ] `/api/health` 含 postgres/redis/mongo 状态
- [ ] HTTPS + Force SSL 生效
- [ ] Redis 停机降级
- [ ] 仅 NPM 发布端口
- [ ] 容器内环境变量指向正确（`DATABASE_URL`→`postgres:5432`，`REDIS_URL`→`redis:6379`，`MONGODB_URI`→`mongo:27017`）
- [ ] NPM / PostgreSQL / MongoDB 卷持久化
- [ ] `prisma migrate deploy` 成功