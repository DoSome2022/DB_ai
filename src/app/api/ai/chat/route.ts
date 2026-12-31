import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireUser } from '../../../../lib/auth-guard';
import { chatWithEntities } from '../../../../lib/ai/chat';
import { extractAndWrite } from '../../../../lib/ai/extract-write';
import { handleAiCommand } from '../../../../lib/ai/commands';
import { AiProviderError } from '../../../../lib/ai/provider';

// /api/ai/chat：對話入口（T-013 只讀）+ 寫入意圖路由（T-019）。
// 寫入意圖（「幫加入/新增/建立…」）→ extractor 管線（withRecovery）；
// 其餘 → conversational 只讀組話（AI 冇任何寫入/檢索能力）。

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({
  message: z.string().min(1).max(5_000),
  entityIds: z.array(z.string()).max(10).optional(),
});

/** 寫入意圖偵測（確定性，唔經 AI 判斷）：以加入/新增/添加/建立開頭（可帶 幫我/請） */
const WRITE_INTENT = /^(幫我|幫|請|麻煩你|可否)?\s*(加入|新增|添加|建立|加|增加)/;

export async function POST(req: Request) {
  try {
    const user = await requireUser();

    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'INVALID_PAYLOAD' }, { status: 400 });
    }

    // 指令（/all /create /add）：確定性路徑優先，唔經 AI
    const command = await handleAiCommand(parsed.data.message, user.id);
    if (command) {
      return NextResponse.json(command, { status: 200 });
    }

    // 寫入意圖 → extractor 管線（AI 寫入經 withRecovery、actor_type=ai）
    if (WRITE_INTENT.test(parsed.data.message)) {
      const result = await extractAndWrite({ text: parsed.data.message, userId: user.id });
      return NextResponse.json({ kind: 'write', ...result }, { status: result.ok ? 200 : 422 });
    }

    const result = await chatWithEntities({
      userMessage: parsed.data.message,
      entityIds: parsed.data.entityIds ?? [],
    });
    return NextResponse.json({ kind: 'chat', ...result }, { status: 200 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof AiProviderError) {
      return NextResponse.json({ error: 'AI_UNAVAILABLE' }, { status: 503 });
    }
    console.error('[ai/chat] 未預期錯誤:', err);
    return NextResponse.json({ error: 'INTERNAL' }, { status: 500 });
  }
}
