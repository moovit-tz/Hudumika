import { AsyncLocalStorage } from 'node:async_hooks';
import http from 'node:http';

/**
 * Server-rendered dates and numbers in the visitor's own locale and timezone.
 *
 * The app formats with the runtime's defaults in ~830 places
 * (`toLocaleDateString()`, `Intl.DateTimeFormat(undefined, …)`). In the
 * browser those are the visitor's; on this server they are the server's
 * (here en-TZ, Africa/Dar_es_Salaam), so a server-rendered "Dec 2" became
 * "2 Dec" and "06:45 PM" became "18:44", and React threw the HTML away.
 *
 * Every request runs inside its own async context holding the visitor's
 * locale and timezone: from the `hudumika_intl` cookie the browser writes
 * (apps/web/src/i18n/index.ts), else the first Accept-Language entry and the
 * server's timezone. Formatting calls that leave the locale or timezone to
 * the default get the visitor's; explicit ones are untouched. Per request
 * (AsyncLocalStorage), so one visitor's settings never reach another's page.
 */
interface VisitorIntl { locale?: string; timeZone?: string }

const store = new AsyncLocalStorage<VisitorIntl>();
const COOKIE = /(?:^|;\s*)hudumika_intl=([^;]*)/;

const validLocale = (l?: string) => { try { return l ? Intl.getCanonicalLocales(l)[0] : undefined; } catch { return undefined; } };
const validTimeZone = (tz?: string) => { try { return tz && new OriginalDTF('en', { timeZone: tz }) ? tz : undefined; } catch { return undefined; } };

function fromRequest(req: http.IncomingMessage): VisitorIntl {
  let locale: string | undefined;
  let timeZone: string | undefined;
  const m = (req.headers.cookie ?? '').match(COOKIE);
  if (m) {
    const [l, tz] = decodeURIComponent(m[1]).split('|');
    locale = validLocale(l);
    timeZone = validTimeZone(tz);
  }
  locale ??= validLocale(req.headers['accept-language']?.split(',')[0]?.split(';')[0]?.trim());
  return { locale, timeZone };
}

const OriginalDTF = Intl.DateTimeFormat;
const OriginalNF = Intl.NumberFormat;

// No locale, or an empty list (`toLocaleTimeString([], …)`), both mean "the default".
const locale = (l: unknown) => (l === undefined || (Array.isArray(l) && l.length === 0) ? store.getStore()?.locale ?? l : l) as Intl.LocalesArgument;
function dateOptions<T extends { timeZone?: string } | undefined>(o: T): T {
  const tz = store.getStore()?.timeZone;
  return tz && (o === undefined || o.timeZone === undefined) ? ({ ...(o ?? {}), timeZone: tz } as T) : o;
}

const g = globalThis as { __hudumikaVisitorIntl?: boolean };
if (!g.__hudumikaVisitorIntl) {
  g.__hudumikaVisitorIntl = true;

  // Each request handler runs in its visitor's context, including everything
  // it starts: the render and the streamed Suspense sections after it.
  const emit = http.Server.prototype.emit as (this: http.Server, event: string | symbol, ...args: unknown[]) => boolean;
  http.Server.prototype.emit = function (this: http.Server, event: string | symbol, ...args: unknown[]) {
    if (event === 'request') return store.run(fromRequest(args[0] as http.IncomingMessage), () => emit.call(this, event, ...args));
    return emit.call(this, event, ...args);
  } as typeof http.Server.prototype.emit;

  for (const name of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'] as const) {
    const original = Date.prototype[name];
    Date.prototype[name] = function (this: Date, l?: Intl.LocalesArgument, o?: Intl.DateTimeFormatOptions) {
      return original.call(this, locale(l), dateOptions(o));
    };
  }
  const numberToLocale = Number.prototype.toLocaleString;
  Number.prototype.toLocaleString = function (this: number, l?: Intl.LocalesArgument, o?: Intl.NumberFormatOptions) {
    return numberToLocale.call(this, locale(l), o);
  };
  Intl.DateTimeFormat = new Proxy(OriginalDTF, {
    construct: (target, [l, o]) => new target(locale(l), dateOptions(o)),
    apply: (target, _this, [l, o]) => target(locale(l), dateOptions(o)),
  });
  Intl.NumberFormat = new Proxy(OriginalNF, {
    construct: (target, [l, o]) => new target(locale(l), o),
    apply: (target, _this, [l, o]) => target(locale(l), o),
  });
}

export {};
