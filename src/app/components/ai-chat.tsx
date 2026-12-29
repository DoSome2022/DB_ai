'use client';

import { useState } from 'react';

// 首頁 AI 助手（T-016）：POST /api/ai/chat（conversational 管線，只組話）。
// 對話歷史只存 session 本地 state（無狀態硬約束：唔落 localStorage / DB）。

interface ChatEntry {
  role: 'user' | 'assistant';
  text: string;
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
      if (!res.ok) {
        setError(`AI 暫時無法回應（${res.status}）。`);
      } else {
        const data = (await res.json()) as { reply?: string };
        setHistory((h) => [...h, { role: 'assistant', text: data.reply ?? '（冇回應）' }]);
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
              <span className="ai-chat__text">{entry.text}</span>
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
