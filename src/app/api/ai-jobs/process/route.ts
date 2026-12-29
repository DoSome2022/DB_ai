import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireRole, requireUser } from '../../../../lib/auth-guard';
import { processPendingJobs } from '../../../../lib/ai/jobs';

// POST /api/ai-jobs/process：階段一 worker 輪詢入口（docs/AI.md）。
// admin 觸發（cron / 手動）；FOR UPDATE SKIP LOCKED 防重複消費。
// 階段二（獨立 worker 容器）共用 lib/ai/worker.ts 邏輯，入口唔同。

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({
  limit: z.number().int().min(1).max(20).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    requireRole(user, ['admin']);

    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    const limit = parsed.success ? (parsed.data.limit ?? 5) : 5;

    const result = await processPendingJobs(limit);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[ai-jobs/process] 未預期錯誤:', err);
    return NextResponse.json({ error: 'INTERNAL' }, { status: 500 });
  }
}
