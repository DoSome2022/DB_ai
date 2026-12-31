import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireUser } from '../../../../lib/auth-guard';
import { chatWithEntities } from '../../../../lib/ai/chat';
import { extractAndWrite } from '../../../../lib/ai/extract-write';
import { createDocument, handleAiCommand } from '../../../../lib/ai/commands';
import { prisma } from '../../../../lib/db';
import { addFreeDataToDocument } from '../../../../lib/documents/parse';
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

/** 文件自由數據意圖（T-026）：「文件 X 加入…」→ 解析欄位值存文件記錄 */
const DOC_DATA_INTENT = /文件\s*[《「]?([^《》「」\s]+)[》」]?\s*(加入|加上|添加)/;
const DOC_CREATE_INTENT = /(建立|新增|加入|開|寫|做|建立一份|建立一個).{0,8}文件/;

/** 由訊息抽文件題目：「建立文件 沙菲治」→ 沙菲治；「建立一份叫《沙菲治》的文件」→ 沙菲治 */
function extractDocTitle(message: string): string | null {
  const idx = message.lastIndexOf('文件');
  if (idx !== -1) {
    const after = message
      .slice(idx + 2)
      .replace(/^[：:，,、\s]+/, '')
      .replace(/^(名叫|名為|叫做|叫|係|是|为|為)\s*/, '')
      .replace(/[《》「」"']/g, '')
      .replace(/[。！？!?]+$/, '')
      .trim();
    if (after) return after;
  }
  // 倒裝：「建立一份叫X的文件」
  const fallback = message.match(/[叫名][做為为]?\s*[《「"]?([^《「」》"]+)[》」"]?\s*的?\s*文件/);
  if (fallback?.[1]) return fallback[1].trim();
  return null;
}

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

    // 文件自由數據意圖（T-026）：「文件 X 加入 欄位:值…」→ 存文件記錄（唔對應系統類型）
    const docData = parsed.data.message.match(DOC_DATA_INTENT);
    if (docData?.[1]) {
      const doc = await prisma.document.findFirst({ where: { title: docData[1] } });
      if (doc) {
        const dataPart = parsed.data.message.slice((docData.index ?? 0) + docData[0].length).trim();
        if (dataPart) {
          try {
            const result = await addFreeDataToDocument({ documentId: doc.id, text: dataPart, userId: user.id });
            if (result.ok && result.pairs) {
              const lines = result.pairs.map((p) => `· ${p.key}：${p.value}`).join('\n');
              return NextResponse.json(
                { kind: 'command', text: `已加入《${doc.title}》嘅自由數據：\n${lines}`, pending: result.pending ?? [] },
                { status: 200 },
              );
            }
            return NextResponse.json({ kind: 'command', text: `加入失敗：${result.error ?? '未知'}` }, { status: 200 });
          } catch (err) {
            if (err instanceof AiProviderError) {
              return NextResponse.json({ error: 'AI_UNAVAILABLE' }, { status: 503 });
            }
            throw err;
          }
        }
      }
    }

    // 文件建立意圖（T-025）：先於寫入意圖 —— 「建立文件 X」要建文件，唔係寫數據
    if (DOC_CREATE_INTENT.test(parsed.data.message)) {
      const title = extractDocTitle(parsed.data.message);
      if (title) {
        const result = await createDocument(title, user.id);
        return NextResponse.json(result, { status: 200 });
      }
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
