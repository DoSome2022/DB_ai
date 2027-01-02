// 聊天意圖偵測（共享：網頁 chat route 同 WhatsApp 管線共用，確定性 regex 唔經 AI）

/** 寫入意圖：以加入/新增/添加/建立開頭（可帶 幫我/請） */
export const WRITE_INTENT = /^(幫我|幫|請|麻煩你|可否)?\s*(加入|新增|添加|建立|加|增加)/;

/** 文件建立意圖：「建立/新增…文件 X」 */
export const DOC_CREATE_INTENT = /(建立|新增|加入|開|寫|做|建立一份|建立一個).{0,8}文件/;

/** 文件自由數據意圖：「文件 X 加入…」 */
export const DOC_DATA_INTENT = /文件\s*[《「]?([^《》「」\s]+)[》」]?\s*(加入|加上|添加)/;

/** 由訊息抽文件題目：「建立文件 沙菲治」→ 沙菲治；「建立一份叫《沙菲治》的文件」→ 沙菲治 */
export function extractDocTitle(message: string): string | null {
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
  const fallback = message.match(/[叫名][做為为]?\s*[《「"]?([^《「」》"]+)[》」"]?\s*的?\s*文件/);
  if (fallback?.[1]) return fallback[1].trim();
  return null;
}
