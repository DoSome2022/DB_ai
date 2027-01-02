import { Db, MongoClient, type Collection, type Document } from 'mongodb';

// mongodb 嘅 Document 係 type alias；export 為 interface 可直接 extends
export type { Document };

// MongoDB 連線（T-006，docs/CONVERSATION.md 硬約束）：
//   - 只存對話記錄（messages / conversations / media_assets），
//     禁止放關係模型數據（entity_types / field_values / 恢復日誌 / 用戶）
//   - 對話寫入唔走 write_recovery_logs（靠副本集 + 驅動重試）
//   - 禁止跨 PG/MongoDB 原子事務；entity 關聯用 entity_id 字串
// 降級：MongoDB 唔可用 → getMongo() 回 null，呼叫方按「對話接口降級不 500」處理。

let client: MongoClient | null = null;
let connectPromise: Promise<Db | null> | null = null;
let warned = false;

export interface MessageDoc extends Document {
  conversationId: string; // 會話線程 ID
  entityId?: string | null; // 關聯 PG 實體（字串，應用層一致）
  waSenderId?: string | null; // WhatsApp 發送者（WHATSAPP.md）
  aiRole?: string | null; // AI 對話：maintainer/extractor/retriever/conversational
  direction: 'inbound' | 'outbound';
  sender?: Record<string, unknown>;
  content: unknown; // 任意結構（文本/媒體引用/互動回覆…）
  status: 'sent' | 'delivered' | 'read' | 'failed';
  metadata?: Record<string, unknown>;
}

export interface ConversationDoc extends Document {
  entityId?: string | null;
  participants: string[];
  lastMessageAt: Date;
  messageCount: number;
}

/** 懶連線（副本集 rs0；直接連線繞過成員發現——宿主 dev server 經發布端口存取） */
export function getMongo(): Promise<Db | null> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    if (!warned) {
      console.warn('[mongo] MONGODB_URI 未設定，對話功能降級');
      warned = true;
    }
    return Promise.resolve(null);
  }
  if (!client) {
    const c = new MongoClient(uri, {
      connectTimeoutMS: 3_000,
      serverSelectionTimeoutMS: 5_000,
      retryWrites: true,
    });
    client = c;
    connectPromise = c
      .connect()
      .then(async (m) => {
        const db = m.db();
        await ensureIndexes(db);
        return db;
      })
      .catch((err) => {
        if (!warned) {
          console.warn('[mongo] 連線失敗，對話功能降級：', err?.message ?? err);
          warned = true;
        }
        // 失敗重置：下次呼叫重試（唔好將失敗狀態永久 cache）
        client = null;
        connectPromise = null;
        return null;
      });
  }
  return connectPromise ?? Promise.resolve(null);
}

/** 索引（docs/CONVERSATION.md）；首次連線建一次 */
async function ensureIndexes(db: Db): Promise<void> {
  try {
    await Promise.all([
      db.collection('messages').createIndex({ conversationId: 1, timestamp: -1 }),
      db.collection('messages').createIndex({ entityId: 1, timestamp: -1 }),
      db.collection('messages').createIndex({ status: 1 }),
      db.collection('conversations').createIndex({ entityId: 1 }),
      db.collection('conversations').createIndex({ lastMessageAt: -1 }),
    ]);
  } catch (err) {
    // 索引建立失敗唔阻斷連線（降級照用；單節點開發環境偶發）
    console.warn('[mongo] 索引建立失敗：', err);
  }
}

async function col<T extends Document>(name: string): Promise<Collection<T> | null> {
  const db = await getMongo();
  return db ? db.collection<T>(name) : null;
}

/** 寫入一筆訊息（高寫入路徑 insertOne，唔經 write_recovery_logs） */
export async function insertMessage(msg: Omit<MessageDoc, 'status'> & { status?: MessageDoc['status'] }): Promise<string | null> {
  const messages = await col<MessageDoc & { timestamp: Date }>('messages');
  if (!messages) return null;
  const doc = {
    ...msg,
    status: msg.status ?? 'sent',
    timestamp: new Date(),
  };
  const res = await messages.insertOne(doc as never);
  // 更新/建立 conversation 計數（best-effort，失敗唔影響訊息已寫）
  void (async () => {
    const conversations = await col<ConversationDoc & { _id: unknown }>('conversations');
    if (!conversations) return;
    await conversations.updateOne(
      { _id: msg.conversationId },
      {
        $set: {
          entityId: msg.entityId ?? null,
          participants: msg.waSenderId ? [msg.waSenderId] : [],
          lastMessageAt: new Date(),
        },
        $inc: { messageCount: 1 },
        $setOnInsert: { _id: msg.conversationId },
      },
      { upsert: true },
    );
  })().catch(() => {});
  return res.insertedId.toString();
}

/** 依會話讀最近訊息（對話上下文；每次從 MongoDB 取，禁止 session） */
export async function listMessages(conversationId: string, limit = 50): Promise<Array<unknown> | null> {
  const messages = await col<MessageDoc & { timestamp: Date }>('messages');
  if (!messages) return null;
  return messages.find({ conversationId }).sort({ timestamp: -1 }).limit(limit).toArray();
}

/** 依實體讀關聯訊息 */
export async function listMessagesByEntity(entityId: string, limit = 50): Promise<Array<unknown> | null> {
  const messages = await col<MessageDoc & { timestamp: Date }>('messages');
  if (!messages) return null;
  return messages.find({ entityId }).sort({ timestamp: -1 }).limit(limit).toArray();
}

/** health check：ping 一次 */
export async function pingMongo(): Promise<boolean> {
  try {
    const db = await getMongo();
    if (!db) return false;
    await db.admin().ping();
    return true;
  } catch {
    return false;
  }
}

export async function closeMongo(): Promise<void> {
  if (client) {
    await client.close().catch(() => {});
    client = null;
    connectPromise = null;
  }
}
