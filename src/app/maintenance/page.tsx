import type { Metadata } from 'next';

// AI 停機頁（T-043，docs/AI.md）：靜態、唔依賴 AI/DB；NPM 可直接路由。

export const metadata: Metadata = {
  title: '系統維護中',
  robots: { index: false, follow: false },
};

export default function MaintenancePage() {
  return (
    <main className="landing">
      <div className="landing__inner">
        <p className="eyebrow">SYSTEM MAINTENANCE</p>
        <h1 className="landing__title glow-gold">維護中</h1>
        <p className="landing__tagline">AI 服務暫時停機，請稍後再試</p>
        <p className="text-muted" style={{ marginTop: '1.4rem', fontSize: 13, letterSpacing: '0.08em' }}>
          平台其他功能（資料瀏覽/文件）不受影響；AI 功能恢復後會自動重新開放。
        </p>
        <a className="btn btn--primary btn--lg landing__cta" href="/">返回首頁</a>
      </div>
    </main>
  );
}
