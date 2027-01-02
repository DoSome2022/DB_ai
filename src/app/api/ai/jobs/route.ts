import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireUser } from '../../../../lib/auth-guard';
import { assertAiAvailable } from '../../../../lib/ai/health';
import { submitAiJob } from '../../../../lib/ai/jobs';
import { CodedError } from '../../../../lib/errors';

// POST /api/ai/jobs：提交 AI 任務（冪等：相同輸入回既有任務/快取結果）。
// 登入即可用（只讀角色嘅任務照交；extractor 寫入會經 withRecovery + 觸發用戶）。

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({
  role: z.enum(['maintainer', 'extractor', 'retriever', 'conversational']),
  input: z.unknown(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    await assertAiAvailable(); // T-043 停機守衛（allDown → 503）

    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'INVALID_PAYLOAD' }, { status: 400 });
    }

    const job = await submitAiJob({
      role: parsed.data.role,
      input: parsed.data.input,
      userId: user.id,
    });
    if ('quotaExceeded' in job && job.quotaExceeded) {
      return NextResponse.json(
        { error: 'AI_QUOTA_EXCEEDED', limit: job.limit, used: job.used },
        { status: 429 },
      );
    }
    return NextResponse.json(job, { status: 200 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof CodedError) {
      return NextResponse.json({ error: err.code }, { status: 503 });
    }
    if (err instanceof CodedError) {
      return NextResponse.json({ error: err.code }, { status: 503 });
    }
    console.error('[ai/jobs] 未預期錯誤:', err);
    return NextResponse.json({ error: 'INTERNAL' }, { status: 500 });
  }
}
