import { NextResponse } from 'next/server';
import { AuthError, requireRole, requireUser } from '../../../../lib/auth-guard';
import { assertAiAvailable } from '../../../../lib/ai/health';
import { runMaintenance } from '../../../../lib/ai/maintain';
import { AiProviderError } from '../../../../lib/ai/provider';
import { CodedError } from '../../../../lib/errors';

// /api/ai/maintain：maintainer 批次建議入口（T-014，只讀；admin only）。
// 產出建議僅供參考——執行須由人工經既有 admin 路徑確認（docs/AI.md）。

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    await assertAiAvailable(); // T-043 停機守衛（allDown → 503）
    requireRole(user, ['admin']);

    const result = await runMaintenance();
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof AiProviderError) {
      return NextResponse.json({ error: 'AI_UNAVAILABLE' }, { status: 503 });
    }
    if (err instanceof CodedError) {
      return NextResponse.json({ error: err.code }, { status: 503 });
    }
    if (err instanceof CodedError) {
      return NextResponse.json({ error: err.code }, { status: 503 });
    }
    console.error('[ai/maintain] 未預期錯誤:', err);
    return NextResponse.json({ error: 'INTERNAL' }, { status: 500 });
  }
}
