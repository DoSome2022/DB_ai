import Link from 'next/link';
import { LogoutButton } from './logout-button';

// 站台 Header（server component：唔 call auth()，user 由頁面傳入）
interface SiteHeaderProps {
  user: { email?: string | null; role: string };
  active?: 'home' | 'admin' | 'docs';
}

export function SiteHeader({ user, active }: SiteHeaderProps) {
  return (
    <header className="site-header">
      <div className="site-header__inner">
        <Link href="/" className="brand" aria-label="DB 首頁">
          <span className="brand__mark" aria-hidden="true">DB</span>
          <span className="brand__text">
            <span className="brand__name">META-DATA PLATFORM</span>
            <span className="brand__sub">元資料驅動資料平台</span>
          </span>
        </Link>
        <nav className="site-nav" aria-label="主導航">
          <Link
            href="/"
            className={active === 'home' ? 'nav-link is-active' : 'nav-link'}
            aria-current={active === 'home' ? 'page' : undefined}
          >
            首頁
          </Link>
          <Link
            href="/docs"
            className={active === 'docs' ? 'nav-link is-active' : 'nav-link'}
            aria-current={active === 'docs' ? 'page' : undefined}
          >
            文件
          </Link>
          {user.role === 'admin' ? (
            <Link
              href="/admin"
              className={active === 'admin' ? 'nav-link is-active' : 'nav-link'}
              aria-current={active === 'admin' ? 'page' : undefined}
            >
              管理
            </Link>
          ) : null}
        </nav>
        <div className="site-user">
          <span className="site-user__email" title={user.email ?? ''}>{user.email}</span>
          <span className="badge badge--role">{user.role}</span>
          <LogoutButton />
        </div>
      </div>
    </header>
  );
}
