import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

// Ported from apps/web/index.html. Each page's title, description and
// link-preview tags come from its generateMetadata (lib/route-metadata.ts);
// these are only the site-wide defaults. Metadata is not streamed
// (htmlLimitedBots in next.config.ts): streamed, Next inserted the <title>
// after the app had mounted and overwrote the browser's own page title.
export const metadata: Metadata = {
  description: 'Hudumika — multi-tenant logistics, customs clearance, finance and HR platform for Tanzania and East Africa: customs declarations, landed-cost calculators, freight tracking, payroll and compliance in one workspace.',
  openGraph: {
    type: 'website',
    siteName: 'Hudumika',
    description: 'Multi-tenant logistics, customs clearance, finance and HR platform for Tanzania and East Africa.',
  },
  icons: { icon: { url: '/favicon.png', type: 'image/png' } },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

// Same pre-paint theme script as index.html: no light flash for dark users,
// no colour transitions on first load.
const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem('theme');if(t==='dark'||(!t&&window.matchMedia('(prefers-color-scheme: dark)').matches)){document.documentElement.setAttribute('data-theme','dark');}}catch(e){}document.documentElement.classList.add('no-transition');window.addEventListener('DOMContentLoaded',function(){requestAnimationFrame(function(){requestAnimationFrame(function(){document.documentElement.classList.remove('no-transition');});});});})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&family=JetBrains+Mono:wght@400;500;600&family=Playfair+Display:ital,wght@0,400;0,500;1,400;1,500&family=Cormorant+Garamond:ital,wght@1,300;1,400&display=swap" rel="stylesheet" />
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <div id="root">{children}</div>
      </body>
    </html>
  );
}
