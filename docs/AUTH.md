> 所属层级：L1。触发条件：认证/权限/用户。上级索引：CLAUDE.md。

# 认证与权限

## 无状态约束

- 系统必须**无状态**：服务端不存储任何会话状态（不使用 Redis session、不使用数据库 session 表、不使用 `express-session` 等有状态中间件）
- 认证使用 **JWT**，自包含 `userId` 与过期时间，通过签名验证
- JWT 存储在 Cookie，属性必须为：
  - `HttpOnly: true`
  - `Secure: true`（生产环境）
  - `SameSite: Lax`（或 `Strict`，按 OAuth 需求调整）
  - `Path: /`
- **禁止**在响应体或 `localStorage` 中返回/存储 JWT
- 服务端从 Cookie 读取 JWT → 验证签名 → 取出 `userId` → 访问数据库
- Cookie 名称用 `auth_token`，**不要**叫 `session`
- 不建 `sessions` 表

## 角色能力矩阵

| 操作 | admin | editor | viewer |
|---|---|---|---|
| 管理用户 | ✅ | ❌ | ❌ |
| 增删改 entity_types / field_definitions / field_relations | ✅ | ❌ | ❌ |
| 写 field_values | ✅ | ✅ | ❌ |
| 读所有数据 | ✅ | ✅ | ✅ |
| 查看恢复日志 | ✅ | ❌ | ❌ |
| 触发重放恢复任务 | ✅ | ❌ | ❌ |
| 触发 AI 写入 | ✅ | ✅ | ❌ |
| 触发 AI 管理任务（maintainer） | ✅ | ❌ | ❌ |

## 认证实现

- Auth.js v5 + Prisma Adapter，JWT 策略
- `AUTH_SECRET` 环境变量注入，**禁止**硬编码
- 密码 `bcrypt`/`argon2` 哈希，**禁止**明文或可逆加密
- 登录失败统一返回"邮箱或密码错误"，**不泄露**邮箱是否存在
- 首个 admin 通过 seed 脚本创建，凭证从环境变量读
- 角色变更后旧 JWT 在 updateAge 視窗（≤ 1 小时）内失效（2026-12-31 起滑動式 8 小時：maxAge 8h、updateAge 1h）

## 权限

- 权限校验在 **Server Action / Route Handler 入口**执行，不依赖 UI 隐藏
- 统一 `requireRole(session, ['admin'])` 守卫函数，**禁止**散落 `if (session.role === ...)`
- `viewer` 写 `field_values` 返回 403；未登录返回 401
- **禁止**客户端权限判断作为唯一防线

## 数据归属

- INSERT 时 `created_by`、`updated_by` 均设为当前用户 ID
- UPDATE 只更新 `updated_by`，`created_by` 不变
- 系统任务 `updated_by` 留 null，`actor_type = 'system'`
- `field_values.created_by` 必非空；系统重放继承原日志 `user_id`
- **禁止**信任客户端传入的用户 ID，一律从 `auth()` 取 `session.user.id`
- 用户关联用 `onDelete: SetNull`，**禁止** `Cascade`
- `actor_type` 新增 `'ai'`；AI 触发的写入 `user_id` 继承触发它的登录用户
- conversational 角色无写入权限，权限校验仍以触发用户为准