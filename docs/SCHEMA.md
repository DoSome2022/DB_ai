> 所属层级：L1。触发条件：数据库/Schema 变更、写入逻辑。上级索引：CLAUDE.md。
> 本文档描述 **PostgreSQL** 中的 schema。WhatsApp 对话记录存于独立的 MongoDB，schema 见 `docs/CONVERSATION.md`，不在此文档范围内。


# Schema 设计

核心思路：**字段定义**与**字段值**分离，独立表记录字段关联，所有业务表带归属字段，写入前先记恢复日志。字段值支持结构化标量列与**任意结构 JSONB** 两种承载方式，兼顾类型精确性与内容不可预测性。

## 1. `entity_types`

| 列 | 类型 | 说明 |
|---|---|---|
| id | uuid PK | `gen_random_uuid()` |
| name | text | 如 `customer`、`order` |
| slug | text unique | 程序内标识 |
| created_by / updated_by | uuid FK → users.id | `ON DELETE SET NULL` |
| created_at / updated_at | timestamptz | `now()` |

## 2. `field_definitions`

| 列 | 类型 | 说明 |
|---|---|---|
| id | uuid PK | |
| entity_type_id | uuid FK → entity_types | 字段挂载的实体类型 |
| name | text | 显示名 |
| slug | text | 与 `entity_type_id` 联合唯一 |
| data_type | text | `text` / `number` / `boolean` / `date` / `reference` / `select` / **`json`** |
| config | jsonb | 类型相关配置；`json` 类型可在此声明可选的 JSON Schema 或索引键 |
| is_required | boolean | |
| sort_order | integer | 表单排序 |
| created_by / updated_by | uuid FK → users.id | `ON DELETE SET NULL` |

约束：`@@unique([entityTypeId, slug])`

`data_type = json` 时，字段值存 `field_values.value_json`，结构可完全不可预测（如 WhatsApp 消息体式的任意嵌套对象）。`config` 中可选声明：
- `schema`：可选的 JSON Schema，用于写入前 Zod 校验；不声明则只校验"是合法 JSON 对象"
- `indexKeys`：需要按内部键筛选时声明的键路径列表，发布字段定义时据此创建表达式索引

## 3. `field_relations`

| 列 | 类型 | 说明 |
|---|---|---|
| id | uuid PK | |
| source_field_id | uuid FK → field_definitions | 发起关联的字段（data_type 为 `reference`） |
| target_entity_type_id | uuid FK → entity_types | 被引用实体类型 |
| target_field_id | uuid FK → field_definitions (nullable) | 限定引用目标实体的哪个字段 |
| relation_type | text | `one_to_one` / `one_to_many` / `many_to_many` |
| on_delete | text | `restrict` / `cascade` / `set_null` |
| created_by / updated_by | uuid FK → users.id | `ON DELETE SET NULL` |

## 4. `field_values`

EAV 模式变体，分列存储避免类型丢失；`json` 类型走 `value_json`。

| 列 | 类型 | 说明 |
|---|---|---|
| id | uuid PK | |
| entity_id | uuid | 被挂载的实体记录 ID |
| entity_type_id | uuid FK → entity_types | 冗余，便于按类型查询 |
| field_id | uuid FK → field_definitions | |
| value_text | text | 文本/日期/select 选项值 |
| value_number | numeric | 数值 |
| value_boolean | boolean | |
| value_reference_id | uuid | data_type = `reference` 时存目标实体 ID |
| **value_json** | **jsonb** | **data_type = `json` 时存任意结构 JSON 对象** |
| created_by / updated_by | uuid FK → users.id | `ON DELETE SET NULL`，created_by 业务写入必非空 |

约束：`@@unique([entityId, fieldId])`

写入规则：
- 按 `data_type` 只写入对应列，其余值列留 NULL；**禁止**同一行同时填多个值列
- `value_json` 写入前用 `config.schema`（若声明）做 Zod 校验；未声明则校验为合法 JSON 对象
- `value_json` 不参与 `field_relations` 的引用完整性（`reference` 类型仍走 `value_reference_id`）
- 恢复日志 `payload` 仍存用户原始输入，`value_json` 是转换后的存储形态

## 5. `relation_index`（可选但推荐）

`source_entity_id` / `source_field_id` / `target_entity_id` / `target_entity_type_id`，加速"谁引用了我"的反向查找。

## 6. `write_recovery_logs`

目的：**写入失败后的数据恢复依据**，不是合规审计。详见 `docs/RECOVERY_LOG.md`。

| 列 | 类型 | 说明 |
|---|---|---|
| id | uuid PK | |
| idempotency_key | text unique | 幂等键 |
| table_name | text | 目标表名 |
| record_id | uuid (nullable) | 目标记录 ID |
| entity_id | uuid (nullable) | 所属实体 ID |
| action | text | `INSERT` / `UPDATE` / `DELETE` |
| payload | jsonb | 用户原始输入，恢复核心 |
| before_snapshot | jsonb | 写入前行快照（UPDATE/DELETE 必需） |
| status | text | `pending` / `succeeded` / `failed` / `recovered` |
| error_code | text | 失败错误码 |
| error_message | text | 失败原因摘要 |
| retry_count | integer | 重放次数，默认 0 |
| shard_key | text (nullable) | 预留：分流目标分片标识 |
| user_id | uuid FK → users.id (nullable) | 操作人 |
| actor_type | text | `user` / `system` / `api_key` |
| request_ip | inet | 来源 IP |
| created_at | timestamptz | 意图记录时间 |
| completed_at | timestamptz | 写入确认时间 |

状态机：
pending ──写入成功──> succeeded
│
└──写入失败──> failed ──重放成功──> recovered
│
└──重放失败──> failed（retry_count++）

text

## 7. 用户系统

- `users`：id uuid PK、email unique（小写）、name、password_hash（OAuth 用户 null）、role（`admin`/`editor`/`viewer`，默认 `viewer`）、is_active、created_at、updated_at
- `accounts` / `verification_tokens`：按 Auth.js 官方 Prisma schema 定义
- **不建 `sessions` 表**，JWT 会话策略

详见 `docs/AUTH.md`。

## 8. `ai_jobs`（AI 异步任务队列）

| 列 | 类型 | 说明 |
|---|---|---|
| id | uuid PK | |
| idempotency_key | text unique | 输入指纹（sha256(role+normalized_input)） |
| role | text | `maintainer`/`extractor`/`retriever`/`conversational` |
| input | jsonb | 原始输入 |
| status | text | `pending`/`running`/`succeeded`/`failed` |
| result | jsonb | 处理结果（成功后写回 Redis 缓存） |
| error_code / error_message | text | |
| retry_count | integer | 默认 0 |
| user_id | uuid FK → users.id (nullable) | 触发用户 |
| actor_type | text | `user`/`system`/`ai` |
| created_at / completed_at | timestamptz | |

索引：`idx_ai_jobs_status_retry (status, retry_count, created_at) WHERE status IN ('pending','failed')`、`idx_ai_jobs_idempotency (idempotency_key)`。

写入规则：先插 `pending` 再处理；成功写结果 + 写回 Redis；失败 `retry_count++`；**禁止** Redis 存任务状态。
write_recovery_logs.actor_type 说明加 'ai'。



## 索引策略

```sql
CREATE INDEX idx_field_values_entity ON field_values (entity_id);
CREATE INDEX idx_field_values_created_by ON field_values (created_by);

-- 仅当某 json 字段声明了 indexKeys 时，为每个键路径建表达式索引
-- 示例：config.indexKeys = ["meta.source", "tags"]
-- CREATE INDEX idx_fv_json_meta_source ON field_values ((value_json #>> '{meta,source}'))
--   WHERE field_id = '<该字段的 uuid>';

CREATE INDEX idx_recovery_status_retry ON write_recovery_logs (status, retry_count, created_at)
  WHERE status IN ('pending', 'failed');
CREATE UNIQUE INDEX idx_recovery_idempotency ON write_recovery_logs (idempotency_key);
CREATE INDEX idx_recovery_entity ON write_recovery_logs (entity_id, created_at DESC);
CREATE INDEX idx_recovery_user ON write_recovery_logs (user_id, created_at DESC);
CREATE INDEX idx_recovery_created ON write_recovery_logs (created_at);

CREATE UNIQUE INDEX idx_users_email ON users (lower(email));
value_json 索引规则
默认不建 GIN 索引。GIN 更新代价高，对范围查询和排序帮助有限

只有确实需要"按 JSON 内部某键筛选实体"时，按 config.indexKeys 声明创建表达式索引（如上示例），且带 WHERE field_id = ... 限定，避免全表索引

如果某个 json 字段的查询需求变成"按多个任意键组合筛选"，再考虑对该字段单独建 jsonb_path_ops GIN 索引，并在 config 中标记

禁止对 value_json 无脑建全列 GIN 索引

text

---

## 同步需要改的其他文件

### `docs/ARCHITECTURE.md` — 补充一段

在 "EAV 模式取舍" 后加：

```markdown
## 任意 JSON 值的承载

字段值支持 `json` 类型，存于 `field_values.value_json`（jsonb）。即使 JSON 结构完全不可预测（如消息体式任意嵌套），仍用 PostgreSQL，不换 MongoDB。原因：这些 JSON 挂在 `field_values` 行上，行本身受外键、事务、归属字段约束；恢复日志的原子写入也依赖 PostgreSQL 事务。换文档数据库会丢失 `field_relations` 的数据库级引用完整性，且跨实体查询需 `$lookup` 或反范式化，维护成本更高。