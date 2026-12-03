'use client';

import dynamic from 'next/dynamic';

// The app reads window/localStorage from module scope in hundreds of files,
// so it is loaded only in the browser — exactly as under Vite.
const App = dynamic(() => import('./web-entry'), { ssr: false });

export function ClientApp() {
  return <App />;
}
