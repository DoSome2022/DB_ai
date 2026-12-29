'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

// admin Schema 管理表單：全部呼叫 REST API（走寫入恢復機制），完成後 router.refresh()

async function call(url: string, init: RequestInit): Promise<{ ok: boolean; body: { error?: string; message?: string } }> {
  const res = await fetch(url, { headers: { 'content-type': 'application/json' }, ...init });
  const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  return { ok: res.ok, body };
}

export function CreateEntityTypeForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  async function submit(formData: FormData) {
    setError(null);
    const r = await call('/api/entity-types', {
      method: 'POST',
      body: JSON.stringify({ name: formData.get('name'), slug: formData.get('slug') }),
    });
    if (!r.ok) setError(r.body.message ?? r.body.error ?? '失敗');
    else router.refresh();
  }

  return (
    <form action={submit} className="panel panel--tight form-row">
      <input name="name" placeholder="名稱（如 客戶）" required className="input" />
      <input name="slug" placeholder="slug（如 customer）" required className="input" />
      <button type="submit" className="btn btn--primary">建立實體類型</button>
      {error ? <span className="form-error" role="alert">{error}</span> : null}
    </form>
  );
}

export function EntityTypeActions({ id }: { id: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    if (!window.confirm('刪除此實體類型？（仍有欄位定義時會被拒絕）')) return;
    setError(null);
    const r = await call(`/api/entity-types/${id}`, { method: 'DELETE' });
    if (!r.ok) setError(r.body.message ?? r.body.error ?? '失敗');
    else router.refresh();
  }

  return (
    <span className="inline-actions">
      <button type="button" onClick={remove} className="btn btn--danger btn--sm">
        刪除
      </button>
      {error ? <span className="form-error"> {error}</span> : null}
    </span>
  );
}

export function CreateFieldForm({ entityTypeId }: { entityTypeId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  async function submit(formData: FormData) {
    setError(null);
    const rawConfig = String(formData.get('config') ?? '').trim();
    let config: unknown;
    if (rawConfig !== '') {
      try {
        config = JSON.parse(rawConfig);
      } catch {
        setError('config 必須是合法 JSON');
        return;
      }
    }
    const r = await call(`/api/entity-types/${entityTypeId}/fields`, {
      method: 'POST',
      body: JSON.stringify({
        name: formData.get('name'),
        slug: formData.get('slug'),
        dataType: formData.get('dataType'),
        config,
        isRequired: formData.get('isRequired') === 'on',
        sortOrder: Number(formData.get('sortOrder') ?? 0),
      }),
    });
    if (!r.ok) setError(r.body.message ?? r.body.error ?? '失敗');
    else router.refresh();
  }

  return (
    <form action={submit} className="panel panel--inset form-stack field-form">
      <div className="form-row">
        <input name="name" placeholder="欄位名" required className="input" />
        <input name="slug" placeholder="slug" required className="input" />
        <select name="dataType" defaultValue="text" className="select">
          <option value="text">text</option>
          <option value="number">number</option>
          <option value="boolean">boolean</option>
          <option value="date">date</option>
          <option value="select">select</option>
          <option value="reference">reference</option>
          <option value="json">json</option>
        </select>
        <input name="sortOrder" type="number" placeholder="排序" defaultValue={0} className="input input--num" />
        <label className="checkbox-field">
          <input name="isRequired" type="checkbox" className="checkbox" /> 必填
        </label>
      </div>
      <textarea name="config" placeholder='config JSON（如 {"options":["a","b"]}）' rows={2} className="textarea" />
      <div className="form-actions">
        <button type="submit" className="btn btn--primary btn--sm">掛載欄位</button>
        {error ? <span className="form-error"> {error}</span> : null}
      </div>
    </form>
  );
}

export function FieldActions({ id }: { id: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    if (!window.confirm('刪除此欄位？（仍有資料或關聯時會被拒絕）')) return;
    setError(null);
    const r = await call(`/api/fields/${id}`, { method: 'DELETE' });
    if (!r.ok) setError(r.body.message ?? r.body.error ?? '失敗');
    else router.refresh();
  }

  return (
    <span className="inline-actions">
      <button type="button" onClick={remove} className="btn btn--danger btn--sm">
        刪除
      </button>
      {error ? <span className="form-error"> {error}</span> : null}
    </span>
  );
}

export function CreateRelationForm({
  sourceFieldId,
  entityTypes,
}: {
  sourceFieldId: string;
  entityTypes: Array<{ id: string; name: string }>;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  async function submit(formData: FormData) {
    setError(null);
    const r = await call(`/api/fields/${sourceFieldId}/relations`, {
      method: 'POST',
      body: JSON.stringify({
        targetEntityTypeId: formData.get('targetEntityTypeId'),
        relationType: formData.get('relationType'),
        onDelete: formData.get('onDelete'),
      }),
    });
    if (!r.ok) setError(r.body.message ?? r.body.error ?? '失敗');
    else router.refresh();
  }

  return (
    <form action={submit} className="form-row relation-form">
      <select name="targetEntityTypeId" required className="select">
        {entityTypes.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
      <select name="relationType" defaultValue="one_to_one" className="select">
        <option value="one_to_one">one_to_one</option>
        <option value="one_to_many">one_to_many</option>
        <option value="many_to_many">many_to_many</option>
      </select>
      <select name="onDelete" defaultValue="restrict" className="select">
        <option value="restrict">restrict</option>
        <option value="set_null">set_null</option>
        <option value="cascade">cascade</option>
      </select>
      <button type="submit" className="btn btn--ghost btn--sm">建立關聯</button>
      {error ? <span className="form-error"> {error}</span> : null}
    </form>
  );
}

export function RelationActions({ id }: { id: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    if (!window.confirm('刪除此關聯？（仍有引用索引時會被拒絕）')) return;
    setError(null);
    const r = await call(`/api/relations/${id}`, { method: 'DELETE' });
    if (!r.ok) setError(r.body.message ?? r.body.error ?? '失敗');
    else router.refresh();
  }

  return (
    <span className="inline-actions">
      <button type="button" onClick={remove} className="btn btn--danger btn--sm">
        刪除
      </button>
      {error ? <span className="form-error"> {error}</span> : null}
    </span>
  );
}
