'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

interface FieldDef {
  id: string;
  name: string;
  slug: string;
  dataType: string;
  isRequired: boolean;
  sortOrder: number;
}

// 新增實體：為必填欄位各寫一筆初始值（每筆各自走寫入恢復機制）
export function NewEntityForm({ entityTypeId, fields }: { entityTypeId: string; fields: FieldDef[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const required = fields.filter((f) => f.isRequired).sort((a, b) => a.sortOrder - b.sortOrder);

  async function submit(formData: FormData) {
    setBusy(true);
    setError(null);
    const entityId = crypto.randomUUID();
    for (const field of required) {
      const value = String(formData.get(field.id) ?? '');
      const res = await fetch('/api/field-values', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'INSERT',
          payload: { entityId, entityTypeId, fieldId: field.id, value },
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(`欄位「${field.name}」寫入失敗：${body.error ?? res.status}`);
        setBusy(false);
        return;
      }
    }
    router.push(`/entities/${entityId}`);
    router.refresh();
  }

  if (required.length === 0) {
    return <p className="empty-state">此類型沒有必填欄位，無法以表單新增實體（可先以 API 寫入第一筆欄位值）。</p>;
  }

  return (
    <form action={submit} className="panel form-stack entity-form">
      <h3 className="form-title">新增實體</h3>
      {required.map((f) => (
        <label key={f.id} className="field">
          <span className="field__label">{f.name}</span>
          <input name={f.id} type={f.dataType === 'number' ? 'number' : 'text'} required className="input" />
        </label>
      ))}
      {error ? <p className="alert" role="alert">{error}</p> : null}
      <button type="submit" disabled={busy} className="btn btn--primary">
        {busy ? '寫入中…' : '建立'}
      </button>
    </form>
  );
}
