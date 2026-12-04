'use client';

/**
 * Holds the user's language and light/dark choice for the whole app.
 *
 *   const t = useT();          t('login.title')  →  "Sign in" / "Teken in"
 *   const { lang, setLang, theme, setTheme } = usePreferences();
 *
 * Changing either saves it in a cookie (for a year, on this device) so the
 * server renders the next page load the same way.
 */

import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { Toaster } from 'sonner';
import {
  LANG_COOKIE, LOCALES, THEME_COOKIE, isMessageKey, translate,
  type Lang, type MessageKey, type Theme, type TranslateVars,
} from '@/lib/i18n';

interface Preferences {
  lang: Lang;
  theme: Theme;
  locale: string;
  setLang: (lang: Lang) => void;
  setTheme: (theme: Theme) => void;
}

const PreferencesContext = createContext<Preferences | null>(null);

function saveCookie(name: string, value: string) {
  document.cookie = `${name}=${value}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
}

export function PreferencesProvider({
  initialLang, initialTheme, children,
}: { initialLang: Lang; initialTheme: Theme; children: React.ReactNode }) {
  const [lang, setLangState] = useState(initialLang);
  const [theme, setThemeState] = useState(initialTheme);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    saveCookie(LANG_COOKIE, next);
    document.documentElement.lang = next;
    document.title = `BoerIT — ${translate(next, 'app.tagline')}`;
  }, []);

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    saveCookie(THEME_COOKIE, next);
    document.documentElement.classList.toggle('dark', next === 'dark');
  }, []);

  const value = useMemo(
    () => ({ lang, theme, locale: LOCALES[lang], setLang, setTheme }),
    [lang, theme, setLang, setTheme],
  );

  return (
    <PreferencesContext.Provider value={value}>
      {children}
      <Toaster
        position="top-center"
        theme={theme}
        richColors
        closeButton
        duration={5000}
      />
    </PreferencesContext.Provider>
  );
}

export function usePreferences(): Preferences {
  const prefs = useContext(PreferencesContext);
  if (!prefs) throw new Error('usePreferences must be used inside <PreferencesProvider>');
  return prefs;
}

export type TFunction = (key: MessageKey, vars?: TranslateVars) => string;

/** Translate function for the current language */
export function useT(): TFunction {
  const { lang } = usePreferences();
  return useCallback((key: MessageKey, vars?: TranslateVars) => translate(lang, key, vars), [lang]);
}

/** Text for a form-check error, whose message is stored as a message key */
export function useErrorText() {
  const t = useT();
  return (message?: string) => (isMessageKey(message) ? t(message) : message ?? '');
}
