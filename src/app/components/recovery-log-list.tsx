'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

interface LogRow {
  id: string;
  tableName: string;
  action: string;
  status: string;
  errorCode: string | null;
  errorMessage: string | null;
  retryCount: number;
  createdAt: string;
  completedAt: string | null;
}

export function RecoveryLogList({ logs, total }: { logs: LogRow[]; total: number }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function trigger(body: Record<string, unknown>, label: string) {
    setBusy(true);
    setError(null);
    const res = await fetch('/api/admin/recovery-logs/replay', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; reason?: string };
    if (!res.ok) setError(`${label} 失敗：${data.reason ?? res.status}`);
    setBusy(false);
    router.refresh();
  }

  return (
    <div>
      <p>
        共 {total} 筆
        <button type="button" disabled={busy} onClick={() => void trigger({ sweep: 'pending' }, 'pending 掃描')} style={{ marginLeft: '1rem' }}>
          pending 超時掃描
        </button>
        <button type="button" disabled={busy} onClick={() => void trigger({ sweep: 'replay' }, '重放掃描')} style={{ marginLeft: '0.5rem' }}>
          重放掃描（failed &lt; 上限）
        </button>
      </p>
      {error ? <p style={{ color: 'red' }}>{error}</p> : null}
      <table style={{ borderCollapse: 'collapse', fontSize: '0.85rem' }}>
        <thead>
          <tr>
            <th style={th}>時間</th>
            <th style={th}>表</th>
            <th style={th}>動作</th>
            <th style={th}>狀態</th>
            <th style={th}>錯誤碼</th>
            <th style={th}>重試</th>
            <th style={th}></th>
          </tr>
        </thead>
        <tbody>
          {logs.map((log) => (
            <tr key={log.id}>
              <td style={td}>{new Date(log.createdAt).toLocaleString()}</td>
              <td style={td}>{log.tableName}</td>
              <td style={td}>{log.action}</td>
              <td style={td}>{log.status}</td>
              <td style={td}>{log.errorCode}</td>
              <td style={td}>{log.retryCount}</td>
              <td style={td}>
                {log.status === 'failed' ? (
                  <button type="button" disabled={busy} onClick={() => void trigger({ logId: log.id }, '單筆重放')}>
                    重放
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const th = { border: '1px solid #ccc', padding: '0.3rem' } as const;
const td = { border: '1px solid #ccc', padding: '0.3rem' } as const;
