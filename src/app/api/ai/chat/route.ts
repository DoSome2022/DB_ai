import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireUser } from '../../../../lib/auth-guard';
import { chatWithEntities } from '../../../../lib/ai/chat';

// /api/ai/chat：conversational 對話入口（T-013，只讀）。
// 後台組裝實體上下文 → AI 組話；AI 冇任何寫入/檢索能力。

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({
  message: z.string().min(1).max(5_000),
  entityIds: z.array(z.string()).max(10).optional(),
});

export async function POST(req: Request) {
  try {
    await requireUser();

    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'INVALID_PAYLOAD' }, { status: 400 });
    }

    const result = await chatWithEntities({
      userMessage: parsed.data.message,
      entityIds: parsed.data.entityIds ?? [],
    });
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[ai/chat] 未預期錯誤:', err);
    return NextResponse.json({ error: 'INTERNAL' }, { status: 500 });
  }
}
