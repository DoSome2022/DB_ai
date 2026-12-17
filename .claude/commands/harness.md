Harness 工具：项目建立注意事项
以下为 Claude 建立本项目时必须遵守的规则清单。

环境与初始化
□ create-next-app 初始化 Next.js 16，App Router 模式
□ 安装：prisma、@prisma/client、next-auth@beta、@auth/prisma-adapter、@neondatabase/serverless 或 pg、ioredis、zod、bcrypt（或 argon2）
□ DATABASE_URL、REDIS_URL、AUTH_SECRET 写入 .env.local，.env.local 加入 .gitignore
□ Prisma 用 pg 驱动连接 Docker 内 Postgres；连接串指向 postgres:5432
□ prisma generate 加入 postinstall 或构建步骤
Prisma 实现规则
□ 所有表主键 String @id @default(uuid())，字段用 @map 映射到 snake_case 列名
□ 用 @@map 映射表名到 snake_case
□ field_definitions：@@unique([entityTypeId, slug])
□ field_values：@@unique([entityId, fieldId])
□ field_values.entityTypeId 冗余字段必须随 entityId 同步写入
□ config 用 Prisma Json 类型，写入前用 Zod 按 dataType 分支校验
□ dataType = reference 的字段，valueReferenceId 必须非空，写入前校验目标实体存在
□ 用户关联用 onDelete: SetNull，禁止 Cascade（保留数据归属历史）
□ on_delete 关联行为在应用层实现，删除实体前检查 relation_index
迁移与开发流程
□ 开发期用 prisma migrate dev，生产环境用 prisma migrate deploy
□ 禁止在生产环境用 prisma db push
□ 迁移文件提交到版本控制
□ 每次 schema 变更后跑 prisma generate，检查类型是否破坏现有查询
□ 容器启动时执行 prisma migrate deploy 而非 migrate dev
写入恢复日志规则（核心）
写入顺序：先记意图，再写数据
□ 禁止先写业务数据再记 log。必须：
事务外先插入 write_recovery_logs，status = 'pending'，写入完整 payload
执行实际业务写入（事务内）
成功 → 更新 log status = 'succeeded'，completedAt = now()
失败 → 更新 log status = 'failed'，记录 errorCode、errorMessage
□ 步骤 1 与 2 之间进程崩溃 → 残留 pending，恢复任务扫描超时记录转 failed，payload 不丢
□ 事务回滚 → 标记 failed，payload 可重放
□ idempotency_key 服务端生成（crypto.randomUUID()），重放前检查该 key 未 succeeded
重放机制
□ 恢复任务（cron 或手动）扫描 status = 'failed' 且 retry_count < MAX_RETRY
□ 重放用 payload 重新构造写入，校验 idempotency_key 未成功过
□ 成功 → status = 'recovered'；失败 → retry_count++，超上限转人工
□ shard_key 在分流后用于路由到正确分片重放
□ 重放写入的数据，created_by 继承原日志 user_id，actor_type = 'system'
禁止事项
□ 禁止 payload 存转换后的数据（如 Prisma 插入对象），必须存用户原始输入，转换逻辑重放时重新执行
□ 禁止用 Redis 存恢复日志
□ 禁止对 write_recovery_logs 自身做恢复记录（避免递归）
□ 禁止 succeeded 后立即物理删除，保留至少 24h 再清理
□ 禁止重放时跳过 idempotency_key 检查
□ 禁止 payload 中存密码、token、密钥明文，写入前脱敏
用户系统规则
认证
□ Auth.js v5 + Prisma Adapter，JWT 会话策略
□ AUTH_SECRET 环境变量注入，禁止硬编码
□ 密码用 bcrypt/argon2 哈希，禁止明文或可逆加密
□ 登录失败统一返回"邮箱或密码错误"，不泄露邮箱是否存在
□ 首个 admin 通过 seed 脚本创建，凭证从环境变量读，不写死代码
□ 角色变更后旧 JWT 需在 TTL（≤ 15 分钟）内失效或强制刷新
权限
□ 权限校验在 Server Action / Route Handler 入口执行，不依赖 UI 隐藏
□ 统一 requireRole(session, ['admin']) 守卫函数，禁止散落 if (session.role === ...)
□ viewer 写 field_values 返回 403；未登录返回 401
□ 禁止客户端权限判断作为唯一防线
数据归属
□ INSERT 时 created_by 和 updated_by 都设为当前用户 ID
□ UPDATE 只更新 updated_by，created_by 不变
□ 系统任务 updated_by 留 null，actor_type = 'system'
□ field_values.created_by 必须非空；系统重放继承原始日志 user_id
□ 禁止信任客户端传入的用户 ID，一律从 auth() 取 session.user.id
Redis 缓存实现规则
□ 多实例自托管用 Redis 共享缓存处理器，推荐 @mirunamu/next-redis-cache 或自实现 cacheHandler
□ cacheMaxMemorySize: 0，强制所有实例从 Redis 读
□ 单条 Redis 命令超时 ≤ 2s，连接失败降级到构建输出/数据库直查
□ Redis 用 allkeys-lru 淘汰策略，maxmemory 256mb
□ 禁止 Redis 暴露到 proxy 网络或宿主机
Docker Compose 配置要点
□ Next.js 多阶段 Dockerfile，最终基于 node:22-alpine，非 root 用户 nextjs（UID 1001）
□ output: "standalone"，只复制 .next/standalone、.next/static、public
□ 环境变量通过 environment 注入，不在构建阶段写入（NEXT_PUBLIC_* 除外）
□ 健康检查端点 /api/health 验证 Redis 与数据库可达
□ Redis 不发布端口；NPM 管理端口只绑 127.0.0.1:81
□ NPM 的 data 与 letsencrypt 卷必须持久化
NPM 配置规则
字段	值
Forward Hostname	nextjs（容器名）
Forward Port	3000
Websockets	开启
SSL	Let's Encrypt，Force SSL + HTTP/2
502 排查：检查同 proxy 网络、容器名拼写

证书失败：A 记录指向、80 端口可达（HTTP-01 验证）

端口冲突：sudo ss -tlnp | grep ':80 '

禁止事项（汇总）
□ 禁止用 MongoDB 或纯文档数据库替代 Postgres
□ 禁止应用层手写 join 替代 field_relations 关系约束
□ 禁止 field_values 所有值塞进单个 text 列
□ 禁止未建索引对 field_values 做跨实体聚合
□ 禁止跳过 Zod 校验直接写 config JSONB
□ 禁止用 CASCADE 删除用户关联数据
□ 禁止 Redis 存业务数据或恢复日志
交付前验证清单
数据库与自定义字段
□ 创建 entity_type，挂载 3 种以上 data_type 字段，写入读回成功
□ 创建 reference 字段指向另一实体，relation_index 正确记录
□ 删除被引用实体时 on_delete = restrict 正确阻断
□ 查询某实体全部字段无 N+1（检查查询日志）
恢复日志
□ 模拟写入失败（唯一约束冲突）：status = 'failed'，payload 与用户输入一致
□ 修复后触发重放：变为 recovered，业务数据正确恢复
□ 重复提交同一 idempotency_key：不产生重复业务数据
□ 写入中 kill 进程：重启后恢复任务将超时 pending 转 failed，payload 完整可重放
□ payload 仅原始用户输入，不含转换后对象
□ 恢复任务扫描走 idx_recovery_status_retry（EXPLAIN 验证）
用户系统
□ 未登录写接口 401，viewer 写接口 403
□ 创建 field_values 后 created_by/updated_by 为当前用户 ID
□ 更新后 created_by 不变，updated_by 为更新者
□ 删除用户后数据仍存在，created_by 为 null，日志保留原 user_id
□ 修改角色后旧 JWT 在 TTL 内失效或刷新生效
□ 登录失败响应不区分"邮箱不存在"与"密码错误"
□ 重放数据 created_by 继承原日志 user_id，actor_type = 'system'
基础设施
□ docker compose up -d 后 NPM、Next.js、Postgres、Redis 均 healthy
□ curl -I http://localhost/api/health 返回 200，含 redis: connected 与 db: connected
□ 通过 NPM 域名访问，HTTPS 有效，Force SSL 生效
□ 停止 Redis 后应用仍可响应（降级），不返回 500
□ 只有 NPM 发布宿主机端口（80/443/127.0.0.1:81）
□ Next.js 容器内 REDIS_URL 指向 redis://redis:6379，DATABASE_URL 指向 postgres://...@postgres:5432/...
□ NPM 卷在 down && up 后配置与证书保留
□ 容器启动时执行 prisma migrate deploy 成功