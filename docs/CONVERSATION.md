> 所属层级：L1。触发条件：WhatsApp 对话记录、MongoDB 相关 task。上级索引：CLAUDE.md。

# 对话记录存储（MongoDB）

## 定位

WhatsApp 对话记录存于独立的 MongoDB 实例，与 PostgreSQL 关系模型分离。消息体是自包含文档，结构不可预测，高写入吞吐，无需与 `field_relations` 做跨库 join。

## 集合设计（建议）

### `messages`

| 字段 | 类型 | 说明 |
|---|---|---|
| _id | ObjectId | 主键 |
| conversation_id | string | 会话线程 ID |
| entity_id | string (nullable) | 关联的 PostgreSQL 实体 ID（应用层保证一致性） |
| direction | string | `inbound` / `outbound` |
| sender | object | 发送者标识（号码、名称等） |
| content | object | 消息体，**任意结构**：文本、媒体引用、交互回复、位置、联系人卡片等 |
| timestamp | Date | 消息时间 |
| status | string | `sent` / `delivered` / `read` / `failed` |
| metadata | object | 扩展字段 |
| ai_role | string (nullable) | 若为 AI 对话：`maintainer`/`extractor`/`retriever`/`conversational` |

### `conversations`

| 字段 | 类型 | 说明 |
|---|---|---|
| _id | ObjectId | |
| entity_id | string (nullable) | 关联的 PostgreSQL 实体 ID |
| participants | array | 参与者列表 |
| last_message_at | Date | 用于会话列表排序 |
| message_count | number | |

## 索引

- `messages`: `{ conversation_id: 1, timestamp: -1 }`、`{ entity_id: 1, timestamp: -1 }`、`{ status: 1 }`
- `conversations`: `{ entity_id: 1 }`、`{ last_message_at: -1 }`

## 写入规则

- 对话写入**不走** PostgreSQL 的 `write_recovery_logs`，由 MongoDB 副本集与驱动重试保证
- 对话文档引用实体时存 `entity_id` 字符串，**禁止**跨库原子事务
- 消息体 `content` 结构完全自由，**禁止**在应用层强制统一 schema
- 高写入路径用 `insertOne` / `insertMany`，避免读-改-写
- AI 对话记录进 `messages`（含 `ai_role`），上下文每次从 MongoDB 取，**禁止** Redis/DB session
- AI 检索结果（retriever 回传的 entity_id 列表）**不落库**，仅作响应返回


## 禁止事项

- **禁止**把关系模型数据（字段定义、字段值、恢复日志、用户）放进 MongoDB
- **禁止**跨 PostgreSQL 与 MongoDB 做原子事务
- **禁止**在 MongoDB 消息体里做需要 join 的查询设计，需要关联时在应用层按 `entity_id` 回查 PostgreSQL