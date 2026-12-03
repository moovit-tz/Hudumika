import { NextResponse, type NextRequest } from 'next/server';
import { appForHost } from '../web/src/lib/appEntry';

/**
 * Product hosts (custodia.hudumika.com …) open on their product. The browser
 * app does the same (HubPage navigates to the single app), but answering on
 * the server saves a page load and a flash of the launcher.
 *
 * The host table is apps/web/src/lib/appEntry.ts, shared with the browser.
 */
export function proxy(request: NextRequest) {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? '';
  const app = appForHost(host);
  if (!app) return NextResponse.next();
  const proto = request.headers.get('x-forwarded-proto') ?? request.nextUrl.protocol.replace(':', '');
  return NextResponse.redirect(new URL(`/${app}${request.nextUrl.search}`, `${proto}://${host}`), 307);
}

export const config = { matcher: '/' };
