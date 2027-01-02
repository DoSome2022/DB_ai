import { z } from 'zod';
import { getMongo } from '../mongo';

// 媒體識別（T-036，docs/MEDIA.md）：
//   圖片：OCR + 描述（本地 Ollama vision，OLLAMA_VISION_MODEL）
//   語音：ASR 延後（Ollama 無 whisper，需獨立方案 whisper.cpp/faster-whisper）
//   影片：延後（MEDIA.md 已定）
// 識別結果寫 MongoDB `media_assets` 集合（唔經 recovery，CONVERSATION.md）；
// 模型唔可用 → 降級回 null（唔拋錯，唔阻斷媒體儲存）。

const visionOutputSchema = z.object({
  description: z.string().max(2000).default(''),
  ocrText: z.string().max(5000).default(''),
});

const VISION_PROMPT = [
  '睇呢張圖片，輸出 JSON：',
  '- description：圖片內容簡短描述（繁體中文）',
  '- ocrText：圖片入面所有文字（逐字抄錄；冇字就空字串）',
].join('\n');

export interface RecognitionResult {
  description: string;
  ocrText: string;
  model: string;
}

/** 圖片識別（OCR + 描述）；vision model 未設/唔可用 → null */
export async function recognizeImage(objectKey: string, buffer: Buffer): Promise<RecognitionResult | null> {
  const baseUrl = process.env.OLLAMA_BASE_URL;
  const model = process.env.OLLAMA_VISION_MODEL;
  if (!baseUrl || !model) {
    console.warn('[media] OLLAMA_VISION_MODEL 未設，圖片識別降級');
    return null;
  }
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt: VISION_PROMPT,
        images: [buffer.toString('base64')],
        stream: false,
        format: visionOutputSchema.toJSONSchema(),
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) {
      console.warn('[media] vision 模型回應錯誤：', res.status);
      return null;
    }
    const body = (await res.json()) as { response?: string };
    const parsed = visionOutputSchema.safeParse(JSON.parse(body.response ?? '{}'));
    if (!parsed.success) {
      console.warn('[media] vision 輸出唔過 Zod：', parsed.error.issues.slice(0, 2));
      return null;
    }
    return { ...parsed.data, model };
  } catch (err) {
    console.warn('[media] 圖片識別失敗（降級）：', err);
    return null;
  }
}

/** 識別結果寫 MongoDB media_assets 集合（唔經 recovery） */
export async function storeRecognition(objectKey: string, result: RecognitionResult): Promise<boolean> {
  try {
    const db = await getMongo();
    if (!db) return false;
    await db.collection('media_assets').insertOne({
      objectKey,
      description: result.description,
      ocrText: result.ocrText,
      model: result.model,
      createdAt: new Date(),
    });
    return true;
  } catch (err) {
    console.warn('[media] 識別結果寫 MongoDB 失敗：', err);
    return false;
  }
}

/** 語音 ASR：延後（Ollama 無 whisper；MEDIA.md 需要獨立方案） */
export async function recognizeAudio(_objectKey: string, _buffer: Buffer): Promise<null> {
  console.warn('[media] ASR 延後：Ollama 唔支援 whisper，需 whisper.cpp/faster-whisper 獨立方案');
  return null;
}
