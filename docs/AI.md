> 所属层级：L1。触发条件：AI/LLM/embedding/对话 AI/ai_jobs/worker。上级索引：CLAUDE.md。

# AI 集成

## 定位

AI 是**数据的消费者与建议者，不是新的数据来源或写入路径**。所有 AI 产出的写入必须走既有 `withRecovery` + `requireRole` 链路；AI 只读时走既有读取逻辑。

## 角色（Role）划分

| Role | 职责 | 读/写 | 建议 provider |
|---|---|---|---|
| `maintainer` | 数据管理：schema 建议、异常侦测、清理建议 | 只读 + 产出建议（人工确认后写） | 本地 Ollama（批次） |
| `extractor` | 用户输入 → 结构化写入意图（Zod 校验） | 产出写入意图，经 withRecovery 落库 | 本地 Ollama（即时/队列） |
| `retriever` | 消化消息 → 在 DB 找对应实体 | 只读，回传 entity_id 列表 | 本地 Ollama |
| `conversational` | 只与用户对话，精确、不加内容 | **只读**后台组装好的结构化结果，**无写入/检索/DB 工具** | 收费 AI |

**conversational 边界（硬性）**：
- 只接收「用户消息 + 后台组装的结构化结果」→ 组话返回
- **无 DB 访问、无写入工具、无检索工具**；拿不到的东西不能说
- 组装层 `lib/ai/assemble.ts` 是唯一把 DB 结果转成 conversational 输入的入口，便于审计与测试
- 测试须断言：conversational 输出不超出传入结构化结果（防幻觉）

## Provider 抽象（不绑死供应商）
lib/ai/
provider.ts # 接口：generate(structured) / embed / chat
providers/
ollama.ts # 本地（默认，随项目走）
openai-compatible.ts # 收费（多数相容）
roles/
maintainer.ts
extractor.ts
retriever.ts
conversational.ts
assemble.ts # DB 结果 → conversational 输入（唯一入口）
worker.ts # 队列消费逻辑（两种入口共用）
router.ts # 依 role + 配置选 provider；失败降级

text

- 本地 AI **默认随项目 compose 走**（加入 `internal` 网络，不发布端口）
- 服务器能力到上限时可改为**独立容器 + port 方式**——两种部署方式都支持，切换只改配置不改代码
- 环境变量：`AI_PROVIDER_LOCAL`、`AI_PROVIDER_CLOUD`、`OLLAMA_BASE_URL`、`OPENAI_API_KEY` 等，**凭证从 env 注入，禁止硬编码**

## 即时性设计（队列 + Redis 缓存）

- **Redis 只做结果缓存**（只读加速），**禁止**当队列或任务状态存储
- **队列用 PostgreSQL 表 `ai_jobs`**（见 SCHEMA.md），状态机类比 write_recovery_logs
- 流程：相同输入 → Redis 命中直接返回；未命中 → 入 `ai_jobs`（pending）→ worker 处理 → 结果写回 Redis + 标记 succeeded → 前端轮询/SSE 取结果
- 输入指纹作缓存 key：`sha256(role + normalized_input)`
- Redis 故障降级：未命中直接同步处理或返回「处理中」，**不抛错**

## Worker 消费方式（渐进）

- **阶段一**：Next.js Route Handler 轮询（`/api/ai-jobs/process`），`FOR UPDATE SKIP LOCKED` 防重复；不新增容器
- **阶段二**：独立 worker 容器（同镜像不同 entrypoint），常驻消费；切换只改 compose + 配置，代码不变（逻辑在 `lib/ai/worker.ts`）
- 两阶段共用 `lib/ai/worker.ts`，入口不同

## 与硬约束的边界

- **无状态**：AI 对话上下文存 MongoDB `messages`（见 CONVERSATION.md），**禁止** Redis/DB session
- **写入**：extractor 输出经 `write_recovery_logs`，`actor_type='ai'`，`user_id` 继承触发用户
- **跨库**：retriever 涉及 PostgreSQL 实体 + MongoDB 对话时，**禁止跨库原子事务**，应用层用 `entity_id` 字符串关联
- **校验**：extractor/maintainer 输出必须 Zod 校验，失败不写入、记 `failed`
- **降级**：本地 AI 挂 → extractor/maintainer 暂停或规则式降级；收费 AI 挂 → conversational 返回「系统忙碌」而非乱答

## 检索策略（分阶段）

- **阶段一（当前）**：关键字 + JSONB 检索（`value_text` / `value_json`），不引入向量
- **阶段二（后续）**：按需引入向量检索（pgvector），届时更新本文档与 SCHEMA.md
- **禁止**现在无脑建 GIN/向量索引（对齐 SCHEMA.md 的 value_json 索引规则）

## 禁止事项

- **禁止** AI 直接写 `field_values` 或任何业务表（必须经 withRecovery）
- **禁止** Redis 当 AI 队列/任务状态/恢复日志
- **禁止** conversational 拥有写入/检索工具或直接查库
- **禁止**跨 PostgreSQL 与 MongoDB 原子事务
- **禁止** AI 输出未经 Zod 校验就落库
- **禁止** payload 存 AI 转换后数据（存原始输入 + AI 原始输出 + 校验结果）