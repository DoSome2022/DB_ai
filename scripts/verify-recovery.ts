// 寫入恢復機制冒煙測試（對應 harness 交付前驗證清單）
// 執行：npm run verify（需先 docker compose up -d postgres）
// 每項輸出 ✅/❌，任一失敗 exit code 非零。

import '../src/lib/env.js';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { prisma } from '../src/lib/db';
import { writeWithRecovery } from '../src/lib/recovery/intent';
import { replayLog, sweepPending, sweepReplay } from '../src/lib/recovery/replay';
import { sanitizePayload } from '../src/lib/recovery/errors';
import { validateConfig, validateValue, ValidationError } from '../src/lib/validation/field-config';
import { executeFieldValuesWrite } from '../src/lib/field-values/write';
import { MAX_REPLAY_RETRY, TABLE_FIELD_VALUES } from '../src/lib/constants';
import type { Prisma } from '../src/generated/prisma/client';
import type { WriteContext, WriteExecutor } from '../src/lib/recovery/types';

interface Check {
  name: string;
  pass: boolean;
  detail?: string;
}
const checks: Check[] = [];

function check(name: string, pass: boolean, detail?: string): void {
  checks.push({ name, pass, detail });
  console.log(`${pass ? '✅' : '❌'} ${name}${!pass && detail ? ` — ${detail}` : ''}`);
}

function isValidationError(err: unknown, code?: string): boolean {
  return err instanceof ValidationError && (code === undefined || err.code === code);
}

/** 與 registry 註冊相同的 field_values 執行器（重放與正常寫入同一邏輯） */
const fvInsert: WriteExecutor = (tx, p, c) => executeFieldValuesWrite(tx, p, c, 'INSERT');
const fvUpdate: WriteExecutor = (tx, p, c) => executeFieldValuesWrite(tx, p, c, 'UPDATE');
const fvDelete: WriteExecutor = (tx, p, c) => executeFieldValuesWrite(tx, p, c, 'DELETE');

async function main(): Promise<void> {
  // ─── 準備：測試用戶 + 清場 + 建 entity_type / 欄位 / 關聯 ──────
  const user = await prisma.user.upsert({
    where: { email: 'verify-recovery@local' },
    create: { email: 'verify-recovery@local', name: 'Verify User', role: 'admin' },
    update: {},
  });
  const ctx: WriteContext = { userId: user.id, actorType: 'user', requestIp: '203.0.113.7' };

  // 清場（依 FK 順序），保留 users
  await prisma.relationIndex.deleteMany();
  await prisma.fieldValue.deleteMany();
  await prisma.writeRecoveryLog.deleteMany();
  await prisma.fieldRelation.deleteMany();
  await prisma.fieldDefinition.deleteMany();
  await prisma.entityType.deleteMany();

  const customer = await prisma.entityType.create({ data: { name: 'customer', slug: 'customer', createdBy: user.id } });
  const nameField = await prisma.fieldDefinition.create({
    data: { entityTypeId: customer.id, name: 'name', slug: 'name', dataType: 'text', isRequired: true, sortOrder: 1, createdBy: user.id },
  });
  const scoreField = await prisma.fieldDefinition.create({
    data: { entityTypeId: customer.id, name: 'score', slug: 'score', dataType: 'number', config: { min: 0, max: 100 }, sortOrder: 2, createdBy: user.id },
  });
  const activeField = await prisma.fieldDefinition.create({
    data: { entityTypeId: customer.id, name: 'active', slug: 'active', dataType: 'boolean', sortOrder: 3, createdBy: user.id },
  });
  const planField = await prisma.fieldDefinition.create({
    data: { entityTypeId: customer.id, name: 'plan', slug: 'plan', dataType: 'select', config: { options: ['free', 'pro'] }, sortOrder: 4, createdBy: user.id },
  });
  const referralField = await prisma.fieldDefinition.create({
    data: { entityTypeId: customer.id, name: 'referral', slug: 'referral', dataType: 'reference', sortOrder: 5, createdBy: user.id },
  });
  const profileField = await prisma.fieldDefinition.create({
    data: {
      entityTypeId: customer.id, name: 'profile', slug: 'profile', dataType: 'json', sortOrder: 6, createdBy: user.id,
      config: {
        schema: { type: 'object', properties: { bio: { type: 'string' }, age: { type: 'integer' } }, required: ['bio'] },
        indexKeys: ['meta.source'],
      },
    },
  });
  await prisma.fieldRelation.create({
    data: { sourceFieldId: referralField.id, targetEntityTypeId: customer.id, relationType: 'one_to_one', onDelete: 'restrict', createdBy: user.id },
  });

  const entityA = randomUUID();
  const entityB = randomUUID();
  const entityC = randomUUID();
  const entityD = randomUUID();
  const entityE = randomUUID();

  const payloadFor = (entityId: string, fieldId: string, value: unknown) => ({
    entityId,
    entityTypeId: customer.id,
    fieldId,
    value,
  });
  const asJson = (v: unknown): Prisma.InputJsonValue => v as Prisma.InputJsonValue;

  // ─── T1 成功寫入：意圖先記、成功後 succeeded ────────────────────
  const r1 = await writeWithRecovery({
    tableName: TABLE_FIELD_VALUES, action: 'INSERT', entityId: entityA, ctx,
    payload: payloadFor(entityA, nameField.id, 'Alice'), execute: fvInsert,
  });
  const log1 = await prisma.writeRecoveryLog.findUnique({ where: { id: r1.logId } });
  const row1 = await prisma.fieldValue.findUnique({ where: { entityId_fieldId: { entityId: entityA, fieldId: nameField.id } } });
  check('T1 INSERT 成功且日誌 succeeded', r1.ok && log1?.status === 'succeeded' && log1.completedAt !== null);
  check(
    'T1 值讀回正確、created_by/entity_type_id 同步',
    row1?.valueText === 'Alice' && row1.createdBy === user.id && row1.entityTypeId === customer.id,
    `value=${row1?.valueText} createdByOk=${row1?.createdBy === user.id}`,
  );

  // 其他型別欄位寫入（number / boolean / select）
  await writeWithRecovery({
    tableName: TABLE_FIELD_VALUES, action: 'INSERT', entityId: entityA, ctx,
    payload: payloadFor(entityA, scoreField.id, 85.5), execute: fvInsert,
  });
  await writeWithRecovery({
    tableName: TABLE_FIELD_VALUES, action: 'INSERT', entityId: entityA, ctx,
    payload: payloadFor(entityA, activeField.id, true), execute: fvInsert,
  });
  await writeWithRecovery({
    tableName: TABLE_FIELD_VALUES, action: 'INSERT', entityId: entityA, ctx,
    payload: payloadFor(entityA, planField.id, 'free'), execute: fvInsert,
  });
  const rowScore = await prisma.fieldValue.findUnique({ where: { entityId_fieldId: { entityId: entityA, fieldId: scoreField.id } } });
  const rowActive = await prisma.fieldValue.findUnique({ where: { entityId_fieldId: { entityId: entityA, fieldId: activeField.id } } });
  const rowPlan = await prisma.fieldValue.findUnique({ where: { entityId_fieldId: { entityId: entityA, fieldId: planField.id } } });
  check(
    'T1b number/boolean/select 分列儲存讀回正確',
    Number(rowScore?.valueNumber) === 85.5 && rowActive?.valueBoolean === true && rowPlan?.valueText === 'free',
    `score=${rowScore?.valueNumber} active=${rowActive?.valueBoolean} plan=${rowPlan?.valueText}`,
  );

  // ─── T2 UPDATE：beforeSnapshot 必需、created_by 不變 ────────────
  const before2 = await prisma.fieldValue.findUnique({ where: { entityId_fieldId: { entityId: entityA, fieldId: nameField.id } } });
  const r2 = await writeWithRecovery({
    tableName: TABLE_FIELD_VALUES, action: 'UPDATE', entityId: entityA, ctx,
    beforeSnapshot: { id: before2?.id, valueText: before2?.valueText },
    payload: payloadFor(entityA, nameField.id, 'Alice Updated'), execute: fvUpdate,
  });
  const row2 = await prisma.fieldValue.findUnique({ where: { entityId_fieldId: { entityId: entityA, fieldId: nameField.id } } });
  check('T2 UPDATE 成功', r2.ok && row2?.valueText === 'Alice Updated', row2?.valueText ?? undefined);
  check('T2 created_by 不變、updated_by 為更新者', row2?.createdBy === user.id && row2?.updatedBy === user.id);
  const log2 = await prisma.writeRecoveryLog.findUnique({ where: { id: r2.logId } });
  check('T2 before_snapshot 已記入日誌', log2?.beforeSnapshot !== null && log2?.beforeSnapshot !== undefined);

  // ─── T3 校驗失敗：payload 保留、敏感欄位脫敏 ───────────────────
  const sensitivePayload = { ...payloadFor(entityA, planField.id, 'enterprise'), password: 'supersecret' };
  const r3 = await writeWithRecovery({
    tableName: TABLE_FIELD_VALUES, action: 'INSERT', entityId: entityA, ctx,
    payload: sensitivePayload, execute: fvInsert,
  });
  const log3 = await prisma.writeRecoveryLog.findUnique({ where: { id: r3.logId } });
  const expected3 = sanitizePayload(sensitivePayload);
  check('T3 值校驗失敗 → failed + INVALID_VALUE', !r3.ok && log3?.status === 'failed' && r3.errorCode === 'INVALID_VALUE', r3.errorCode);
  check('T3 payload 與用戶原始輸入一致（僅脫敏）', isDeepStrictEqual(log3?.payload, expected3));
  check('T3 敏感欄位已脫敏', (log3?.payload as { password?: string })?.password === '[REDACTED]');

  // ─── T4 唯一約束衝突（通用 execute 模擬）───────────────────────
  const r4 = await writeWithRecovery({
    tableName: 'entity_types', action: 'INSERT', ctx,
    payload: { name: 'Duplicate', slug: 'customer' },
    execute: async (tx, p) => {
      await tx.entityType.create({ data: { name: p.name as string, slug: p.slug as string } });
      return {};
    },
  });
  const log4 = await prisma.writeRecoveryLog.findUnique({ where: { id: r4.logId } });
  check(
    'T4 唯一約束衝突 → failed + P2002、payload 保留',
    !r4.ok && log4?.status === 'failed' && r4.errorCode === 'P2002' && (log4.payload as { slug: string }).slug === 'customer',
    r4.errorCode,
  );

  // ─── T5 reference：目標不存在失敗 → 修復後重放 recovered ───────
  const r5 = await writeWithRecovery({
    tableName: TABLE_FIELD_VALUES, action: 'INSERT', entityId: entityB, ctx,
    payload: payloadFor(entityB, referralField.id, entityC), // entityC 尚無任何欄位值
    execute: fvInsert,
  });
  check('T5 reference 目標不存在 → failed + REFERENCE_TARGET_NOT_FOUND', !r5.ok && r5.errorCode === 'REFERENCE_TARGET_NOT_FOUND', r5.errorCode);

  // 「修復」：寫入目標實體
  await writeWithRecovery({
    tableName: TABLE_FIELD_VALUES, action: 'INSERT', entityId: entityC, ctx,
    payload: payloadFor(entityC, nameField.id, 'Carol'), execute: fvInsert,
  });

  const replay5 = await replayLog(r5.logId);
  const log5 = await prisma.writeRecoveryLog.findUnique({ where: { id: r5.logId } });
  const row5 = await prisma.fieldValue.findUnique({ where: { entityId_fieldId: { entityId: entityB, fieldId: referralField.id } } });
  const ri5 = await prisma.relationIndex.findUnique({ where: { sourceEntityId_sourceFieldId: { sourceEntityId: entityB, sourceFieldId: referralField.id } } });
  check('T5 修復後重放 → recovered', replay5.ok && log5?.status === 'recovered', replay5.reason);
  check('T5 重放資料正確：referral 值 + created_by 繼承原 user_id', row5?.valueReferenceId === entityC && row5?.createdBy === user.id);
  check('T5 relation_index 正確記錄來源/目標/目標類型', ri5?.targetEntityId === entityC && ri5?.targetEntityTypeId === customer.id);
  check('T5 重放後業務資料只有一筆（重放收斂）', (await prisma.fieldValue.count({ where: { entityId: entityB, fieldId: referralField.id } })) === 1);

  // ─── T6 冪等：重複提交同一 idempotency_key（佇列重投場景）──────
  const t6Key = randomUUID();
  const t6Entity = randomUUID();
  const t6Payload = payloadFor(t6Entity, nameField.id, 'Dup');
  const r6a = await writeWithRecovery({
    tableName: TABLE_FIELD_VALUES, action: 'INSERT', entityId: t6Entity, ctx,
    idempotencyKey: t6Key, payload: t6Payload, execute: fvInsert,
  });
  const r6b = await writeWithRecovery({
    tableName: TABLE_FIELD_VALUES, action: 'INSERT', entityId: t6Entity, ctx,
    idempotencyKey: t6Key, payload: t6Payload, execute: fvInsert,
  });
  check('T6 重複提交同 idempotency_key → 冪等成功（第二次未實際寫入）', r6a.ok && r6b.ok && r6b.idempotent === true, `r6b.ok=${r6b.ok} idempotent=${r6b.idempotent}`);
  check('T6 不產生重複業務資料', (await prisma.fieldValue.count({ where: { entityId: t6Entity, fieldId: nameField.id } })) === 1);

  // ─── T7 對已 recovered 日誌重複重放 → 跳過 ─────────────────────
  const replay7 = await replayLog(r5.logId);
  check('T7 重複重放已 recovered 日誌 → 跳過', !replay7.ok && replay7.reason === 'STATUS_RECOVERED', replay7.reason);

  // ─── T8 pending 超時 → 轉 failed、payload 不丟 ─────────────────
  const pendingLog = await prisma.writeRecoveryLog.create({
    data: {
      idempotencyKey: randomUUID(), tableName: TABLE_FIELD_VALUES, action: 'INSERT',
      status: 'pending', payload: asJson(payloadFor(entityE, nameField.id, 'Eve')),
      userId: user.id, actorType: 'user', createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
    },
  });
  const swept = await sweepPending();
  const pendingAfter = await prisma.writeRecoveryLog.findUnique({ where: { id: pendingLog.id } });
  check('T8 pending 超時掃描 → failed + PENDING_TIMEOUT', swept >= 1 && pendingAfter?.status === 'failed' && pendingAfter?.errorCode === 'PENDING_TIMEOUT');
  check('T8 payload 完整保留可重放', (pendingAfter?.payload as { value: string })?.value === 'Eve');

  // ─── T9 retry 上限：超過 MAX_REPLAY_RETRY 轉人工（掃描不拾取）──
  const maxedLog = await prisma.writeRecoveryLog.create({
    data: {
      idempotencyKey: randomUUID(), tableName: TABLE_FIELD_VALUES, action: 'INSERT',
      status: 'failed', retryCount: MAX_REPLAY_RETRY, errorCode: 'X', errorMessage: 'x',
      payload: asJson(payloadFor(randomUUID(), nameField.id, 'Max')), userId: user.id, actorType: 'user',
    },
  });

  // ─── T10 sweepReplay：掃描 failed（retry < MAX）逐一重放 ───────
  const failedLog10 = await prisma.writeRecoveryLog.create({
    data: {
      idempotencyKey: randomUUID(), tableName: TABLE_FIELD_VALUES, action: 'INSERT',
      status: 'failed', errorCode: 'SIMULATED', errorMessage: 'simulated failure',
      payload: asJson(payloadFor(entityD, nameField.id, 'Dana')), userId: user.id, actorType: 'user',
    },
  });
  // 未註冊執行器的表：重放掃描跳過（NO_EXECUTOR）
  const noExecutorLog = await prisma.writeRecoveryLog.create({
    data: {
      idempotencyKey: randomUUID(), tableName: 'no_such_table', action: 'INSERT',
      status: 'failed', errorCode: 'SIMULATED', errorMessage: 'simulated failure',
      payload: asJson({ anything: 'goes' }), userId: user.id, actorType: 'user',
    },
  });

  const results10 = await sweepReplay();
  const rowD = await prisma.fieldValue.findUnique({ where: { entityId_fieldId: { entityId: entityD, fieldId: nameField.id } } });
  const rowE = await prisma.fieldValue.findUnique({ where: { entityId_fieldId: { entityId: entityE, fieldId: nameField.id } } });
  const log10 = await prisma.writeRecoveryLog.findUnique({ where: { id: failedLog10.id } });
  const log3After = await prisma.writeRecoveryLog.findUnique({ where: { id: r3.logId } });
  const log4After = await prisma.writeRecoveryLog.findUnique({ where: { id: r4.logId } });
  const maxedAfter = await prisma.writeRecoveryLog.findUnique({ where: { id: maxedLog.id } });
  check('T10 sweepReplay 重放成功 → recovered、資料正確', log10?.status === 'recovered' && rowD?.valueText === 'Dana' && rowD?.createdBy === user.id);
  check('T10 重放後業務資料僅一筆（不重複）', (await prisma.fieldValue.count({ where: { entityId: entityD, fieldId: nameField.id } })) === 1);
  check('T10 pending 超時轉 failed 的日誌也一併重放成功', rowE?.valueText === 'Eve');
  check('T10 校驗失敗日誌重放仍失敗 → retry_count 遞增', log3After?.retryCount === 1, `retry=${log3After?.retryCount}`);
  // schema 表已註冊執行器：entity_types 的失敗日誌會被真正重放（slug 重複 → P2002 再失敗，retry++）
  check('T10 schema 表日誌重放嘗試並失敗（P2002、retry++）', log4After?.retryCount === 1 && log4After?.status === 'failed', `retry=${log4After?.retryCount} error=${log4After?.errorCode}`);
  check('T10 未註冊執行器的表 → NO_EXECUTOR 跳過', results10.some((r) => r.logId === noExecutorLog.id && r.reason === 'NO_EXECUTOR'));
  check('T10 超過重放上限的日誌不被拾取（轉人工）', maxedAfter?.retryCount === MAX_REPLAY_RETRY && maxedAfter?.status === 'failed');

  // ─── T11 relation_index 反向查找 + DELETE 清理 ─────────────────
  const reverse = await prisma.relationIndex.findMany({ where: { targetEntityId: entityC } });
  check('T11 反向查找「誰引用了我」命中來源', reverse.some((r) => r.sourceEntityId === entityB && r.sourceFieldId === referralField.id));
  const before11 = await prisma.fieldValue.findUnique({ where: { entityId_fieldId: { entityId: entityB, fieldId: referralField.id } } });
  const r11 = await writeWithRecovery({
    tableName: TABLE_FIELD_VALUES, action: 'DELETE', entityId: entityB, ctx,
    beforeSnapshot: { id: before11?.id, valueReferenceId: before11?.valueReferenceId },
    payload: payloadFor(entityB, referralField.id, null), execute: fvDelete,
  });
  const riAfter = await prisma.relationIndex.findUnique({ where: { sourceEntityId_sourceFieldId: { sourceEntityId: entityB, sourceFieldId: referralField.id } } });
  check('T11 DELETE reference 值成功且 relation_index 同步清除', r11.ok && riAfter === null);

  // ─── T12 EXPLAIN：恢復任務掃描走 idx_recovery_status_retry ─────
  // 小表時 planner 偏好 seq scan + sort；灌入具選擇性的資料（多數 succeeded 不進 partial index）再驗證
  const dummyBase = Date.now();
  const dummyRows = Array.from({ length: 2000 }, (_, i) => ({
    idempotencyKey: randomUUID(),
    tableName: TABLE_FIELD_VALUES,
    action: 'INSERT' as const,
    status: (i < 100 ? 'failed' : 'succeeded') as 'failed' | 'succeeded',
    retryCount: i < 100 ? i % 2 : 0,
    payload: asJson({ value: 'dummy' }),
    userId: user.id,
    actorType: 'user' as const,
    createdAt: new Date(dummyBase - i * 1000),
    completedAt: i < 100 ? null : new Date(dummyBase - i * 1000),
  }));
  await prisma.writeRecoveryLog.createMany({ data: dummyRows });
  await prisma.$executeRaw`ANALYZE "write_recovery_logs"`;
  const explainRows = await prisma.$queryRaw<Array<{ 'QUERY PLAN': string }>>`
    EXPLAIN (FORMAT JSON)
    SELECT "id" FROM "write_recovery_logs"
    WHERE "status" = 'failed' AND "retry_count" < ${MAX_REPLAY_RETRY}
    ORDER BY "created_at" ASC`;
  const planText = JSON.stringify(explainRows);
  check('T12 恢復任務掃描走 idx_recovery_status_retry', planText.includes('idx_recovery_status_retry'), planText.slice(0, 140));
  // 清掉測試灌入的資料
  await prisma.writeRecoveryLog.deleteMany({ where: { payload: { equals: asJson({ value: 'dummy' }) } } });

  // ─── T13 單元級：config / 值校驗邊界 ───────────────────────────
  const t13a = (() => { try { validateConfig('select', { options: [] }); return false; } catch (e) { return isValidationError(e, 'INVALID_CONFIG'); } })();
  const t13b = (() => { try { validateConfig('number', { min: 10, max: 1 }); return false; } catch (e) { return isValidationError(e, 'INVALID_CONFIG'); } })();
  const t13c = (() => { try { validateValue('date', null, '2024-13-01'); return false; } catch (e) { return isValidationError(e, 'INVALID_VALUE'); } })();
  const t13d = (() => { try { validateValue('reference', null, 'not-a-uuid'); return false; } catch (e) { return isValidationError(e, 'INVALID_VALUE'); } })();
  check('T13 config/值校驗邊界（select 空選項、min>max、非法日期、非法 uuid）', t13a && t13b && t13c && t13d);

  // ─── T14 json 型別：任意嵌套物件、config.schema 校驗、單值列規則 ──
  const t14a = await writeWithRecovery({
    tableName: TABLE_FIELD_VALUES, action: 'INSERT', entityId: entityA, ctx,
    payload: payloadFor(entityA, profileField.id, {
      bio: 'hello world',
      meta: { source: 'whatsapp', seq: 7 },
      tags: ['a', 'b'],
      nested: { deep: { deeper: true } },
    }),
    execute: fvInsert,
  });
  const row14a = await prisma.fieldValue.findUnique({ where: { entityId_fieldId: { entityId: entityA, fieldId: profileField.id } } });
  check('T14 json 任意嵌套物件寫入成功', t14a.ok, t14a.errorCode);
  check(
    'T14 value_json 內容讀回正確',
    isDeepStrictEqual(row14a?.valueJson, { bio: 'hello world', meta: { source: 'whatsapp', seq: 7 }, tags: ['a', 'b'], nested: { deep: { deeper: true } } }),
    JSON.stringify(row14a?.valueJson),
  );
  check(
    'T14 單值列規則：json 行只有 value_json 非空',
    row14a?.valueJson !== null && row14a?.valueText === null && row14a?.valueNumber === null && row14a?.valueBoolean === null && row14a?.valueReferenceId === null,
  );

  const t14b = await writeWithRecovery({
    tableName: TABLE_FIELD_VALUES, action: 'INSERT', entityId: entityB, ctx,
    payload: payloadFor(entityB, profileField.id, { age: 42 }), // 缺 required 的 bio
    execute: fvInsert,
  });
  check('T14 違反 config.schema（缺 required 鍵）→ failed + INVALID_VALUE', !t14b.ok && t14b.errorCode === 'INVALID_VALUE', t14b.errorCode);

  const t14c = (() => {
    try {
      validateConfig('json', { schema: { type: 'object', properties: { x: { type: 'unknown-type' } } } });
      return false;
    } catch (e) {
      return isValidationError(e, 'INVALID_CONFIG');
    }
  })();
  const t14d = (() => {
    try {
      validateValue('json', null, [1, 2, 3]);
      return false;
    } catch (e) {
      return isValidationError(e, 'INVALID_VALUE');
    }
  })();
  check('T14 config.schema 非法屬性型別 / 陣列值均被拒絕', t14c && t14d);

  // ─── 彙總 ───────────────────────────────────────────────────────
  const failed = checks.filter((c) => !c.pass);
  console.log(`\n${checks.length - failed.length}/${checks.length} 通過`);
  if (failed.length > 0) {
    console.log('失敗項目：');
    for (const c of failed) console.log(`  - ${c.name}${c.detail ? `（${c.detail}）` : ''}`);
  }
  process.exitCode = failed.length > 0 ? 1 : 0;
}

main().catch((err) => {
  console.error('測試執行失敗：', err);
  process.exitCode = 1;
});
