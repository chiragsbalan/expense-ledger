import './globals.css';
import type { Metadata, Viewport } from 'next';
export const metadata: Metadata = { title: 'Ledger', description: 'Self-hosted personal finance tracker', icons: { icon: '/icon.svg' }, manifest: '/manifest.webmanifest', appleWebApp: { capable: true, title: 'Ledger' } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#1f6f5c' };
const themeBoot = `(function(){try{var t=localStorage.getItem('ledger-theme'),r=document.documentElement;if(t==='light'||t==='dark')r.setAttribute('data-theme',t);else r.removeAttribute('data-theme');}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeBoot }} /></head>
      <body>{children}</body>
    </html>
  );
}
