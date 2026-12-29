> 所属层级：L1。触发条件：架构/选型疑问、技术栈确认。上级索引：CLAUDE.md。

# 架构与选型

## 技术栈总览

| 组件 | 选型 | 角色 |
|---|---|---|
| 应用框架 | Next.js 16（Standalone 输出） | 主应用 |
| 数据库 | PostgreSQL 16（Docker 容器） | 持久化存储 |
| ORM | Prisma | Schema、迁移、类型生成 |
| 缓存 | Redis 7（Docker 容器） | 只读缓存，不承载写入 |
| 反向代理 | Nginx Proxy Manager（Docker 容器） | 入口、SSL、路由 |
| 认证 | Auth.js v5（JWT 策略）+ Prisma Adapter | 用户系统 |
| 容器编排 | Docker Compose | 统一管理 |
| AI | Ollama（本地，默认）/ OpenAI-compatible（收费，可选） | role 抽象：maintainer/extractor/retriever/conversational |

## 选型理由

需求核心是"字段可自定义"且"字段间可定义关联"，本质是**元数据驱动的关系模型**。PostgreSQL 的 JSONB + 关系表组合能同时覆盖灵活性与关联查询。

不选 MongoDB 的原因：

- 自定义字段配置需要被存储和查询 → JSONB + GIN 索引
- 字段间关联需要引用完整性 → 关系型数据库原生外键
- 元数据多表同步更新 → ACID 事务避免不一致

## 网络拓扑

- `proxy` 网络：NPM ↔ Next.js
- `internal` 网络：Next.js ↔ Postgres / Redis
- 只有 NPM 发布 80/443；管理端口 81 绑 `127.0.0.1:81`
- NPM 通过容器名 `nextjs:3000` 转发，应用端口不暴露宿主机

## Redis 定位

- 只做读路径加速：Next.js ISR/页面缓存、fetch 缓存、频繁读取的查询结果
- **禁止**作为主存储、写入队列或恢复日志存储
- 失效用 TTL + 主动 `revalidateTag` / `revalidatePath`
- Redis 故障时应用必须降级可用

## EAV 模式取舍

查询模式以"按实体取全部字段"为主 → 建 `(entity_id)` 索引；以"按字段值筛选实体"为主 → 建 `(field_id, value_text)` / `(field_id, value_number)`。两者都建拖慢写入，**按实际查询频率取舍**。


## MongoDB 定位（仅限对话记录）

MongoDB 作为**独立的对话记录存储**，不参与自定义字段的关系模型。

**允许存放**：
- WhatsApp 消息体（任意结构 JSON 文档）
- 媒体元数据、会话线程、消息状态
- 高吞吐、自包含、无需跨实体 join 的文档

**禁止存放**：
- `entity_types` / `field_definitions` / `field_relations` / `field_values`
- `write_recovery_logs`（恢复日志必须与业务写入同库同事务）
- 用户系统、权限数据

**跨库一致性规则**：
- 对话文档引用实体时，存 `entity_id` 字符串，应用层保证一致性
- **禁止**跨 PostgreSQL 与 MongoDB 做原子事务
- 对话写入失败不记入 PostgreSQL 的 `write_recovery_logs`，由 MongoDB 自身的副本集与重试机制保证
- MongoDB 不参与 `field_relations` 的引用完整性校验

## AI 为何不直接写 DB

AI 是数据消费者与建议者，不是新写入路径。所有 AI 写入经 `write_recovery_logs`（先记意图再写），`actor_type='ai'`，`user_id` 继承触发用户；conversational 角色无写入工具、不直接查库，只接收后台组装的结构化结果。此设计保证恢复日志原子性、权限校验入口统一、审计可追溯。