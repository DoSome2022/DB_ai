import { NextResponse } from 'next/server';
import type { WriteAction } from '../constants';
import { AuthError, requireRole, requireUser } from '../auth-guard';
import { prisma } from '../db';
import { WriteError } from '../recovery/errors';
import { writeWithRecovery } from '../recovery/intent';
import { executeSchemaWrite } from '../schema/write';
import type { SchemaTable } from '../schema/write';

/** 統一錯誤對應：AuthError → 401/403；WriteError → 422（含 error code）；其餘 → 500 */
export async function handleRequest(handler: () => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await handler();
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof WriteError) {
      return NextResponse.json({ error: err.code, message: err.message }, { status: 422 });
    }
    console.error('API 未預期錯誤：', err);
    return NextResponse.json({ error: 'INTERNAL_ERROR' }, { status: 500 });
  }
}

export function ipOf(req: Request): string {
  return (req.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || '0.0.0.0';
}

/**
 * admin-only 的 Schema 寫入：統一走 writeWithRecovery（先記意圖再寫資料）。
 * payload = 請求原始輸入 + 路徑參數；UPDATE/DELETE 由服務端抓既有行當 beforeSnapshot。
 */
export async function schemaWrite(
  req: Request,
  table: SchemaTable,
  action: WriteAction,
  extraPayload: Record<string, unknown> = {},
): Promise<NextResponse> {
  const user = await requireUser();
  requireRole(user, ['admin']);

  const body = (await req.json().catch(() => null)) ?? {};
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return NextResponse.json({ error: 'INVALID_PAYLOAD' }, { status: 400 });
  }
  const payload: Record<string, unknown> = { ...(body as Record<string, unknown>), ...extraPayload };
  const recordId = typeof payload.id === 'string' ? payload.id : undefined;

  let beforeSnapshot: Record<string, unknown> | undefined;
  if (action === 'UPDATE' || action === 'DELETE') {
    const existing = await fetchSchemaRow(table, recordId);
    // Date/Decimal 轉 JSON 安全（存入 jsonb）
    beforeSnapshot = existing ? (JSON.parse(JSON.stringify(existing)) as Record<string, unknown>) : undefined;
  }

  const result = await writeWithRecovery({
    tableName: table,
    action,
    recordId,
    payload,
    beforeSnapshot,
    ctx: { userId: user.id, actorType: 'user', requestIp: ipOf(req) },
    execute: (tx, p, c) => executeSchemaWrite(tx, p, c, table, action),
  });
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}

async function fetchSchemaRow(table: SchemaTable, id?: string) {
  if (!id) return null;
  switch (table) {
    case 'entity_types':
      return prisma.entityType.findUnique({ where: { id } });
    case 'field_definitions':
      return prisma.fieldDefinition.findUnique({ where: { id } });
    case 'field_relations':
      return prisma.fieldRelation.findUnique({ where: { id } });
  }
}
