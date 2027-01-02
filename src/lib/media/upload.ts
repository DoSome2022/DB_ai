import { buildObjectKey, putMediaObject } from './oss';
import { executeMediaAssetWrite } from './write';
import { writeWithRecovery } from '../recovery/intent';
import { TABLE_MEDIA_ASSETS } from '../constants';
import { recordAudit } from '../audit';
import { recordEvent } from '../observability';

// 媒體上傳管線（T-035，docs/MEDIA.md）：
//   三層審查（副檔名白名單 → 魔術字節 → 大小限制）→ 先 OSS 後 DB + 補償：
//   1. 上傳 OSS → object_key
//   2. withRecovery 記意圖（payload 含 object_key，executor 冪等）
//   3. 成功 succeeded；失敗 failed → 重放用 object_key 補 DB（唔重傳 OSS）
//   4. OSS 上傳失敗 → 唔記 DB 意圖，直接報失敗
// 內容檢測（OSS 掃描）係配置層，T-040 接入。

export type MediaType = 'image' | 'video' | 'audio' | 'document';

export type UploadResult =
  | { ok: true; objectKey: string; mediaType: MediaType; size: number }
  | { ok: false; reason: 'INVALID_EXTENSION' | 'MAGIC_MISMATCH' | 'SIZE_EXCEEDED' | 'OSS_FAILED' | 'DB_FAILED' };

const EXT_WHITELIST: Record<MediaType, string[]> = {
  image: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
  video: ['mp4'],
  audio: ['mp3', 'ogg', 'wav'],
  document: ['pdf'],
};

const SIZE_LIMITS: Record<MediaType, number> = {
  image: 5 * 1024 * 1024, // 5MB
  video: 16 * 1024 * 1024, // 16MB
  audio: 16 * 1024 * 1024, // 16MB
  document: 16 * 1024 * 1024,
};

/** 魔術字節驗證（關鍵層：唔信任檔名；song.jpg.exe.mp3 必拒） */
function matchMagic(buffer: Buffer, type: MediaType, ext: string): boolean {
  const hex = (start: number, len: number) => buffer.subarray(start, start + len).toString('hex');
  switch (type) {
    case 'image': {
      if (ext === 'jpg' || ext === 'jpeg') return hex(0, 3) === 'ffd8ff';
      if (ext === 'png') return hex(0, 8) === '89504e470d0a1a0a';
      if (ext === 'gif') return buffer.subarray(0, 4).toString('ascii') === 'GIF8';
      if (ext === 'webp') return buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
      return false;
    }
    case 'video':
      return buffer.subarray(4, 8).toString('ascii') === 'ftyp';
    case 'audio': {
      if (ext === 'mp3') return buffer.subarray(0, 3).toString('ascii') === 'ID3' || hex(0, 1) === 'ff';
      if (ext === 'ogg') return buffer.subarray(0, 4).toString('ascii') === 'OggS';
      if (ext === 'wav') return buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WAVE';
      return false;
    }
    case 'document':
      return buffer.subarray(0, 4).toString('ascii') === '%PDF';
  }
}

/** 副檔名白名單：拒多 "." 或含 ":" 檔名 */
function parseExtension(fileName: string): { ext: string; type: MediaType } | null {
  if (fileName.includes(':') || fileName.split('.').length > 2) return null; // song.jpg.exe.mp3 拒
  const dot = fileName.lastIndexOf('.');
  if (dot === -1) return null;
  const ext = fileName.slice(dot + 1).toLowerCase();
  for (const [type, exts] of Object.entries(EXT_WHITELIST)) {
    if (exts.includes(ext)) return { ext, type: type as MediaType };
  }
  return null;
}

export async function uploadMedia(input: {
  buffer: Buffer;
  fileName: string;
  mime: string;
  userId: string;
  waSenderId?: string;
  entityId?: string;
}): Promise<UploadResult> {
  // —— 三層審查 ——
  const parsed = parseExtension(input.fileName);
  if (!parsed) {
    return { ok: false, reason: 'INVALID_EXTENSION' };
  }
  if (input.buffer.length === 0 || !matchMagic(input.buffer, parsed.type, parsed.ext)) {
    return { ok: false, reason: 'MAGIC_MISMATCH' };
  }
  if (input.buffer.length > SIZE_LIMITS[parsed.type]) {
    return { ok: false, reason: 'SIZE_EXCEEDED' };
  }

  // —— 先 OSS 後 DB ——
  const objectKey = buildObjectKey(input.entityId ?? input.waSenderId, parsed.ext);
  try {
    await putMediaObject(objectKey, input.buffer, input.mime);
  } catch (err) {
    // OSS 失敗 → 唔記 DB 意圖（MEDIA.md 步驟 6）
    console.error('[media] OSS 上傳失敗：', err);
    recordEvent('media.oss_failed', { fileName: input.fileName });
    return { ok: false, reason: 'OSS_FAILED' };
  }

  const result = await writeWithRecovery({
    tableName: TABLE_MEDIA_ASSETS,
    action: 'INSERT',
    payload: {
      objectKey,
      mediaType: parsed.type,
      mime: input.mime,
      size: input.buffer.length,
      originalName: input.fileName,
      waSenderId: input.waSenderId ?? null,
      entityId: input.entityId ?? null,
    },
    ctx: { userId: input.userId, actorType: 'user' },
    execute: (tx, p, c) => executeMediaAssetWrite(tx, p, c, 'INSERT'),
  });

  if (!result.ok) {
    return { ok: false, reason: 'DB_FAILED' };
  }
  void recordAudit({
    actorType: 'user',
    userId: input.userId,
    action: 'media.upload',
    detail: { objectKey, mediaType: parsed.type, size: input.buffer.length, originalName: input.fileName },
  });
  return { ok: true, objectKey, mediaType: parsed.type, size: input.buffer.length };
}
