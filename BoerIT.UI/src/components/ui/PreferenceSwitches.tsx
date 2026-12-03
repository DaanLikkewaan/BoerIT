'use client';

/**
 * Language (English / Afrikaans) and light / dark switches. Each is a pair of
 * big buttons showing both choices, so it is obvious what tapping does —
 * the language names are always written in their own language.
 */

import { Sun, Moon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { usePreferences, useT } from '@/components/PreferencesProvider';
import type { Lang, Theme } from '@/lib/i18n';

function Segmented<T extends string>({
  label, value, options, onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; icon?: React.ReactNode }[];
  onChange: (value: T) => void;
}) {
  return (
    <div>
      <p className="text-xs font-medium text-stone-400 mb-1.5">{label}</p>
      <div role="radiogroup" aria-label={label} className="grid grid-cols-2 rounded-lg border border-stone-700 overflow-hidden">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            onClick={() => onChange(o.value)}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 px-2 py-2 text-sm font-medium transition-colors',
              value === o.value ? 'bg-amber-500 text-ink' : 'text-stone-300 hover:bg-stone-800 hover:text-white',
            )}
          >
            {o.icon}
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function LanguageSwitch() {
  const { lang, setLang } = usePreferences();
  const t = useT();
  return (
    <Segmented<Lang>
      label={t('prefs.language')}
      value={lang}
      onChange={setLang}
      options={[
        { value: 'en', label: 'English' },
        { value: 'af', label: 'Afrikaans' },
      ]}
    />
  );
}

export function ThemeSwitch() {
  const { theme, setTheme } = usePreferences();
  const t = useT();
  return (
    <Segmented<Theme>
      label={t('prefs.theme')}
      value={theme}
      onChange={setTheme}
      options={[
        { value: 'light', label: t('prefs.light'), icon: <Sun className="w-4 h-4" /> },
        { value: 'dark', label: t('prefs.dark'), icon: <Moon className="w-4 h-4" /> },
      ]}
    />
  );
}

/** Both switches side by side (sign-in pages) */
export function PreferenceSwitches({ className }: { className?: string }) {
  return (
    <div className={cn('grid grid-cols-2 gap-3', className)}>
      <LanguageSwitch />
      <ThemeSwitch />
    </div>
  );
}
