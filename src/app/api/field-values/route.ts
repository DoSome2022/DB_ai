import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireRole, requireUser } from '../../../lib/auth-guard';
import { executeFieldValuesWrite } from '../../../lib/field-values/write';
import { TABLE_FIELD_VALUES, WRITE_ACTIONS } from '../../../lib/constants';
import { writeWithRecovery } from '../../../lib/recovery/intent';

// field_values 寫入 API（admin/editor）：所有寫入走寫入恢復機制（先記意圖再寫資料）。
// viewer 403、未登入 401（docs/AUTH.md 角色矩陣）。

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({
  action: z.enum(WRITE_ACTIONS),
  payload: z.record(z.string(), z.unknown()),
  beforeSnapshot: z.record(z.string(), z.unknown()).optional(),
  idempotencyKey: z.string().optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    requireRole(user, ['admin', 'editor']);

    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'INVALID_PAYLOAD' }, { status: 400 });
    }
    const { action, payload, beforeSnapshot, idempotencyKey } = parsed.data;

    const result = await writeWithRecovery({
      tableName: TABLE_FIELD_VALUES,
      action,
      payload,
      beforeSnapshot,
      idempotencyKey,
      ctx: {
        // 一律取自 auth() 的 session.user.id（禁止信任客戶端傳入）
        userId: user.id,
        actorType: 'user',
        requestIp: (req.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || '0.0.0.0',
      },
      execute: (tx, p, ctx) => executeFieldValuesWrite(tx, p, ctx, action),
    });

    return NextResponse.json(result, { status: result.ok ? 200 : 422 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('POST /api/field-values 失敗：', err);
    return NextResponse.json({ error: 'INTERNAL_ERROR' }, { status: 500 });
  }
}
