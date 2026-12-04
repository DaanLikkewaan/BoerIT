/**
 * lib/i18n — language and theme preferences shared by server and client code.
 *
 * The user's choices live in two cookies so the server can render the page in
 * the right language and colours straight away (no flash of the wrong one).
 * The React side is in components/PreferencesProvider.tsx.
 */
import { en, type MessageKey } from './en';
import { af } from './af';

export type { MessageKey };
export type Lang = 'en' | 'af';
export type Theme = 'light' | 'dark';

export const LANG_COOKIE = 'boerit-lang';
export const THEME_COOKIE = 'boerit-theme';

export const parseLang = (value?: string): Lang => (value === 'af' ? 'af' : 'en');
export const parseTheme = (value?: string): Theme => (value === 'light' ? 'light' : 'dark');

/** Locale for dates and numbers */
export const LOCALES: Record<Lang, string> = { en: 'en-ZA', af: 'af-ZA' };

const DICTIONARIES: Record<Lang, Record<MessageKey, string>> = { en, af };

export type TranslateVars = Record<string, string | number>;

export function translate(lang: Lang, key: MessageKey, vars?: TranslateVars): string {
  let text: string = DICTIONARIES[lang][key] ?? en[key] ?? key;
  if (vars) {
    for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(value));
  }
  return text;
}

/** Form-check messages are stored as message keys; this turns one into text */
export function isMessageKey(value: string | undefined): value is MessageKey {
  return !!value && value in en;
}
