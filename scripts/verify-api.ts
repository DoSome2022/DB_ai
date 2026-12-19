// 讀取 / 實體刪除 on_delete / Schema 管理 / 恢復日誌管理 API 冒煙測試（HTTP 級）
// 前置：docker compose up -d（nextjs 開發端口 127.0.0.1:3000）
// 執行：npm run verify:api

import '../src/lib/env';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { prisma, queryCounter } from '../src/lib/db';
import { getEntityValues } from '../src/lib/field-values/read';
import { hashPassword } from '../src/lib/password';

const BASE = process.env.APP_BASE_URL ?? 'http://127.0.0.1:3000';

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

async function login(email: string, password: string): Promise<string | undefined> {
  const csrfRes = await fetch(`${BASE}/api/auth/csrf`);
  const csrfCookies = csrfRes.headers.getSetCookie();
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  const res = await fetch(`${BASE}/api/auth/callback/credentials`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: csrfCookies.join('; ') },
    body: new URLSearchParams({ csrfToken, email, password, redirect: 'false' }),
    redirect: 'manual',
  });
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('auth_token='));
  return cookie?.split(';')[0]?.slice('auth_token='.length);
}

async function api(method: string, path: string, token?: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { cookie: `auth_token=${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const parsed = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body: parsed };
}

async function main(): Promise<void> {
  // ─── 準備：用戶 + 清場 ──────────────────────────────────────────
  const password = 'verify-api-pass-123';
  const passwordHash = await hashPassword(password);
  const admin = await prisma.user.upsert({
    where: { email: 'verify-admin@local' },
    create: { email: 'verify-admin@local', name: 'Admin', role: 'admin', passwordHash },
    update: { role: 'admin', passwordHash },
  });
  const viewer = await prisma.user.upsert({
    where: { email: 'verify-viewer@local' },
    create: { email: 'verify-viewer@local', name: 'Viewer', role: 'viewer', passwordHash },
    update: { role: 'viewer', passwordHash },
  });
  const adminToken = await login('verify-admin@local', password);
  const viewerToken = await login('verify-viewer@local', password);

  await prisma.relationIndex.deleteMany();
  await prisma.fieldValue.deleteMany();
  await prisma.writeRecoveryLog.deleteMany();
  await prisma.fieldRelation.deleteMany();
  await prisma.fieldDefinition.deleteMany();
  await prisma.entityType.deleteMany();

  // ─── 準備：類型 + 全型別欄位 + 關聯 ────────────────────────────
  const customer = await prisma.entityType.create({ data: { name: 'customer', slug: 'customer', createdBy: admin.id } });
  const nameField = await prisma.fieldDefinition.create({ data: { entityTypeId: customer.id, name: 'name', slug: 'name', dataType: 'text', isRequired: true, sortOrder: 1, createdBy: admin.id } });
  const scoreField = await prisma.fieldDefinition.create({ data: { entityTypeId: customer.id, name: 'score', slug: 'score', dataType: 'number', config: { min: 0, max: 100 }, sortOrder: 2, createdBy: admin.id } });
  const activeField = await prisma.fieldDefinition.create({ data: { entityTypeId: customer.id, name: 'active', slug: 'active', dataType: 'boolean', sortOrder: 3, createdBy: admin.id } });
  const birthdayField = await prisma.fieldDefinition.create({ data: { entityTypeId: customer.id, name: 'birthday', slug: 'birthday', dataType: 'date', sortOrder: 4, createdBy: admin.id } });
  const tagsField = await prisma.fieldDefinition.create({ data: { entityTypeId: customer.id, name: 'tags', slug: 'tags', dataType: 'select', config: { options: ['vip', 'new', 'veteran'], multiple: true }, sortOrder: 5, createdBy: admin.id } });
  const profileField = await prisma.fieldDefinition.create({ data: { entityTypeId: customer.id, name: 'profile', slug: 'profile', dataType: 'json', sortOrder: 6, createdBy: admin.id } });
  const referralField = await prisma.fieldDefinition.create({ data: { entityTypeId: customer.id, name: 'referral', slug: 'referral', dataType: 'reference', sortOrder: 7, createdBy: admin.id } });
  const friendField = await prisma.fieldDefinition.create({ data: { entityTypeId: customer.id, name: 'friend', slug: 'friend', dataType: 'reference', sortOrder: 8, createdBy: admin.id } });
  const spawnField = await prisma.fieldDefinition.create({ data: { entityTypeId: customer.id, name: 'spawn', slug: 'spawn', dataType: 'reference', sortOrder: 9, createdBy: admin.id } });
  await prisma.fieldRelation.create({ data: { sourceFieldId: referralField.id, targetEntityTypeId: customer.id, relationType: 'one_to_one', onDelete: 'restrict', createdBy: admin.id } });
  await prisma.fieldRelation.create({ data: { sourceFieldId: friendField.id, targetEntityTypeId: customer.id, relationType: 'one_to_one', onDelete: 'set_null', createdBy: admin.id } });
  await prisma.fieldRelation.create({ data: { sourceFieldId: spawnField.id, targetEntityTypeId: customer.id, relationType: 'one_to_one', onDelete: 'cascade', createdBy: admin.id } });

  const entityA = randomUUID(); // 被引用
  const entityB = randomUUID(); // referral→A (restrict)
  const entityC = randomUUID(); // friend→A (set_null)
  const entityD = randomUUID(); // spawn→A (cascade)
  const entityE = randomUUID(); // 無引用

  const fv = (entityId: string, fieldId: string, value: unknown) => ({
    entityId, entityTypeId: customer.id, fieldId, value,
  });

  // 直接寫入（走與 executor 相同的驗證路徑，但避免逐筆 API 噪音）
  const { executeFieldValuesWrite } = await import('../src/lib/field-values/write');
  const ctx = { userId: admin.id, actorType: 'user' as const };
  for (const p of [
    fv(entityA, nameField.id, 'Alice'),
    fv(entityB, nameField.id, 'Bob'),
    fv(entityC, nameField.id, 'Carol'),
    fv(entityD, nameField.id, 'Dave'),
    fv(entityE, nameField.id, 'Eve'),
  ]) {
    await prisma.$transaction((tx) => executeFieldValuesWrite(tx, p, ctx, 'INSERT'));
  }
  // 全型別值（放在 Alice 上）
  await prisma.$transaction(async (tx) => {
    for (const p of [
      fv(entityA, scoreField.id, 42.5),
      fv(entityA, activeField.id, true),
      fv(entityA, birthdayField.id, '1990-05-20'),
      fv(entityA, tagsField.id, ['vip', 'new']),
      fv(entityA, profileField.id, { bio: 'hi', nested: { deep: 1 } }),
      fv(entityB, referralField.id, entityA),
      fv(entityC, friendField.id, entityA),
      fv(entityD, spawnField.id, entityA),
    ]) {
      await executeFieldValuesWrite(tx, p, ctx, 'INSERT');
    }
  });

  // ─── R1 未登入讀取 → 401 ────────────────────────────────────────
  const r401 = await api('GET', `/api/entities/${entityA}`);
  check('R1 未登入讀取 → 401', r401.status === 401, `status=${r401.status}`);

  // ─── R2 全型別欄位讀取與解碼 ────────────────────────────────────
  const values = await getEntityValues(entityA);
  const bySlug = new Map(values.map((v) => [v.slug, v.value]));
  check(
    'R2 全型別值解碼正確（text/number/boolean/date/select/json）',
    bySlug.get('name') === 'Alice' && Number(bySlug.get('score')) === 42.5 && bySlug.get('active') === true &&
      bySlug.get('birthday') === '1990-05-20' && isDeepStrictEqual(bySlug.get('tags'), ['vip', 'new']) &&
      isDeepStrictEqual(bySlug.get('profile'), { bio: 'hi', nested: { deep: 1 } }),
    JSON.stringify(Object.fromEntries(bySlug)),
  );

  // N+1：getEntityValues 為固定 2 查詢（Prisma 7 將 include 拆為主表 + 欄位定義各一，
  // 常數級、不隨欄位值數量成長）—— 非 N+1
  queryCounter.count = 0;
  await getEntityValues(entityA);
  check('R2 取實體全部欄位無 N+1（固定 2 查詢，不隨欄位數成長）', queryCounter.count === 2, `queries=${queryCounter.count}`);

  // ─── R3/R4/R5 列表、篩選、反向查找 ──────────────────────────────
  const list = await api('GET', `/api/entity-types/${customer.id}/entities`, adminToken);
  const listed = (list.body.entityIds as string[]) ?? [];
  check('R3 實體列表包含 A/B/C/D/E', [entityA, entityB, entityC, entityD, entityE].every((id) => listed.includes(id)) && list.status === 200);
  const filtered = await api('GET', `/api/entity-types/${customer.id}/entities?filterFieldSlug=name&filterOp=eq&filterValue=Alice`, adminToken);
  check('R4 依欄位值篩選命中 Alice', isDeepStrictEqual(filtered.body.entityIds, [entityA]), JSON.stringify(filtered.body));
  const refs = await api('GET', `/api/entities/${entityA}/references`, adminToken);
  const refList = (refs.body.references as Array<{ sourceEntityId: string }>) ?? [];
  check('R5 反向查找命中 B/C/D', [entityB, entityC, entityD].every((id) => refList.some((r) => r.sourceEntityId === id)), JSON.stringify(refs.body));

  // ─── D1 on_delete=restrict 阻斷 ─────────────────────────────────
  const d1 = await api('DELETE', `/api/entities/${entityA}`, adminToken);
  const stillThere = await prisma.fieldValue.count({ where: { entityId: entityA } });
  check('D1 restrict 阻斷刪除（422 且資料仍在）', d1.status === 422 && d1.body.errorCode === 'ENTITY_REFERENCED_RESTRICT' && stillThere > 0, `status=${d1.status} error=${String(d1.body.errorCode)}`);

  // ─── L1 恢復日誌管理（viewer 403 / admin 200、failed 在列）─────
  const l1v = await api('GET', '/api/admin/recovery-logs?status=failed', viewerToken);
  check('L1 viewer 查看恢復日誌 → 403', l1v.status === 403, `status=${l1v.status}`);
  const l1 = await api('GET', '/api/admin/recovery-logs?status=failed', adminToken);
  const failedLogs = (l1.body.logs as Array<Record<string, unknown>>) ?? [];
  const entityDeleteLog = failedLogs.find((l) => l.tableName === 'entity');
  check('L1 admin 查看 failed 日誌、含 entity 刪除失敗記錄', l1.status === 200 && entityDeleteLog !== undefined, `total=${l1.body.total}`);

  // ─── 修復 restrict → set_null，重放該 failed 日誌 ───────────────
  const relPatch = await api('PATCH', `/api/relations/${(await prisma.fieldRelation.findFirst({ where: { sourceFieldId: referralField.id } }))!.id}`, adminToken, { onDelete: 'set_null' });
  const replay = await api('POST', '/api/admin/recovery-logs/replay', adminToken, { logId: entityDeleteLog!.id as string });
  const aGone = (await prisma.fieldValue.count({ where: { entityId: entityA } })) === 0;
  const bRef = await prisma.fieldValue.findUnique({ where: { entityId_fieldId: { entityId: entityB, fieldId: referralField.id } } });
  const cRef = await prisma.fieldValue.findUnique({ where: { entityId_fieldId: { entityId: entityC, fieldId: friendField.id } } });
  const dRef = await prisma.fieldValue.findUnique({ where: { entityId_fieldId: { entityId: entityD, fieldId: spawnField.id } } });
  check('L2 修復後重放 → recovered、實體已刪', relPatch.status === 200 && replay.body.ok === true && aGone, JSON.stringify(replay.body).slice(0, 100));
  check('D2 set_null 引用方清空', bRef?.valueReferenceId === null && cRef?.valueReferenceId === null);
  check('D3 cascade 引用方欄位值已刪', dRef === null);
  const relationIndexGone = (await prisma.relationIndex.count({ where: { targetEntityId: entityA } })) === 0;
  check('D3 刪除後 relation_index 清乾淨', relationIndexGone);

  // ─── D4 無引用實體直接刪除 ──────────────────────────────────────
  const d4 = await api('DELETE', `/api/entities/${entityE}`, adminToken);
  check('D4 無引用實體刪除成功', d4.status === 200 && d4.body.ok === true && (await prisma.fieldValue.count({ where: { entityId: entityE } })) === 0);

  // ─── S1/S2 Schema 管理權限與建立 ────────────────────────────────
  const s1 = await api('POST', '/api/entity-types', viewerToken, { name: 'x', slug: 'x' });
  check('S1 viewer 建實體類型 → 403', s1.status === 403, `status=${s1.status}`);
  const s2 = await api('POST', '/api/entity-types', adminToken, { name: '訂單', slug: 'order' });
  const orderTypeId = s2.body.recordId as string | undefined;
  check('S2 admin 建實體類型 → 200', s2.status === 200 && s2.body.ok === true && orderTypeId !== undefined);

  // S3 非法 config → 422 INVALID_CONFIG
  const s3 = await api('POST', `/api/entity-types/${orderTypeId}/fields`, adminToken, { name: 'status', slug: 'status', dataType: 'select', config: { options: [] } });
  check('S3 非法 config（select 空選項）→ 422 INVALID_CONFIG', s3.status === 422 && s3.body.errorCode === 'INVALID_CONFIG', `error=${String(s3.body.errorCode)}`);

  // S4 合法欄位 + 非 reference 建關聯 → 422
  const s4 = await api('POST', `/api/entity-types/${orderTypeId}/fields`, adminToken, { name: 'amount', slug: 'amount', dataType: 'number', config: { min: 0 } });
  const amountFieldId = s4.body.recordId as string | undefined;
  const s4r = await api('POST', `/api/fields/${amountFieldId}/relations`, adminToken, { targetEntityTypeId: customer.id, relationType: 'one_to_one', onDelete: 'restrict' });
  check('S4 建欄位成功；非 reference 建關聯 → 422 SOURCE_FIELD_NOT_REFERENCE', s4.status === 200 && s4.body.ok === true && s4r.status === 422 && s4r.body.errorCode === 'SOURCE_FIELD_NOT_REFERENCE', `s4r=${String(s4r.body.errorCode)}`);

  // S5 有資料/有欄位的刪除防護
  const s5a = await api('DELETE', `/api/fields/${nameField.id}`, adminToken);
  const s5b = await api('DELETE', `/api/entity-types/${customer.id}`, adminToken);
  check('S5 有欄位值的欄位 → 422 FIELD_HAS_VALUES；有欄位的類型 → 422 ENTITY_TYPE_HAS_FIELDS', s5a.status === 422 && s5a.body.errorCode === 'FIELD_HAS_VALUES' && s5b.status === 422 && s5b.body.errorCode === 'ENTITY_TYPE_HAS_FIELDS', `s5a=${String(s5a.body.errorCode)} s5b=${String(s5b.body.errorCode)}`);

  // S6 Schema 操作留有恢復日誌
  const schemaLogs = await prisma.writeRecoveryLog.count({ where: { tableName: { in: ['entity_types', 'field_definitions', 'field_relations'] } } });
  check('S6 Schema 寫入留有恢復日誌', schemaLogs >= 3, `count=${schemaLogs}`);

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
