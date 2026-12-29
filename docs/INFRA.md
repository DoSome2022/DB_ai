> 所属层级：L1。触发条件：Docker/NPM/Redis/MongoDB/部署。上级索引：CLAUDE.md。

# 基础设施

## 安全响应头

`next.config.js` 的 `headers()` 为全站配置：

```js
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  ...(process.env.NODE_ENV === "production"
    ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }]
    : []),
  { key: "Content-Security-Policy-Report-Only", value: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'" },
]
module.exports = {
  output: "standalone",
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }]
  },
}
CSP 先用 Report-Only 观察后收紧；HSTS 仅生产 HTTPS 启用。

网络拓扑
proxy 网络：NPM ↔ Next.js

internal 网络：Next.js ↔ PostgreSQL / Redis / MongoDB

只有 NPM 发布 80/443；管理端口 81 绑 127.0.0.1:81

PostgreSQL、Redis、MongoDB 均不发布端口到宿主机

Redis 缓存实现
多实例自托管用 Redis 共享缓存处理器，推荐 @mirunamu/next-redis-cache 或自实现 cacheHandler

cacheMaxMemorySize: 0，强制所有实例从 Redis 读

单条 Redis 命令超时 ≤ 2s，连接失败降级到构建输出/数据库直查

allkeys-lru 淘汰策略，maxmemory 256mb

禁止 Redis 暴露到 proxy 网络或宿主机

MongoDB 容器（仅对话记录）
独立容器加入 internal 网络，不发布端口到宿主机

镜像建议 mongo:7，启用副本集（--replSet rs0）以支持事务与变更流；单节点开发环境可用 rs.initiate() 初始化

连接串 MONGODB_URI 指向 mongodb://mongo:27017/conversations?replicaSet=rs0

数据卷持久化：./mongo/data:/data/db

健康检查：mongosh --eval "db.adminCommand('ping')"

不加入 proxy 网络，只由 Next.js 通过 internal 网络访问

认证：生产环境启用 MONGO_INITDB_ROOT_USERNAME / MONGO_INITDB_ROOT_PASSWORD，凭证从 .env 注入

Docker Compose 要点
Next.js 多阶段 Dockerfile，最终 node:22-alpine，非 root 用户 nextjs（UID 1001）

output: "standalone"，只复制 .next/standalone、.next/static、public

环境变量通过 environment 注入，不在构建阶段写入（NEXT_PUBLIC_* 除外）

健康检查 /api/health 验证 PostgreSQL、Redis、MongoDB 三者可达

Redis、PostgreSQL、MongoDB 均不发布端口；NPM 管理端口只绑 127.0.0.1:81

NPM 的 data 与 letsencrypt 卷持久化

PostgreSQL 卷持久化：./postgres/data:/var/lib/postgresql/data

Redis 卷持久化（可选，缓存场景可不需要；若启用 ./redis/data:/data）

MongoDB 卷持久化：./mongo/data:/data/db

容器启动执行 prisma migrate deploy

NPM 配置
字段	值
Forward Hostname	nextjs（容器名）
Forward Port	3000
Websockets	开启
SSL	Let's Encrypt，Force SSL + HTTP/2
502 排查：同 proxy 网络、容器名拼写

证书失败：A 记录、80 端口可达（HTTP-01）

端口冲突：sudo ss -tlnp | grep ':80 '

环境变量清单
变量	用途	示例
DATABASE_URL	PostgreSQL 连接串	postgres://user:pass@postgres:5432/app
REDIS_URL	Redis 连接串	redis://redis:6379
MONGODB_URI	MongoDB 连接串	mongodb://mongo:27017/conversations?replicaSet=rs0
AUTH_SECRET	JWT 签名密钥	随机长字符串
NODE_ENV	运行环境	production
text

---

## 同步需要改的其他文件（小改）

### `docs/ARCHITECTURE.md` 的网络拓扑段落

原：


- `internal` 网络：Next.js ↔ Postgres / Redis



| AI_PROVIDER_LOCAL | 本地 AI provider | ollama |
| AI_PROVIDER_CLOUD | 收费 AI provider | openai-compatible |
| OLLAMA_BASE_URL | Ollama 地址 | http://ollama:11434 |
| OPENAI_API_KEY | 收费 AI 密钥 | 随机长字符串 |
Ollama 部署段：

markdown
## Ollama 容器

- 默认随项目 compose 走，加入 `internal` 网络，**不发布端口到宿主机**
- 服务器能力到上限时可改为独立容器 + port 方式；两种部署方式都支持，切换只改配置
- 数据卷持久化模型
- 不加入 proxy 网络，只由 Next.js 通过 internal 网络访问
Worker 段（阶段一不新增容器，阶段二加）：

markdown
## AI Worker

- 阶段一：Route Handler 轮询 `/api/ai-jobs/process`，不新增容器
- 阶段二：独立 worker 容器（同镜像不同 entrypoint），常驻消费
- 两阶段共用 `lib/ai/worker.ts`