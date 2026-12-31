import Link from 'next/link';
import { auth } from '../../auth';
import { prisma } from '../../lib/db';
import type { Document } from '../../generated/prisma/client';
import { SiteHeader } from '../components/site-header';

export const dynamic = 'force-dynamic';

// 文件系統列表（T-024）：登入後可見全部文件
export default async function DocsPage() {
  const session = await auth();
  if (!session?.user) return null;

  const docs: Document[] = await prisma.document.findMany({ orderBy: { updatedAt: 'desc' } });
  // 關聯數（文件數量少，findMany 後 JS 數；groupBy 泛型喺 Prisma 7 太煩）
  const links = await prisma.documentEntity.findMany({ select: { documentId: true } });
  const countMap = new Map<string, number>();
  for (const l of links) countMap.set(l.documentId, (countMap.get(l.documentId) ?? 0) + 1);

  return (
    <>
      <SiteHeader user={session.user} active="docs" />
      <main className="page-shell">
        <header className="page-head">
          <p className="eyebrow">DOCUMENTS</p>
          <h1 className="page-title glow-text">文件</h1>
          <p className="page-lead">為主題立題目同範圍、歸納相關數據；AI 對話時會讀取相關文件整合。</p>
        </header>
        <section className="section">
          <h2 className="section-label">文件列表（{docs.length}）</h2>
          {docs.length === 0 ? (
            <p className="empty-state">暫時冇文件。可以用 AI 助手指令 /doc new 題目 建立。</p>
          ) : (
            <ul className="card-grid">
              {docs.map((d) => (
                <li key={d.id}>
                  <Link href={`/docs/${d.id}`} className="panel panel--interactive type-card">
                    <span className="type-card__name">《{d.title}》</span>
                    <span className="type-card__slug">
                      {d.scope ? d.scope.slice(0, 60) + (d.scope.length > 60 ? '…' : '') : '（未設定範圍）'}
                    </span>
                    <span className="type-card__meta">
                      <span className="badge badge--blue">{countMap.get(d.id) ?? 0} 筆關聯數據</span>
                      <span className="type-card__chevron" aria-hidden="true">→</span>
                    </span>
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
