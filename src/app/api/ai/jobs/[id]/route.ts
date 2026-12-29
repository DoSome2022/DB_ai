import { NextResponse } from 'next/server';
import { AuthError, requireUser } from '../../../../../lib/auth-guard';
import { prisma } from '../../../../../lib/db';

// GET /api/ai/jobs/[id]：前端輪詢任務狀態（T-015 階段一；SSE 為後續）。
// 只可以睇自己提交嘅任務（admin 可睇全部）。

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await params;

    const job = await prisma.aiJob.findUnique({ where: { id } });
    if (!job) {
      return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
    }
    if (user.role !== 'admin' && job.userId !== user.id) {
      return NextResponse.json({ error: '權限不足' }, { status: 403 });
    }

    return NextResponse.json({
      id: job.id,
      role: job.role,
      status: job.status,
      result: job.result,
      errorCode: job.errorCode,
      errorMessage: job.errorMessage,
      retryCount: job.retryCount,
      createdAt: job.createdAt,
      completedAt: job.completedAt,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[ai/jobs/[id]] 未預期錯誤:', err);
    return NextResponse.json({ error: 'INTERNAL' }, { status: 500 });
  }
}
