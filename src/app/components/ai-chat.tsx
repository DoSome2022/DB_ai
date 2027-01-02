'use client';

import { useState } from 'react';

// 首頁 AI 助手（T-016）：POST /api/ai/chat（conversational 管線，只組話）。
// 對話歷史只存 session 本地 state（無狀態硬約束：唔落 localStorage / DB）。

interface PendingItem {
  id: string;
  name: string;
  value: string;
}

interface ChatEntry {
  role: 'user' | 'assistant';
  text: string;
  /** 待建項目草稿（T-027）：有就顯示確認彈窗 */
  pending?: PendingItem[];
  /** 用戶確認/略過後嘅結果文字 */
  resolvedText?: string;
}

export function AiChat() {
  const [message, setMessage] = useState('');
  const [history, setHistory] = useState<ChatEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const text = message.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    setHistory((h) => [...h, { role: 'user', text }]);
    setMessage('');
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: text }),
      });
      if (res.status === 401) {
        // 登入 session 過期（JWT 15 分鐘強制過期，docs/AUTH.md）：直接導向登入頁
        window.location.href = '/login';
        return;
      }
      if (!res.ok) {
        // 寫入失敗（422）有結構化原因：顯示具體原因而唔係食咗佢
        const body = (await res.json().catch(() => null)) as {
          reason?: string;
          skippedFields?: Array<{ fieldSlug: string; reason: string }>;
        } | null;
        const REASON_TEXT: Record<string, string> = {
          NO_ENTITY_TYPE: 'AI 未能識別要寫入邊個實體類型，試下寫清楚（例如「幫加入數據 水果 橙」）。',
          UNKNOWN_ENTITY_TYPE: 'AI 識別嘅實體類型唔存在，請用平台已建立嘅類型。',
          NO_VALID_FIELDS: 'AI 搵到類型但欄位值全部唔通過驗證。',
          PARTIAL_WRITE_FAILED: '部分寫入失敗（可經恢復日誌重放）。',
          INVALID_TEXT: '輸入唔啱格式。',
        };
        const reason = body?.reason ?? '';
        const skipped = (body?.skippedFields ?? []).map((s) => `${s.fieldSlug}（${s.reason}）`).join('、');
        const text = REASON_TEXT[reason] ?? (reason ? `寫入失敗：${reason}` : `AI 暫時無法回應（${res.status}）`);
        setHistory((h) => [
          ...h,
          { role: 'assistant', text: skipped ? `${text}\n跳過：${skipped}` : text },
        ]);
      } else {
        const data = (await res.json()) as { kind?: string; text?: string; reply?: string; ok?: boolean; entityTypeSlug?: string; writtenFields?: number; skippedFields?: Array<{ fieldSlug: string; reason: string }>; reason?: string; pending?: PendingItem[]; jobId?: string };
        if (data.kind === 'job' && data.jobId) {
          // T-041：conversational 行 ai_jobs 隊列 → 輪詢狀態
          const poll = async (attempts: number): Promise<void> => {
            if (attempts > 40) {
              setHistory((h) => [...h, { role: 'assistant', text: 'AI 處理超時，請稍後再試。' }]);
              return;
            }
            try {
              const jobRes = await fetch(`/api/ai/jobs/${data.jobId}`);
              if (jobRes.status === 401) {
                window.location.href = '/login';
                return;
              }
              if (jobRes.ok) {
                const job = (await jobRes.json()) as { status?: string; result?: { reply?: string }; errorCode?: string | null };
                if (job.status === 'succeeded') {
                  setHistory((h) => [...h, { role: 'assistant', text: job.result?.reply ?? '（冇回應）' }]);
                  return;
                }
                if (job.status === 'failed') {
                  setHistory((h) => [...h, { role: 'assistant', text: `AI 處理失敗（${job.errorCode ?? '未知'}），請稍後再試。` }]);
                  return;
                }
              }
            } catch {
              // 輪詢失敗照等下次
            }
            setTimeout(() => void poll(attempts + 1), 1500);
          };
          setHistory((h) => [...h, { role: 'assistant', text: '思考中…' }]);
          void poll(0);
        } else if (data.kind === 'command') {
          // 指令結果（/all /create /add）；pending 草稿會出確認彈窗（T-027）
          setHistory((h) => [...h, { role: 'assistant', text: data.text ?? '（冇回應）', pending: data.pending ?? [] }]);
        } else if (data.kind === 'write') {
          // 寫入結果（T-019）：顯示建立咗幾多實體/欄位 + 跳過項
          const parts: string[] = [];
          if (data.ok) {
            parts.push(`已寫入「${data.entityTypeSlug ?? ''}」：${data.writtenFields ?? 0} 個欄位`);
          } else {
            parts.push(`寫入失敗：${data.reason ?? '未知原因'}`);
          }
          for (const s of data.skippedFields ?? []) {
            parts.push(`· 跳過 ${s.fieldSlug}：${s.reason}`);
          }
          setHistory((h) => [...h, { role: 'assistant', text: parts.join('\n') }]);
        } else {
          setHistory((h) => [...h, { role: 'assistant', text: data.reply ?? '（冇回應）' }]);
        }
      }
    } catch {
      setError('AI 暫時無法回應。');
    }
    setBusy(false);
  }

  return (
    <div className="panel panel--logs">
      <h3 className="form-title">AI 助手</h3>
      <div className="ai-chat__log" aria-live="polite">
        {history.length === 0 ? (
          <p className="text-muted" style={{ fontSize: 13 }}>可以問我關於平台資料嘅問題（只會根據後台資料回答）。</p>
        ) : (
          history.map((entry, i) => (
            <div key={i} className={`ai-chat__msg ai-chat__msg--${entry.role}`}>
              <span className="ai-chat__who mono">{entry.role === 'user' ? 'YOU' : 'AI'}</span>
              <span className="ai-chat__text">
                {entry.text}
                {entry.resolvedText ? <><br /><span className="text-muted">{entry.resolvedText}</span></> : null}
                {entry.pending && entry.pending.length > 0 && !entry.resolvedText ? (
                  <PendingPanel
                    items={entry.pending}
                    onDone={(text) =>
                      setHistory((h) => h.map((x, j) => (j === i ? { ...x, resolvedText: text } : x)))
                    }
                  />
                ) : null}
              </span>
            </div>
          ))
        )}
        {busy ? <p className="ai-chat__msg ai-chat__msg--assistant"><span className="mono">AI</span> 思考中…</p> : null}
      </div>
      {error ? <p className="alert" role="alert">{error}</p> : null}
      <form onSubmit={send} className="form-row" style={{ marginTop: '0.9rem' }}>
        <input
          className="input"
          placeholder="問啲嘢，例如：我而家有咩實體類型？"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          maxLength={5000}
        />
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
          {busy ? '思考中…' : '發送'}
        </button>
      </form>
    </div>
  );
}

// 待建項目確認彈窗（T-027）：詳細列出要新增嘅類型；勾選確認建立 / 略過
function PendingPanel({
  items,
  onDone,
}: {
  items: PendingItem[];
  onDone: (text: string) => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(items.map((i) => i.id)));
  const [busy, setBusy] = useState(false);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function confirm() {
    if (busy || selected.size === 0) return;
    setBusy(true);
    try {
      const res = await fetch('/api/ai/pending-creations', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'confirm', ids: [...selected] }),
      });
      const data = (await res.json()) as { created?: Array<{ name: string; slug: string }>; errors?: string[] };
      const created = (data.created ?? []).map((c) => `${c.name}(${c.slug})`).join('、');
      const errors = (data.errors ?? []).join('、');
      onDone(
        created || errors
          ? `✅ 已建立：${created}${errors ? `\n⚠️ 失敗：${errors}` : ''}`
          : '✅ 已建立。',
      );
    } catch {
      onDone('確認失敗，請稍後再試。');
    }
    setBusy(false);
  }

  async function dismiss() {
    if (busy) return;
    setBusy(true);
    try {
      await fetch('/api/ai/pending-creations', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'dismiss', ids: items.map((i) => i.id) }),
      });
      onDone('已略過全部待建項目。');
    } catch {
      onDone('略過失敗，請稍後再試。');
    }
    setBusy(false);
  }

  return (
    <span className="pending-panel">
      <span className="pending-panel__title">以下欄位喺系統未有對應數據類型，要幫你建立嗎？</span>
      {items.map((item) => (
        <label key={item.id} className="checkbox-field pending-panel__item">
          <input
            type="checkbox"
            className="checkbox"
            checked={selected.has(item.id)}
            onChange={() => toggle(item.id)}
          />
          {item.name}
          {item.value ? <span className="text-muted">（值：{item.value}）</span> : null}
        </label>
      ))}
      <span className="pending-panel__actions">
        <button type="button" className="btn btn--primary btn--sm" disabled={busy || selected.size === 0} onClick={() => void confirm()}>
          建立選中項目
        </button>
        <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => void dismiss()}>
          全部略過
        </button>
      </span>
    </span>
  );
}
