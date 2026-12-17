项目数据库设计文档（供 Claude 使用）
技术栈总览
组件	选型	角色
应用框架	Next.js 16（Standalone 输出）	主应用
数据库	PostgreSQL 16（Docker 容器）	持久化存储
ORM	Prisma	Schema、迁移、类型生成
缓存	Redis 7（Docker 容器）	只读缓存，不承载写入
反向代理	Nginx Proxy Manager（Docker 容器）	入口、SSL、路由
认证	Auth.js v5（NextAuth）+ Prisma Adapter	用户系统
容器编排	Docker Compose	统一管理
选型理由
需求核心是"字段可自定义"且"字段间可定义关联"，本质是元数据驱动的关系模型。PostgreSQL 的 JSONB + 关系表组合能同时覆盖灵活性与关联查询。纯文档数据库（MongoDB）在处理跨实体关联时会迫使应用层手写大量 join，反而更复杂。

不选 MongoDB 的原因：

自定义字段配置（类型、校验规则、默认值）需要被存储和查询 → JSONB + GIN 索引可高效处理

字段间关联需要引用完整性 → 关系型数据库原生外键能力

自定义字段增删改涉及多张元数据表同步更新 → ACID 事务避免元数据不一致

Schema 设计总览
核心思路：字段定义与字段值分离，用独立表记录字段间关联，所有业务表带归属字段，写入前先记恢复日志。

1. entity_types — 实体类型表
列	类型	说明
id	uuid PK	gen_random_uuid()
name	text	如 customer、order
slug	text unique	程序内标识
created_by	uuid FK → users.id	ON DELETE SET NULL
updated_by	uuid FK → users.id	ON DELETE SET NULL
created_at	timestamptz	now()
updated_at	timestamptz	now()
2. field_definitions — 字段定义表
列	类型	说明
id	uuid PK	
entity_type_id	uuid FK → entity_types	字段挂载的实体类型
name	text	显示名
slug	text	与 entity_type_id 联合唯一
data_type	text	text / number / boolean / date / reference / select
config	jsonb	类型相关配置（select 选项、number min/max、text regex 等）
is_required	boolean	
sort_order	integer	表单排序
created_by	uuid FK → users.id	ON DELETE SET NULL
updated_by	uuid FK → users.id	ON DELETE SET NULL
约束：@@unique([entityTypeId, slug])

3. field_relations — 字段关联表
列	类型	说明
id	uuid PK	
source_field_id	uuid FK → field_definitions	发起关联的字段（data_type 应为 reference）
target_entity_type_id	uuid FK → entity_types	被引用的实体类型
target_field_id	uuid FK → field_definitions (nullable)	可选：限定引用目标实体的哪个字段
relation_type	text	one_to_one / one_to_many / many_to_many
on_delete	text	restrict / cascade / set_null
created_by / updated_by	uuid FK → users.id	ON DELETE SET NULL
4. field_values — 字段值表
EAV 模式变体，分列存储避免类型丢失。

列	类型	说明
id	uuid PK	
entity_id	uuid	被挂载的实体记录 ID
entity_type_id	uuid FK → entity_types	冗余，便于按类型查询
field_id	uuid FK → field_definitions	
value_text	text	文本/日期/select 选项值
value_number	numeric	数值
value_boolean	boolean	
value_reference_id	uuid	data_type = reference 时存目标实体 ID
created_by	uuid FK → users.id	ON DELETE SET NULL，业务写入必非空
updated_by	uuid FK → users.id	ON DELETE SET NULL
约束：@@unique([entityId, fieldId])

5. relation_index — 关系索引表（可选但推荐）
列	类型
source_entity_id	uuid
source_field_id	uuid
target_entity_id	uuid
target_entity_type_id	uuid
加速"谁引用了我"的反向查找。

6. write_recovery_logs — 写入恢复日志表
目的：写入失败后的数据恢复依据，为未来分流/sharding 迁移失败、事务提交丢失、主从切换写入丢失等场景提供可重放的原始意图。

列	类型	说明
id	uuid PK	
idempotency_key	text unique	幂等键，防重放重复写入
table_name	text	目标表名
record_id	uuid (nullable)	目标记录 ID
entity_id	uuid (nullable)	所属实体 ID
action	text	INSERT / UPDATE / DELETE
payload	jsonb	用户原始输入（完整、未转换），恢复核心
before_snapshot	jsonb	写入前行快照（UPDATE/DELETE 必需）
status	text	pending / succeeded / failed / recovered
error_code	text	失败错误码
error_message	text	失败原因摘要
retry_count	integer	重放次数，默认 0
shard_key	text (nullable)	预留：分流目标分片标识
user_id	uuid FK → users.id (nullable)	操作人，系统任务为 null
actor_type	text	user / system / api_key
request_ip	inet	来源 IP
created_at	timestamptz	意图记录时间
completed_at	timestamptz	写入确认时间
状态机：

text
pending ──写入成功──> succeeded
   │
   └──写入失败──> failed ──重放成功──> recovered
                    │
                    └──重放失败──> failed（retry_count++）
7. 用户系统（Auth.js + Prisma Adapter）
users：id uuid PK、email unique（小写）、name、password_hash（OAuth 用户为 null）、role（admin/editor/viewer，默认 viewer）、is_active、created_at、updated_at

accounts / verification_tokens：按 Auth.js 官方 Prisma schema 定义，不自行改列名

会话策略用 JWT，sessions 表可不建（自托管多实例无需共享 session 存储）

角色能力矩阵：

操作	admin	editor	viewer
管理用户	✅	❌	❌
增删改 entity_types / field_definitions / field_relations	✅	❌	❌
写 field_values	✅	✅	❌
读所有数据	✅	✅	✅
查看恢复日志	✅	❌	❌
触发重放恢复任务	✅	❌	❌
索引策略
sql
-- 字段值查询
CREATE INDEX idx_field_values_entity ON field_values (entity_id);
CREATE INDEX idx_field_values_created_by ON field_values (created_by);

-- 恢复日志
CREATE INDEX idx_recovery_status_retry ON write_recovery_logs (status, retry_count, created_at)
  WHERE status IN ('pending', 'failed');
CREATE UNIQUE INDEX idx_recovery_idempotency ON write_recovery_logs (idempotency_key);
CREATE INDEX idx_recovery_entity ON write_recovery_logs (entity_id, created_at DESC);
CREATE INDEX idx_recovery_user ON write_recovery_logs (user_id, created_at DESC);
CREATE INDEX idx_recovery_created ON write_recovery_logs (created_at);

-- 用户
CREATE UNIQUE INDEX idx_users_email ON users (lower(email));
EAV 模式取舍：查询模式以"按实体取全部字段"为主 → 建 (entity_id) 索引；以"按字段值筛选实体"为主 → 建 (field_id, value_text) / (field_id, value_number)。两者都建会拖慢写入，按实际查询频率取舍，不要无脑全建。

架构约束
Redis 只做读缓存
定位是读路径加速：Next.js ISR/页面缓存、fetch 缓存、频繁读取的查询结果

禁止将 Redis 作为主存储、写入队列或恢复日志存储

缓存失效用 TTL + 主动 revalidateTag / revalidatePath

Redis 故障时应用必须降级可用

网络拓扑
proxy 网络：NPM ↔ Next.js

internal 网络：Next.js ↔ Postgres / Redis

只有 NPM 发布 80/443 到宿主机；NPM 管理端口 81 绑定 127.0.0.1:81

NPM 通过容器名 nextjs:3000 转发，应用端口不暴露到宿主机

