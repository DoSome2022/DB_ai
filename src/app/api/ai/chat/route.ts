import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireUser } from '../../../../lib/auth-guard';
import { assertAiAvailable } from '../../../../lib/ai/health';
import { chatWithEntities } from '../../../../lib/ai/chat';
import { extractAndWrite } from '../../../../lib/ai/extract-write';
import { createDocument, handleAiCommand } from '../../../../lib/ai/commands';
import { DOC_CREATE_INTENT, DOC_DATA_INTENT, WRITE_INTENT, extractDocTitle } from '../../../../lib/ai/intents';
import { prisma } from '../../../../lib/db';
import { addFreeDataToDocument } from '../../../../lib/documents/parse';
import { AiProviderError } from '../../../../lib/ai/provider';
import { CodedError } from '../../../../lib/errors';
import { recordAudit } from '../../../../lib/audit';
import { ERROR_CODES } from '../../../../lib/errors';
import { processPendingJobs, submitAiJob } from '../../../../lib/ai/jobs';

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
// 意圖 regex 統一喺 lib/ai/intents.ts（網頁 + WhatsApp 共用）

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    await assertAiAvailable(); // T-043 停機守衛（allDown → 503）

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
              return NextResponse.json({ error: ERROR_CODES.AI.PROVIDER }, { status: 503 });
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

    // T-041：conversational 走 ai_jobs 隊列（前端輪詢）；快取命中即返，pending 後台消費
    const job = await submitAiJob({
      role: 'conversational',
      input: { message: parsed.data.message, entityIds: parsed.data.entityIds ?? [] },
      userId: user.id,
    });
    void recordAudit({
      actorType: 'user',
      userId: user.id,
      action: 'ai.chat',
      detail: { messageLength: parsed.data.message.length, entityIds: parsed.data.entityIds ?? [] },
    });
    if ('quotaExceeded' in job) {
      return NextResponse.json({ error: ERROR_CODES.AI.QUOTA, limit: job.limit, used: job.used }, { status: 429 });
    }
    if (job.status === 'succeeded') {
      const result = job.result as { reply?: string };
      return NextResponse.json({ kind: 'chat', reply: result.reply ?? '（冇回應）', cached: job.cached }, { status: 200 });
    }
    // pending：fire-and-forget 消費（AI 慢唔阻塞回應），前端輪詢 /api/ai/jobs/[id]
    void processPendingJobs(1).catch((err) => console.error('[ai/chat] 隊列消費失敗：', err));
    return NextResponse.json({ kind: 'job', jobId: job.id, status: job.status }, { status: 202 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof AiProviderError) {
      return NextResponse.json({ error: ERROR_CODES.AI.PROVIDER }, { status: 503 });
    }
    if (err instanceof CodedError) {
      return NextResponse.json({ error: err.code }, { status: 503 });
    }
    if (err instanceof CodedError) {
      return NextResponse.json({ error: err.code }, { status: 503 });
    }
    console.error('[ai/chat] 未預期錯誤:', err);
    return NextResponse.json({ error: 'INTERNAL' }, { status: 500 });
  }
}
