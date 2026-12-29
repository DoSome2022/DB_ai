import Link from 'next/link';
import { auth } from '../auth';
import { prisma } from '../lib/db';
import { AiChat } from './components/ai-chat';
import { SiteHeader } from './components/site-header';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const session = await auth();
  if (!session?.user) {
    return (
      <main className="landing">
        <div className="landing__inner">
          <p className="eyebrow">META-DATA PLATFORM</p>
          <h1 className="landing__title glow-gold">DB</h1>
          <p className="landing__tagline">元資料驅動資料平台</p>
          <Link href="/login" className="btn btn--primary btn--lg landing__cta">登入</Link>
        </div>
      </main>
    );
  }

  const types = await prisma.entityType.findMany({
    orderBy: { createdAt: 'asc' },
    include: { _count: { select: { fieldDefinitions: true } } },
  });

  return (
    <>
      <SiteHeader user={session.user} active="home" />
      <main className="page-shell">
        <header className="page-head">
          <p className="eyebrow">META-DATA PLATFORM</p>
          <h1 className="page-title glow-text">DB</h1>
          <p className="page-lead">元資料驅動資料平台</p>
        </header>
        <section className="section">
          <h2 className="section-label">實體類型</h2>
          <ul className="card-grid">
            {types.map((t) => (
              <li key={t.id}>
                <Link href={`/types/${t.slug}`} className="panel panel--interactive type-card">
                  <span className="type-card__name">{t.name}</span>
                  <span className="type-card__slug mono">{t.slug}</span>
                  <span className="type-card__meta">
                    <span className="badge badge--blue">{t._count.fieldDefinitions} 欄位</span>
                    <span className="type-card__chevron" aria-hidden="true">→</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {types.length === 0 ? <p className="empty-state">尚無實體類型，admin 可至「管理」頁建立。</p> : null}
        </section>
        <section className="section">
          <AiChat />
        </section>
      </main>
    </>
  );
}
