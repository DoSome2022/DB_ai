import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { Orbitron, Share_Tech_Mono } from 'next/font/google';
import './globals.css';

// 星海 1（Protoss 藍金）設計系統：字體變數注入 CSS custom properties（globals.css 讀取）
const orbitron = Orbitron({
  subsets: ['latin'],
  variable: '--font-orbitron',
  display: 'swap',
});

const shareTechMono = Share_Tech_Mono({
  weight: '400',
  subsets: ['latin'],
  variable: '--font-share-tech-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'DB',
  description: '元資料驅動資料平台',
  icons: { icon: [{ url: '/favicon.svg', type: 'image/svg+xml' }] },
};

export const viewport: Viewport = {
  themeColor: '#050a14',
  colorScheme: 'dark',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-Hant">
      <body className={`${orbitron.variable} ${shareTechMono.variable}`}>{children}</body>
    </html>
  );
}
