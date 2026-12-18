// 用戶系統冒煙測試（HTTP 級，對應 harness 交付前驗證清單「用户系统与认证」）
// 前置：docker compose up -d（nextjs 開發端口 127.0.0.1:3000）
// 執行：npm run verify:auth

import '../src/lib/env';
import { randomUUID } from 'node:crypto';
import { prisma } from '../src/lib/db';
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

interface LoginResult {
  status: number;
  location?: string;
  authToken?: string;
  authTokenCookie?: string;
  body: string;
}

async function login(email: string, password: string): Promise<LoginResult> {
  const csrfRes = await fetch(`${BASE}/api/auth/csrf`);
  const csrfCookies = csrfRes.headers.getSetCookie();
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };

  const res = await fetch(`${BASE}/api/auth/callback/credentials`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      cookie: csrfCookies.join('; '),
    },
    body: new URLSearchParams({ csrfToken, email, password, redirect: 'false' }),
    redirect: 'manual',
  });

  const setCookies = res.headers.getSetCookie();
  const authTokenCookie = setCookies.find((c) => c.startsWith('auth_token='));
  const authToken = authTokenCookie?.split(';')[0]?.slice('auth_token='.length);
  return {
    status: res.status,
    location: res.headers.get('location') ?? undefined,
    authToken,
    authTokenCookie,
    body: await res.text(),
  };
}

async function postFieldValue(
  authToken: string | undefined,
  payload: Record<string, unknown>,
  action: 'INSERT' | 'UPDATE' | 'DELETE' = 'INSERT',
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${BASE}/api/field-values`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(authToken ? { cookie: `auth_token=${authToken}` } : {}),
    },
    body: JSON.stringify({ action, payload }),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body };
}

async function main(): Promise<void> {
  // ─── 準備：測試用戶（bcrypt）+ 清場 + entity_type / 欄位 ─────────
  const password = 'verify-auth-pass-123';
  const passwordHash = await hashPassword(password);
  const admin = await prisma.user.upsert({
    where: { email: 'verify-admin@local' },
    create: { email: 'verify-admin@local', name: 'Admin', role: 'admin', passwordHash },
    update: { role: 'admin', passwordHash },
  });
  const editor = await prisma.user.upsert({
    where: { email: 'verify-editor@local' },
    create: { email: 'verify-editor@local', name: 'Editor', role: 'editor', passwordHash },
    update: { role: 'editor', passwordHash },
  });
  const viewer = await prisma.user.upsert({
    where: { email: 'verify-viewer@local' },
    create: { email: 'verify-viewer@local', name: 'Viewer', role: 'viewer', passwordHash },
    update: { role: 'viewer', passwordHash },
  });
  // 待刪除用戶（測 SetNull）
  const doomed = await prisma.user.upsert({
    where: { email: 'verify-doomed@local' },
    create: { email: 'verify-doomed@local', name: 'Doomed', role: 'editor', passwordHash },
    update: { role: 'editor', passwordHash },
  });

  await prisma.relationIndex.deleteMany();
  await prisma.fieldValue.deleteMany();
  await prisma.writeRecoveryLog.deleteMany();
  await prisma.fieldRelation.deleteMany();
  await prisma.fieldDefinition.deleteMany();
  await prisma.entityType.deleteMany();

  const customer = await prisma.entityType.create({ data: { name: 'customer', slug: 'customer', createdBy: admin.id } });
  const nameField = await prisma.fieldDefinition.create({
    data: { entityTypeId: customer.id, name: 'name', slug: 'name', dataType: 'text', sortOrder: 1, createdBy: admin.id },
  });

  const entityId = randomUUID();
  const writePayload = { entityId, entityTypeId: customer.id, fieldId: nameField.id, value: 'AuthTest' };

  // ─── A1 未登入 → 401 ────────────────────────────────────────────
  const r401 = await postFieldValue(undefined, writePayload);
  check('A1 未登入寫入 → 401', r401.status === 401, `status=${r401.status}`);

  // ─── A2 admin 登入：auth_token Cookie 屬性完整 ──────────────────
  const adminLogin = await login('verify-admin@local', password);
  const attrs = adminLogin.authTokenCookie ?? '';
  check('A2 登入成功取得 auth_token（HttpOnly/Path=/）', adminLogin.authToken !== undefined && /HttpOnly/i.test(attrs) && /Path=\//.test(attrs), attrs.slice(0, 80));
  // Auth.js v5 以 Expires 表達 TTL（Max-Age 未輸出）：驗證 Expires ≈ now + 900s
  const expiresMatch = /Expires=([^;]+)/.exec(attrs);
  const expiresAt = expiresMatch ? new Date(expiresMatch[1]).getTime() : Number.NaN;
  const ttl = (expiresAt - Date.now()) / 1000;
  check('A2 SameSite=Lax 且 TTL ≈ 900s（≤15 分鐘）', /SameSite=Lax/i.test(attrs) && ttl >= 890 && ttl <= 910, `ttl=${Number.isNaN(ttl) ? 'N/A' : ttl.toFixed(0)}s`);
  check('A2 響應體不含 JWT', !adminLogin.body.includes(adminLogin.authToken ?? 'IMPOSSIBLE'));

  // ─── A3 admin 寫入 → 200、created_by 正確 ───────────────────────
  const adminWrite = await postFieldValue(adminLogin.authToken, writePayload);
  const row = await prisma.fieldValue.findUnique({ where: { entityId_fieldId: { entityId, fieldId: nameField.id } } });
  check('A3 admin 寫入 → 200 且 ok', adminWrite.status === 200 && adminWrite.body.ok === true, JSON.stringify(adminWrite.body).slice(0, 120));
  check('A3 created_by/updated_by = 當前用戶', row?.createdBy === admin.id && row?.updatedBy === admin.id);
  const adminLog = await prisma.writeRecoveryLog.findFirst({ where: { entityId }, orderBy: { createdAt: 'desc' } });
  check('A3 恢復日誌記錄操作人（user_id/actor_type/request_ip）', adminLog?.userId === admin.id && adminLog?.actorType === 'user' && adminLog.requestIp !== null);

  // ─── A4 viewer 寫入 → 403；editor 寫入 → 200 ────────────────────
  const viewerLogin = await login('verify-viewer@local', password);
  const viewerWrite = await postFieldValue(viewerLogin.authToken, { ...writePayload, value: 'ViewerAttack' });
  check('A4 viewer 寫入 → 403', viewerWrite.status === 403, `status=${viewerWrite.status}`);
  const editorLogin = await login('verify-editor@local', password);
  const editorWrite = await postFieldValue(editorLogin.authToken, { ...writePayload, value: 'EditorWrite' });
  const rowAfterEditor = await prisma.fieldValue.findUnique({ where: { entityId_fieldId: { entityId, fieldId: nameField.id } } });
  check('A4 editor 寫入 → 200 且值更新', editorWrite.status === 200 && editorWrite.body.ok === true && rowAfterEditor?.valueText === 'EditorWrite', `status=${editorWrite.status}`);
  check('A4 UPDATE 後 created_by 不變、updated_by 為編輯者', rowAfterEditor?.createdBy === admin.id && rowAfterEditor?.updatedBy === editor.id);

  // ─── A5 登入失敗統一訊息 ────────────────────────────────────────
  const wrongPw = await login('verify-admin@local', 'wrong-password-123');
  const noUser = await login('ghost@local', 'whatever-123');
  const errorParam = (l?: string) => (l ? new URL(l, BASE).searchParams.get('error') : null);
  check(
    'A5 登入失敗不區分「信箱不存在」與「密碼錯誤」',
    wrongPw.authToken === undefined && noUser.authToken === undefined && errorParam(wrongPw.location) !== null && errorParam(wrongPw.location) === errorParam(noUser.location),
    `wrongPw=${errorParam(wrongPw.location)} noUser=${errorParam(noUser.location)}`,
  );

  // ─── A6 刪用戶：資料保留、created_by → null ─────────────────────
  const doomedEntity = randomUUID();
  const doomedLogin = await login('verify-doomed@local', password);
  const doomedWrite = await postFieldValue(doomedLogin.authToken, { entityId: doomedEntity, entityTypeId: customer.id, fieldId: nameField.id, value: 'DoomedData' });
  await prisma.user.delete({ where: { id: doomed.id } });
  const doomedRow = await prisma.fieldValue.findUnique({ where: { entityId_fieldId: { entityId: doomedEntity, fieldId: nameField.id } } });
  check('A6 刪用戶後資料仍在、created_by → null（SET NULL）', doomedWrite.status === 200 && doomedRow !== null && doomedRow.createdBy === null, `row=${doomedRow?.valueText} createdBy=${doomedRow?.createdBy}`);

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
