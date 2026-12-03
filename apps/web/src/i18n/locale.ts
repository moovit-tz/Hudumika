/* Locale choice without i18next or React: the Next server imports this. */

export const SUPPORTED_LOCALES = ['en', 'sw', 'fr', 'ar', 'pt', 'zh'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

const isSupported = (code: string | null | undefined): code is SupportedLocale =>
  !!code && (SUPPORTED_LOCALES as readonly string[]).includes(code);

/** The cookie that carries the language in effect, so the Next server
 *  renders a page in the language the browser is about to use. */
export const LANGUAGE_COOKIE = 'hudumika_lang';

/**
 * Which language a page starts in. Shared by the browser (below) and the Next
 * server, so both pick the same one:
 * the person's own choice (`hudumika_locale`, browser only), then the
 * language the last page ran in (the cookie: also the workspace default once
 * /identity/me has applied it), then the browser's language, then English.
 */
export function resolveLocale(input: { stored?: string | null; cookie?: string | null; acceptLanguage?: string | null }): SupportedLocale {
  if (isSupported(input.stored)) return input.stored;
  if (isSupported(input.cookie)) return input.cookie;
  const browser = input.acceptLanguage?.split(',')[0]?.trim().slice(0, 2).toLowerCase();
  return isSupported(browser) ? browser : 'en';
}

