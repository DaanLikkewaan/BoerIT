/**
 * app/layout.tsx — Root Layout
 *
 * Applies to every page: global CSS, fonts, and the user's language and
 * light/dark choice. Both choices are read from cookies here so the first
 * paint is already in the right language and colours.
 */

import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { Geist, Geist_Mono } from 'next/font/google';
import { PreferencesProvider } from '@/components/PreferencesProvider';
import { LANG_COOKIE, THEME_COOKIE, parseLang, parseTheme, translate } from '@/lib/i18n';
import './globals.css';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export async function generateMetadata(): Promise<Metadata> {
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  return {
    title: `BoerIT — ${translate(lang, 'app.tagline')}`,
    description: 'Financial and herd forecasting for South African and Namibian farms',
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const store = await cookies();
  const lang = parseLang(store.get(LANG_COOKIE)?.value);
  const theme = parseTheme(store.get(THEME_COOKIE)?.value);

  return (
    <html lang={lang} className={theme === 'dark' ? 'dark' : undefined}>
      <body className={`${geistSans.variable} ${geistMono.variable} font-sans antialiased bg-stone-950 text-white`}>
        <PreferencesProvider initialLang={lang} initialTheme={theme}>
          {children}
        </PreferencesProvider>
      </body>
    </html>
  );
}
