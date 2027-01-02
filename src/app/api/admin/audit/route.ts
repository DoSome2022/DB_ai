import { NextResponse } from 'next/server';
import { AuthError, requireRole, requireUser } from '../../../../lib/auth-guard';
import { listAudit } from '../../../../lib/audit';

// GET /api/admin/audit：審計查詢（T-039，admin only）。
// 查詢參數：action（可選）、userId（可選）、limit（預設 100）

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    requireRole(user, ['admin']);

    const url = new URL(req.url);
    const action = url.searchParams.get('action') ?? undefined;
    const userId = url.searchParams.get('userId') ?? undefined;
    const limit = Math.min(Number(url.searchParams.get('limit') ?? 100) || 100, 500);

    const rows = await listAudit({ action, userId, limit });
    return NextResponse.json({ rows }, { status: 200 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[admin/audit] 未預期錯誤:', err);
    return NextResponse.json({ error: 'INTERNAL' }, { status: 500 });
  }
}
