import { NextResponse } from 'next/server';
import { handleRequest } from '../../../../lib/api/route-helpers';
import { requireRole, requireUser } from '../../../../lib/auth-guard';
import { prisma } from '../../../../lib/db';

// GET /api/admin/recovery-logs?status=&limit=&offset= — admin：查看恢復日誌
// status ∈ pending/failed 時走 idx_recovery_status_retry partial index

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: Request) {
  return handleRequest(async () => {
    const user = await requireUser();
    requireRole(user, ['admin']);

    const url = new URL(req.url);
    const status = url.searchParams.get('status');
    const limit = Math.min(Number(url.searchParams.get('limit') ?? 50), 200);
    const offset = Math.max(Number(url.searchParams.get('offset') ?? 0), 0);

    const where = status !== null && status !== '' ? { status } : {};
    const [logs, total] = await Promise.all([
      prisma.writeRecoveryLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
      }),
      prisma.writeRecoveryLog.count({ where }),
    ]);
    return NextResponse.json({ total, logs });
  });
}
