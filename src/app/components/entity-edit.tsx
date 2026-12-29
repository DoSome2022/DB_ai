'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

interface EditableField {
  fieldId: string;
  name: string;
  slug: string;
  dataType: string;
  value: unknown;
}

// 欄位值編輯：更新走 /api/field-values（寫入恢復機制）；可刪除整個實體
export function EntityEdit({ entityId, entityTypeId, fields }: { entityId: string; entityTypeId: string; fields: EditableField[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  async function saveField(fieldId: string, value: unknown) {
    setError(null);
    const res = await fetch('/api/field-values', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'UPDATE',
        payload: { entityId, entityTypeId, fieldId, value },
        beforeSnapshot: {},
      }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(`更新失敗：${body.error ?? res.status}`);
    }
    router.refresh();
  }

  async function deleteEntity() {
    if (!window.confirm('確定刪除此實體？依關聯 on_delete 行為可能影響引用它的資料。')) return;
    setError(null);
    const res = await fetch(`/api/entities/${entityId}`, { method: 'DELETE' });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      setError(`刪除失敗：${body.message ?? body.error ?? res.status}`);
      router.refresh();
    } else {
      router.push('/');
      router.refresh();
    }
  }

  return (
    <div className="entity-edit">
      {error ? <p className="alert" role="alert">{error}</p> : null}
      <div className="panel panel--table">
        <div className="table-wrap">
          <table className="data-table entity-table">
            <thead>
              <tr>
                <th>欄位</th>
                <th>型別</th>
                <th>值</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {fields.map((f) => (
                <FieldRow key={f.fieldId} field={f} onSave={saveField} />
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="entity-edit__danger">
        <button type="button" onClick={deleteEntity} className="btn btn--danger">
          刪除實體
        </button>
      </div>
    </div>
  );
}

function FieldRow({ field, onSave }: { field: EditableField; onSave: (fieldId: string, value: unknown) => Promise<void> }) {
  const [draft, setDraft] = useState<string>(() => stringifyValue(field.value));
  const dirty = draft !== stringifyValue(field.value);

  function submit() {
    void onSave(field.fieldId, parseValue(field.dataType, draft));
  }

  return (
    <tr>
      <td>
        <span className="field-name">{field.name}</span>{' '}
        <span className="field-slug mono">({field.slug})</span>
      </td>
      <td><span className="badge badge--blue">{field.dataType}</span></td>
      <td>
        {field.dataType === 'reference' || field.dataType === 'json' ? (
          <pre className="code-inline">{stringifyValue(field.value)}</pre>
        ) : (
          <input
            type={field.dataType === 'number' ? 'number' : field.dataType === 'boolean' ? 'checkbox' : 'text'}
            checked={field.dataType === 'boolean' ? draft === 'true' : undefined}
            value={field.dataType === 'boolean' ? undefined : draft}
            onChange={(e) => setDraft(field.dataType === 'boolean' ? String(e.target.checked) : e.target.value)}
            className={field.dataType === 'boolean' ? 'checkbox' : 'input input--value'}
          />
        )}
      </td>
      <td className="cell-actions">
        <button type="button" onClick={submit} disabled={!dirty} className="btn btn--primary btn--sm">
          儲存
        </button>
      </td>
    </tr>
  );
}

function stringifyValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function parseValue(dataType: string, raw: string): unknown {
  switch (dataType) {
    case 'number':
      return raw.trim() === '' ? '' : Number(raw);
    case 'boolean':
      return raw === 'true';
    case 'select': {
      // multiple 才 JSON 解析；單選直接傳字串
      try {
        const parsed = JSON.parse(raw);
        return parsed;
      } catch {
        return raw;
      }
    }
    case 'json':
      return JSON.parse(raw);
    case 'reference':
      return raw;
    default:
      return raw;
  }
}
