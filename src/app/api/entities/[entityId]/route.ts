import { NextResponse } from 'next/server';
import { AuthError, requireRole, requireUser } from '../../../../lib/auth-guard';
import { handleRequest, ipOf } from '../../../../lib/api/route-helpers';
import { prisma } from '../../../../lib/db';
import { TABLE_ENTITY } from '../../../../lib/constants';
import { executeEntityDelete } from '../../../../lib/entities/delete';
import { writeWithRecovery } from '../../../../lib/recovery/intent';
import { getEntityValues } from '../../../../lib/field-values/read';

// GET /api/entities/[entityId] — 依實體取全部欄位值（單查詢，無 N+1）
// DELETE /api/entities/[entityId] — editor+：刪除實體（on_delete 依 field_relations 應用層執行）

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_req: Request, { params }: { params: Promise<{ entityId: string }> }) {
  try {
    await requireUser();
    const { entityId } = await params;
    const values = await getEntityValues(entityId);
    return NextResponse.json({ entityId, values });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('GET /api/entities/[entityId] 失敗：', err);
    return NextResponse.json({ error: 'INTERNAL_ERROR' }, { status: 500 });
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ entityId: string }> }) {
  return handleRequest(async () => {
    const user = await requireUser();
    requireRole(user, ['admin', 'editor']);
    const { entityId } = await params;

    // DELETE 的 beforeSnapshot：既有欄位值筆數（恢復軌跡）
    const valueCount = await prisma.fieldValue.count({ where: { entityId } });

    const result = await writeWithRecovery({
      tableName: TABLE_ENTITY,
      action: 'DELETE',
      entityId,
      payload: { entityId },
      beforeSnapshot: { fieldValueCount: valueCount },
      ctx: { userId: user.id, actorType: 'user', requestIp: ipOf(req) },
      execute: executeEntityDelete,
    });
    return NextResponse.json(result, { status: result.ok ? 200 : 422 });
  });
}
