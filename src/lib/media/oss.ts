import OSS from 'ali-oss';
import { randomUUID } from 'node:crypto';

// 阿里雲 OSS 存取（T-035，docs/MEDIA.md）：
//   - object_key 不可猜測：media/{entity_id|wa}/{uuid}.{ext}
//   - 憑證 env 注入（OSS_ENDPOINT/BUCKET/ACCESS_KEY_ID/ACCESS_KEY_SECRET）
//   - dev：OSS_* 未設 → mock 本地存放（./media-local/，gitignored），
//     管線照行（先 OSS 後 DB 語意不變），補真憑證即上線

export function isOssConfigured(): boolean {
  return Boolean(
    process.env.OSS_ENDPOINT && process.env.OSS_BUCKET &&
    process.env.OSS_ACCESS_KEY_ID && process.env.OSS_ACCESS_KEY_SECRET,
  );
}

function getClient(): OSS | null {
  if (!isOssConfigured()) return null;
  return new OSS({
    endpoint: process.env.OSS_ENDPOINT as string,
    bucket: process.env.OSS_BUCKET as string,
    accessKeyId: process.env.OSS_ACCESS_KEY_ID as string,
    accessKeySecret: process.env.OSS_ACCESS_KEY_SECRET as string,
    secure: true,
  });
}

/** 上傳 buffer → object_key；OSS 未設 → dev mock 寫本地檔 */
export async function putMediaObject(
  objectKey: string,
  buffer: Buffer,
  mime: string,
): Promise<void> {
  const client = getClient();
  if (client) {
    await client.put(objectKey, buffer, { mime });
    return;
  }
  // dev mock：本地目錄代替 OSS（gitignored）
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const path = `./media-local/${objectKey}`;
  mkdirSync(require('node:path').dirname(path), { recursive: true });
  writeFileSync(path, buffer);
  console.log(`[media] [DEV MOCK OSS] 已存 ${objectKey}（${buffer.length} bytes）`);
}

/** 生成不可猜測 object_key（MEDIA.md） */
export function buildObjectKey(owner: string | undefined, ext: string): string {
  return `media/${owner ?? 'wa'}/${randomUUID()}.${ext}`;
}
