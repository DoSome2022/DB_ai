import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireRole, requireUser } from '../../../../lib/auth-guard';
import { assertAiAvailable } from '../../../../lib/ai/health';
import { extractAndWrite } from '../../../../lib/ai/extract-write';
import { AiProviderError } from '../../../../lib/ai/provider';
import { CodedError } from '../../../../lib/errors';

// /api/ai/extract：extractor 寫入管線入口（T-011）。
// 將來 ai_jobs 隊列（T-015）會成為主要消費入口，此 route 保留俾手動/UI 測試。
// 權限：admin / editor（docs/AUTH.md 角色矩陣；AI 寫入都要有觸發用戶）。

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({
  text: z.string().min(1).max(20_000),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    await assertAiAvailable(); // T-043 停機守衛（allDown → 503）
    requireRole(user, ['admin', 'editor']);

    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'INVALID_PAYLOAD' }, { status: 400 });
    }

    const result = await extractAndWrite({ text: parsed.data.text, userId: user.id });
    // 管線寫入結果：ok true → 200；AI/寫入失敗 → 422（呼叫方睇 reason 分類）
    return NextResponse.json(result, { status: result.ok ? 200 : 422 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof AiProviderError) {
      // 本地 AI 掛：AI.md 降級策略——extractor 暫停（回 503，唔好亂寫）
      return NextResponse.json({ error: 'AI_UNAVAILABLE' }, { status: 503 });
    }
    if (err instanceof CodedError) {
      return NextResponse.json({ error: err.code }, { status: 503 });
    }
    if (err instanceof CodedError) {
      return NextResponse.json({ error: err.code }, { status: 503 });
    }
    console.error('[ai/extract] 未預期錯誤:', err);
    return NextResponse.json({ error: 'INTERNAL' }, { status: 500 });
  }
}
