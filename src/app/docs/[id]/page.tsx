import Link from 'next/link';
import { notFound } from 'next/navigation';
import { auth } from '../../../auth';
import { prisma } from '../../../lib/db';
import { getDocumentEntityContexts } from '../../../lib/documents/read';
import { listDocumentRecords } from '../../../lib/documents/parse';
import { SiteHeader } from '../../components/site-header';

export const dynamic = 'force-dynamic';

// 文件詳情（T-024）：題目 + 範圍 + 關聯數據（可點入實體）
export default async function DocDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return null;

  const { id } = await params;
  const doc = await prisma.document.findUnique({ where: { id } });
  if (!doc) notFound();

  const contexts = await getDocumentEntityContexts(doc.id, 50);
  const records = await listDocumentRecords(doc.id, 50);

  return (
    <>
      <SiteHeader user={session.user} />
      <main className="page-shell">
        <p className="crumb">
          <Link href="/docs">← 回文件列表</Link>
        </p>
        <header className="page-head">
          <p className="eyebrow">DOCUMENT</p>
          <h1 className="page-title glow-gold">《{doc.title}》</h1>
        </header>

        <section className="section">
          <h2 className="section-label">範圍</h2>
          <div className="panel">
            <p className="ai-chat__text" style={{ whiteSpace: 'pre-wrap' }}>
              {doc.scope || '（未設定範圍）'}
            </p>
          </div>
        </section>

        <section className="section">
          <h2 className="section-label">自由數據（{records.length} 組）</h2>
          {records.length === 0 ? (
            <p className="empty-state">未有自由數據。可以喺 AI 助手講「文件《{doc.title}》加入 欄位：值…」。</p>
          ) : (
            <ul className="panel entity-list">
              {records.flatMap((r) =>
                r.data.map((p, i) => (
                  <li key={`${r.id}-${i}`} className="entity-row">
                    <div className="entity-link">
                      <span className="entity-link__name">
                        <span className="badge badge--gold">{p.key}</span>
                        <span>　{p.value}</span>
                      </span>
                    </div>
                  </li>
                )),
              )}
            </ul>
          )}
        </section>

        <section className="section">
          <h2 className="section-label">關聯數據（{contexts.length}）</h2>
          {contexts.length === 0 ? (
            <p className="empty-state">未有歸納數據。可以用 AI 助手 /doc add 《{doc.title}》 | 關鍵字 歸納。</p>
          ) : (
            <ul className="panel entity-list">
              {contexts.map((c) => (
                <li key={c.id ?? c.typeLabel} className="entity-row">
                  <Link href={c.id ? `/entities/${c.id}` : '#'} className="entity-link">
                    <span className="entity-link__name">
                      {c.fields.find((f) => f.name === '名稱')?.value ?? c.fields[0]?.value ?? '?'}
                      <span className="ref-list__field">　[{c.typeLabel}]</span>
                    </span>
                    <span className="entity-link__chevron" aria-hidden="true">→</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </>
  );
}
