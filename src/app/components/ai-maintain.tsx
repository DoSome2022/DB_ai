'use client';

import { useState } from 'react';

// admin AI 維護建議（T-016）：POST /api/ai/maintain（maintainer 管線，只讀）。
// 建議僅供參考——執行須由人工經既有 admin 路徑確認（docs/AI.md）。

interface Suggestion {
  kind: string;
  detail: string;
}

interface MaintainResponse {
  suggestions: Suggestion[];
  provider: string;
  summary: { stats: Record<string, number> };
}

export function AiMaintain() {
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState<MaintainResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/ai/maintain', { method: 'POST' });
      if (!res.ok) {
        setError(`AI 暫時無法回應（${res.status}）。`);
      } else {
        setData((await res.json()) as MaintainResponse);
      }
    } catch {
      setError('AI 暫時無法回應。');
    }
    setBusy(false);
  }

  return (
    <div className="panel panel--logs">
      <div className="table-toolbar">
        <span className="table-toolbar__count">
          AI 維護建議{data ? ` · ${data.provider}` : ''}
        </span>
        <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => void run()}>
          {busy ? '分析中…' : '產生建議'}
        </button>
      </div>
      {error ? <p className="alert" role="alert">{error}</p> : null}
      {data ? (
        <>
          {data.suggestions.length === 0 ? (
            <p className="empty-state empty-state--inline">AI 暫時冇建議。</p>
          ) : (
            <ul className="ai-suggestions">
              {data.suggestions.map((s, i) => (
                <li key={i} className="ai-suggestions__item">
                  <span className="badge badge--gold">{s.kind}</span>
                  <span>{s.detail}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p className="text-muted" style={{ fontSize: 13 }}>
          分析全庫資料（實體數、重複、缺值、failed 日誌）並提出管理建議；只讀，唔會改任何資料。
        </p>
      )}
    </div>
  );
}
