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
    <div>
      {error ? <p style={{ color: 'red' }}>{error}</p> : null}
      <table style={{ borderCollapse: 'collapse', marginTop: '1rem' }}>
        <thead>
          <tr>
            <th style={{ border: '1px solid #ccc', padding: '0.4rem' }}>欄位</th>
            <th style={{ border: '1px solid #ccc', padding: '0.4rem' }}>型別</th>
            <th style={{ border: '1px solid #ccc', padding: '0.4rem' }}>值</th>
            <th style={{ border: '1px solid #ccc', padding: '0.4rem' }}></th>
          </tr>
        </thead>
        <tbody>
          {fields.map((f) => (
            <FieldRow key={f.fieldId} field={f} onSave={saveField} />
          ))}
        </tbody>
      </table>
      <button type="button" onClick={deleteEntity} style={{ marginTop: '1rem', color: 'red' }}>
        刪除實體
      </button>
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
      <td style={{ border: '1px solid #ccc', padding: '0.4rem' }}>
        {field.name} <small>({field.slug})</small>
      </td>
      <td style={{ border: '1px solid #ccc', padding: '0.4rem' }}>{field.dataType}</td>
      <td style={{ border: '1px solid #ccc', padding: '0.4rem' }}>
        {field.dataType === 'reference' || field.dataType === 'json' ? (
          <pre style={{ margin: 0 }}>{stringifyValue(field.value)}</pre>
        ) : (
          <input
            type={field.dataType === 'number' ? 'number' : field.dataType === 'boolean' ? 'checkbox' : 'text'}
            checked={field.dataType === 'boolean' ? draft === 'true' : undefined}
            value={field.dataType === 'boolean' ? undefined : draft}
            onChange={(e) => setDraft(field.dataType === 'boolean' ? String(e.target.checked) : e.target.value)}
            style={{ width: '16rem' }}
          />
        )}
      </td>
      <td style={{ border: '1px solid #ccc', padding: '0.4rem' }}>
        <button type="button" onClick={submit} disabled={!dirty}>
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
