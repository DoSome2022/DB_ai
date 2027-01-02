import { chatWithEntities } from './ai/chat';
import { extractAndWrite } from './ai/extract-write';
import { createDocument } from './ai/commands';
import { addFreeDataToDocument } from './documents/parse';
import { DOC_CREATE_INTENT, DOC_DATA_INTENT, WRITE_INTENT } from './ai/intents';
import { prisma } from './db';
import { recordAudit } from './audit';
import { assertAiAvailable } from './ai/health';
import { requestWaVerification, resolveWaUser, verifyWaBinding } from './wa';
import { sendWaMessage } from './wa-send';
import type { InboundMessage } from './wa-webhook';

// 訊息處理管線（T-032）：
//   inbound → 未驗證？（暗語入場 / 驗證碼 / 請先驗證）→ 已驗證 → AI 對話（RAG）→ 回覆
// 管線喺 webhook ack 之後異步執行（fire-and-forget），Meta 唔會因 AI 慢而重試。

/** 提取文字（Meta 格式 content.type === 'text' → text.body） */
export function extractText(content: unknown): string | null {
  if (typeof content !== 'object' || content === null) return null;
  const c = content as { type?: string; text?: { body?: string } };
  if (c.type === 'text' && typeof c.text?.body === 'string') {
    return c.text.body;
  }
  return null;
}

function isSixDigitCode(text: string): boolean {
  return /^\d{6}$/.test(text.trim());
}

export async function handleInboundMessage(msg: InboundMessage): Promise<void> {
  const text = extractText(msg.content) ?? '';
  const sender = msg.waSenderId;

  // 審計（T-039）：記 sender + 脫敏後文字摘要
  void recordAudit({
    actorType: 'whatsapp',
    action: 'wa.inbound',
    detail: { waSenderId: sender, textSnippet: text.slice(0, 120) },
  });

  const user = await resolveWaUser(sender);
  if (!user) {
    // —— 未驗證流程（WHATSAPP.md：忽略或回「請先驗證」）——
    const trimmed = text.trim();
    // 1. 暗語入場：「<暗語> <email>」
    if (trimmed.split(/\s+/).length >= 2 && trimmed.split(/\s+/)[0] === process.env.WA_ENTRY_PHRASE) {
      const result = await requestWaVerification(sender, trimmed);
      if (result.ok) {
        await sendWaMessage(sender, `驗證碼已發送到你嘅 SMS（10 分鐘有效）。請喺呢度回覆 6 位驗證碼。`);
      } else if (result.reason === 'USER_NOT_FOUND') {
        await sendWaMessage(sender, '搵唔到呢個帳號，請確認 email 正確。');
      } else if (result.reason === 'ALREADY_VERIFIED') {
        await sendWaMessage(sender, '呢個號碼已經驗證咗，可以直接使用。');
      } else {
        await sendWaMessage(sender, '暗語唔啱，請確認後再試。');
      }
      return;
    }
    // 2. 6 位驗證碼
    if (isSixDigitCode(trimmed)) {
      const result = await verifyWaBinding(sender, trimmed);
      if (result.ok) {
        await sendWaMessage(sender, '✅ 驗證成功！AI 助手已啟用，有咩可以幫到你？\n（合規告知：AI 處理你嘅訊息同媒體前，視為你同意平台嘅處理方式；本地模型資料唔離開伺服器，收費 AI 只接收脫敏後內容。）');
      } else if (result.reason === 'CODE_EXPIRED') {
        await sendWaMessage(sender, '驗證碼已過期，請重新申請（發「<暗語> <email>」）。');
      } else if (result.reason === 'TOO_MANY_ATTEMPTS') {
        await sendWaMessage(sender, '錯誤次數過多，請 10 分鐘後重新申請。');
      } else {
        await sendWaMessage(sender, '驗證碼唔啱，請再試。');
      }
      return;
    }
    // 3. 其他：請先驗證
    await sendWaMessage(sender, '呢個號碼未驗證。請發「<暗語> <email>」申請驗證。');
    return;
  }

  // —— 已驗證流程：觸發者上下文 + 權限（T-033）——
  const userRow = await prisma.user.findUnique({ where: { id: user }, select: { id: true, role: true } });
  const role = userRow?.role ?? 'viewer';
  const canWrite = role === 'admin' || role === 'editor';

  // 1. 寫入意圖 → extractor 管線（userId = 觸發用戶；viewer 拒絕）
  if (WRITE_INTENT.test(text)) {
    if (!canWrite) {
      await sendWaMessage(sender, '你嘅帳號冇寫入權限（viewer 只可以查詢）。');
      return;
    }
    const result = await extractAndWrite({ text, userId: userRow!.id });
    if (result.ok) {
      await sendWaMessage(
        sender,
        `✅ 已加入「${result.entityTypeSlug ?? ''}」${result.entityIds?.length ?? 0} 個實體（${result.writtenFields ?? 0} 個欄位）` +
          ((result.skippedFields ?? []).length > 0
            ? `\n跳過：${result.skippedFields!.map((s) => s.fieldSlug).join('、')}`
            : ''),
      );
    } else {
      await sendWaMessage(sender, `加入失敗：${result.reason ?? '未知原因'}`);
    }
    return;
  }

  // 2. 文件建立意圖 → createDocument（admin/editor）
  if (DOC_CREATE_INTENT.test(text)) {
    if (!canWrite) {
      await sendWaMessage(sender, '你嘅帳號冇建立文件嘅權限。');
      return;
    }
    const { extractDocTitle } = await import('./ai/intents');
    const title = extractDocTitle(text);
    if (!title) {
      await sendWaMessage(sender, '講唔清要建立咩文件，試下「建立文件 題目」。');
      return;
    }
    const result = await createDocument(title, userRow!.id);
    await sendWaMessage(sender, result.text);
    return;
  }

  // 3. 文件自由數據意圖（「文件 X 加入 欄位：值…」）
  const docData = text.match(DOC_DATA_INTENT);
  if (docData?.[1]) {
    if (!canWrite) {
      await sendWaMessage(sender, '你嘅帳號冇加入文件數據嘅權限。');
      return;
    }
    const doc = await prisma.document.findFirst({ where: { title: docData[1] } });
    if (!doc) {
      await sendWaMessage(sender, `搵唔到文件《${docData[1]}》。`);
      return;
    }
    const dataPart = text.slice((docData.index ?? 0) + docData[0].length).trim();
    if (!dataPart) {
      await sendWaMessage(sender, '冇數據內容，試下「文件 X 加入 欄位：值」。');
      return;
    }
    const result = await addFreeDataToDocument({ documentId: doc.id, text: dataPart, userId: userRow!.id });
    if (result.ok && result.pairs) {
      const pendingText =
        (result.pending ?? []).length > 0
          ? `\n📝 ${result.pending!.length} 個欄位未有對應類型，已記低草稿（喺網頁 AI 助手確認建立）。`
          : '';
      await sendWaMessage(
        sender,
        `✅ 已加入《${doc.title}》自由數據：\n${result.pairs.map((p) => `· ${p.key}：${p.value}`).join('\n')}${pendingText}`,
      );
    } else {
      await sendWaMessage(sender, `加入失敗：${result.error ?? '未知'}`);
    }
    return;
  }

  // 4. 其他 → AI 對話（RAG：自動檢索實體 + 文件；所有角色只讀可用）
  try {
    await assertAiAvailable(); // T-043：全域停機 → 回停機提示
    const result = await chatWithEntities({ userMessage: text });
    await sendWaMessage(sender, result.reply, { aiRole: 'conversational' });
  } catch (err) {
    console.error('[wa-pipeline] AI 處理失敗：', err);
    await sendWaMessage(sender, '系統忙碌，請稍後再試。');
  }
}
