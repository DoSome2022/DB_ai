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
    <div className="recovery-log">
      <div className="table-toolbar">
        <span className="table-toolbar__count">共 {total} 筆</span>
        <div className="table-toolbar__actions">
          <button type="button" disabled={busy} onClick={() => void trigger({ sweep: 'pending' }, 'pending 掃描')} className="btn btn--ghost btn--sm">
            pending 超時掃描
          </button>
          <button type="button" disabled={busy} onClick={() => void trigger({ sweep: 'replay' }, '重放掃描')} className="btn btn--ghost btn--sm">
            重放掃描（failed &lt; 上限）
          </button>
        </div>
      </div>
      {error ? <p className="alert" role="alert">{error}</p> : null}
      <div className="table-wrap">
        <table className="data-table data-table--compact data-table--logs">
          <thead>
            <tr>
              <th>時間</th>
              <th>表</th>
              <th>動作</th>
              <th>狀態</th>
              <th>錯誤碼</th>
              <th>重試</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {logs.map((log) => (
              <tr key={log.id}>
                <td className="cell-time mono">{new Date(log.createdAt).toLocaleString()}</td>
                <td className="mono">{log.tableName}</td>
                <td><span className="badge badge--action">{log.action}</span></td>
                <td><span className="badge badge--status" data-status={log.status}>{log.status}</span></td>
                <td className="mono text-muted">{log.errorCode}</td>
                <td className="mono">{log.retryCount}</td>
                <td className="cell-actions">
                  {log.status === 'failed' ? (
                    <button type="button" disabled={busy} onClick={() => void trigger({ logId: log.id }, '單筆重放')} className="btn btn--primary btn--sm">
                      重放
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {logs.length === 0 ? <p className="empty-state empty-state--inline">尚無恢復日誌。</p> : null}
      </div>
    </div>
  );
}
