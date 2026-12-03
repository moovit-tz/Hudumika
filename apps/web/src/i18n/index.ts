import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../locales/en/common.js';
import sw from '../locales/sw/common.js';
import fr from '../locales/fr/common.js';
import ar from '../locales/ar/common.js';
import pt from '../locales/pt/common.js';
import zh from '../locales/zh/common.js';

import { SUPPORTED_LOCALES, LANGUAGE_COOKIE, resolveLocale, type SupportedLocale } from './locale.js';

export { SUPPORTED_LOCALES, LANGUAGE_COOKIE, resolveLocale, type SupportedLocale };

const inBrowser = typeof window !== 'undefined';

function readCookie(name: string): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : null;
}

function writeLanguageCookie(lng: string): void {
  try { document.cookie = `${LANGUAGE_COOKIE}=${encodeURIComponent(lng.slice(0, 2))}; path=/; max-age=31536000; samesite=lax`; } catch { /* blocked */ }
}

// On the server this module is shared by every request: it stays in English,
// and a server render gets its own copy in the visitor's language
// (serverI18n below), never a changeLanguage on this one.
const initialLocale: SupportedLocale = inBrowser
  ? resolveLocale({
      stored: (() => { try { return localStorage.getItem('hudumika_locale'); } catch { return null; } })(),
      cookie: readCookie(LANGUAGE_COOKIE),
      acceptLanguage: navigator.language,
    })
  : 'en';

i18n.use(initReactI18next).init({
  resources: {
    en: { common: en },
    sw: { common: sw },
    fr: { common: fr },
    ar: { common: ar },
    pt: { common: pt },
    zh: { common: zh },
  },
  lng: initialLocale,
  fallbackLng: 'en',
  defaultNS: 'common',
  interpolation: { escapeValue: false },
});

if (inBrowser) {
  document.documentElement.lang = initialLocale;
  document.documentElement.dir = initialLocale === 'ar' ? 'rtl' : 'ltr';
  writeLanguageCookie(initialLocale);
  i18n.on('languageChanged', writeLanguageCookie);
  // The browser's own date/number locale and timezone, so pages the Next
  // server renders format dates exactly as this browser will
  // (apps/next/lib/visitor-intl.ts).
  try {
    const { locale, timeZone } = new Intl.DateTimeFormat().resolvedOptions();
    document.cookie = `hudumika_intl=${encodeURIComponent(`${locale}|${timeZone}`)}; path=/; max-age=31536000; samesite=lax`;
  } catch { /* blocked */ }
}

/** A separate i18n instance in `lng` for one server render (I18nextProvider). */
export function serverI18n(lng: SupportedLocale): typeof i18n {
  return i18n.cloneInstance({ lng });
}

export default i18n;
