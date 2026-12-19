import { NextResponse } from 'next/server';
import { handleRequest } from '../../../../../lib/api/route-helpers';
import { requireRole, requireUser } from '../../../../../lib/auth-guard';
import { replayLog, sweepPending, sweepReplay } from '../../../../../lib/recovery/replay';

// POST /api/admin/recovery-logs/replay — admin：觸發重放
//   { "logId": "<uuid>" }        重放單筆
//   { "sweep": "replay" }        掃描重放（failed 且 retry < MAX）
//   { "sweep": "pending" }       pending 超時轉 failed

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: Request) {
  return handleRequest(async () => {
    const user = await requireUser();
    requireRole(user, ['admin']);

    const body = (await req.json().catch(() => null)) as { logId?: string; sweep?: string } | null;
    if (!body) {
      return NextResponse.json({ error: 'INVALID_PAYLOAD' }, { status: 400 });
    }
    if (typeof body.logId === 'string') {
      const result = await replayLog(body.logId);
      return NextResponse.json(result, { status: result.ok ? 200 : 422 });
    }
    if (body.sweep === 'replay') {
      return NextResponse.json({ results: await sweepReplay() });
    }
    if (body.sweep === 'pending') {
      return NextResponse.json({ converted: await sweepPending() });
    }
    return NextResponse.json({ error: 'INVALID_PAYLOAD' }, { status: 400 });
  });
}
