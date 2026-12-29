
---

## 4. `docs/RECOVERY_LOG.md`

```markdown
> 所属层级：L1。触发条件：写入逻辑、恢复重放。上级索引：CLAUDE.md。

# 写入恢复日志规则

## 用途

**写入失败后的数据恢复依据**，不是合规审计。场景：分流/sharding 迁移失败、事务提交丢失、主从切换写入丢失、应用校验通过但数据库约束拒绝、网络分区超时未提交。

## 写入顺序：先记意图，再写数据

**禁止**先写业务数据再记 log。必须：

1. 事务外**先插入** `write_recovery_logs`，`status = 'pending'`，写入完整 `payload`
2. 执行实际业务写入（事务内）
3. 成功 → 更新 `status = 'succeeded'`，`completedAt = now()`
4. 失败 → 更新 `status = 'failed'`，记录 `errorCode`、`errorMessage`

- 步骤 1 与 2 间进程崩溃 → 残留 `pending`，恢复任务扫描超时转 `failed`，payload 不丢
- 事务回滚 → 标记 `failed`，payload 可重放
- `idempotency_key` 服务端生成（`crypto.randomUUID()`），重放前检查未 `succeeded`

## 重放机制

- 恢复任务（cron/手动）扫描 `status = 'failed'` 且 `retry_count < MAX_RETRY`
- 重放用 `payload` 重新构造写入，**校验 `idempotency_key` 未成功过**
- 成功 → `recovered`；失败 → `retry_count++`，超上限转人工
- `shard_key` 分流后路由到正确分片重放
- 重放数据 `created_by` 继承原日志 `user_id`，`actor_type = 'system'`

## 禁止事项

- **禁止** `payload` 存转换后数据（如 Prisma 插入对象），必须存用户原始输入
- **禁止** Redis 存恢复日志
- **禁止**对 `write_recovery_logs` 自身做恢复记录（避免递归）
- **禁止** `succeeded` 后立即物理删除，保留至少 24h
- **禁止**重放跳过 `idempotency_key` 检查
- **禁止** `payload` 存密码、token、密钥明文
- **禁止** payload 存 AI 转换后数据；AI 产生写入时 payload 存「用户原始输入 + AI 原始输出 + Zod 校验结果」
- **禁止** AI 绕过 withRecovery 直接写业务表