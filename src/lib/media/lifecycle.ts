import { promises as fs } from 'node:fs';
import path from 'node:path';
import { prisma } from '../db';
import { getMongo } from '../mongo';
import { writeWithRecovery } from '../recovery/intent';
import { executeMediaAssetWrite } from './write';
import { isOssConfigured } from './oss';
import { TABLE_MEDIA_ASSETS } from '../constants';
import { recordAudit } from '../audit';

// 媒體生命週期（T-040，docs/MEDIA.md）：
//   - 孤兒清理：OSS 有、PG media_assets 冇 → 刪 OSS（上傳後 DB 失敗嘅殘留）
//   - MongoDB 孤兒：識別結果有、PG 冇 → 刪（PG 刪後 Mongo 失敗嘅殘留）
//   - deleteMediaAsset：跨 PG/MongoDB/OSS 非原子，順序 PG → Mongo → OSS，
//     任一步失敗由孤兒清理兜底（禁止只刪一處）
// dev mock：OSS 未設時比對 ./media-local/ 目錄。

function localMediaDir(): string {
  return path.resolve('./media-local');
}

/** 列出現有物件（真 OSS：list；dev mock：media-local 檔） */
async function listObjectKeys(): Promise<string[]> {
  if (isOssConfigured()) {
    // 真 OSS：遞迴 list 全部 object
    const { default: OSS } = await import('ali-oss');
    const client = new OSS({
      endpoint: process.env.OSS_ENDPOINT as string,
      bucket: process.env.OSS_BUCKET as string,
      accessKeyId: process.env.OSS_ACCESS_KEY_ID as string,
      accessKeySecret: process.env.OSS_ACCESS_KEY_SECRET as string,
      secure: true,
    });
    const keys: string[] = [];
    let marker: string | undefined;
    do {
      const result = await client.list({ 'max-keys': 1000, marker }, {});
      for (const obj of result.objects ?? []) {
        if (obj.name) keys.push(obj.name);
      }
      marker = result.nextMarker;
    } while (marker);
    return keys;
  }
  // dev mock：掃 media-local
  const dir = localMediaDir();
  const walk = async (rel: string): Promise<string[]> => {
    const abs = path.join(dir, rel);
    const entries = await fs.readdir(abs, { withFileTypes: true }).catch(() => []);
    const out: string[] = [];
    for (const e of entries) {
      if (e.isDirectory()) out.push(...(await walk(path.join(rel, e.name))));
      else out.push(path.join(rel, e.name).replace(/\\/g, '/'));
    }
    return out;
  };
  return walk('');
}

async function deleteObject(objectKey: string): Promise<void> {
  if (isOssConfigured()) {
    const { default: OSS } = await import('ali-oss');
    const client = new OSS({
      endpoint: process.env.OSS_ENDPOINT as string,
      bucket: process.env.OSS_BUCKET as string,
      accessKeyId: process.env.OSS_ACCESS_KEY_ID as string,
      accessKeySecret: process.env.OSS_ACCESS_KEY_SECRET as string,
      secure: true,
    });
    await client.delete(objectKey);
  } else {
    await fs.unlink(path.join(localMediaDir(), objectKey)).catch(() => {});
  }
}

export interface OrphanCleanupResult {
  removedOss: string[];
  removedMongo: string[];
}

/** 孤兒清理：OSS/Mongo 有、PG 冇 → 刪 */
export async function cleanupMediaOrphans(): Promise<OrphanCleanupResult> {
  const dbKeys = new Set(
    (await prisma.mediaAsset.findMany({ select: { objectKey: true } })).map((r) => r.objectKey),
  );
  const result: OrphanCleanupResult = { removedOss: [], removedMongo: [] };

  // OSS 孤兒
  const ossKeys = await listObjectKeys();
  for (const key of ossKeys) {
    if (!dbKeys.has(key)) {
      try {
        await deleteObject(key);
        result.removedOss.push(key);
      } catch (err) {
        console.warn('[media-lifecycle] OSS 孤兒刪除失敗：', key, err);
      }
    }
  }

  // MongoDB 孤兒（識別結果）
  const db = await getMongo();
  if (db) {
    try {
      const mongoKeys = await db
        .collection('media_assets')
        .find({}, { projection: { objectKey: 1 } })
        .toArray();
      for (const doc of mongoKeys) {
        const key = (doc as { objectKey?: string }).objectKey;
        if (key && !dbKeys.has(key)) {
          await db.collection('media_assets').deleteOne({ objectKey: key });
          result.removedMongo.push(key);
        }
      }
    } catch (err) {
      console.warn('[media-lifecycle] Mongo 孤兒清理失敗：', err);
    }
  }
  return result;
}

export type MediaDeleteResult =
  | { ok: true; objectKey: string }
  | { ok: false; reason: 'NOT_FOUND' | 'DB_FAILED' };

/** 刪除媒體（跨庫非原子：PG → Mongo → OSS；殘留由孤兒清理兜底） */
export async function deleteMediaAsset(objectKey: string, userId: string): Promise<MediaDeleteResult> {
  const existing = await prisma.mediaAsset.findUnique({ where: { objectKey } });
  if (!existing) {
    return { ok: false, reason: 'NOT_FOUND' };
  }

  // 1. PG（withRecovery 可重放）
  const result = await writeWithRecovery({
    tableName: TABLE_MEDIA_ASSETS,
    action: 'DELETE',
    payload: { objectKey },
    beforeSnapshot: { objectKey },
    ctx: { userId, actorType: 'user' },
    execute: (tx, p, c) => executeMediaAssetWrite(tx, p, c, 'DELETE'),
  });
  if (!result.ok) {
    return { ok: false, reason: 'DB_FAILED' };
  }

  // 2. MongoDB 識別結果
  const db = await getMongo();
  if (db) {
    await db.collection('media_assets').deleteOne({ objectKey }).catch(() => {});
  }
  // 3. OSS
  await deleteObject(objectKey).catch((err) => console.warn('[media-lifecycle] OSS 刪除失敗：', objectKey, err));

  void recordAudit({ actorType: 'user', userId, action: 'media.delete', detail: { objectKey } });
  return { ok: true, objectKey };
}
