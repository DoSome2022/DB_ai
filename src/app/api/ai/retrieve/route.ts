import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireUser } from '../../../../lib/auth-guard';
import { assertAiAvailable } from '../../../../lib/ai/health';
import { retrieveEntities } from '../../../../lib/ai/retrieve';
import { AiProviderError } from '../../../../lib/ai/provider';
import { CodedError } from '../../../../lib/errors';

// /api/ai/retrieve：retriever 檢索入口（T-012，只讀）。
// 登入即可用（讀取矩陣唔限角色）；AI 掛咗回 503，唔會改任何資料。

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({
  query: z.string().min(1).max(500),
});

export async function POST(req: Request) {
  try {
    await requireUser();
    await assertAiAvailable(); // T-043 停機守衛（allDown → 503）

    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'INVALID_PAYLOAD' }, { status: 400 });
    }

    const result = await retrieveEntities({ query: parsed.data.query });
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
    console.error('[ai/retrieve] 未預期錯誤:', err);
    return NextResponse.json({ error: 'INTERNAL' }, { status: 500 });
  }
}
