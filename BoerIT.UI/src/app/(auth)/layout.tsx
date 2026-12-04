'use client';

/**
 * app/(auth)/layout.tsx
 *
 * WHY ROUTE GROUPS ( )?
 * Wrapping a folder name in parentheses creates a "route group". The folder
 * name is invisible in the URL — /app/(auth)/login/page.tsx maps to /login,
 * not /auth/login. This lets you apply different layouts to different sections
 * of the app without affecting the URL structure.
 *
 * (auth) pages — sign in, sign up, forgot / reset password — get this
 * centered, no-sidebar layout, with the language and light/dark switches
 * at the top so they can be changed before signing in.
 */

import { useT } from '@/components/PreferencesProvider';
import { PreferenceSwitches } from '@/components/ui/PreferenceSwitches';

function LogoMark({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} stroke="currentColor" strokeWidth={2}>
      <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
    </svg>
  );
}

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  const t = useT();
  return (
    <div className="min-h-screen bg-stone-950 flex">
      {/* Left panel — branding */}
      <div className="hidden lg:flex lg:w-1/2 bg-stone-900 border-r border-stone-800 flex-col justify-between p-12">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 bg-amber-500 rounded-lg flex items-center justify-center">
            <LogoMark className="w-5 h-5 text-ink" />
          </div>
          <span className="text-white font-semibold text-lg tracking-wide">BoerIT</span>
        </div>

        <div>
          <blockquote className="text-stone-300 text-2xl font-light leading-relaxed mb-6">
            &ldquo;{t('authLayout.quote1')}<br />
            {t('authLayout.quote2')}&rdquo;
          </blockquote>
          <p className="text-stone-400 text-sm">{t('authLayout.blurb')}</p>
        </div>

        <ol className="space-y-3 text-stone-300 text-base">
          <li><span className="text-amber-400 font-semibold">1.</span> {t('authLayout.step1')}</li>
          <li><span className="text-amber-400 font-semibold">2.</span> {t('authLayout.step2')}</li>
          <li><span className="text-amber-400 font-semibold">3.</span> {t('authLayout.step3')}</li>
        </ol>
      </div>

      {/* Right panel — auth form */}
      <div className="flex-1 flex flex-col items-center p-6">
        <PreferenceSwitches className="w-full max-w-md mb-8 lg:mb-0" />
        <div className="flex-1 w-full max-w-md flex flex-col justify-center">
          {/* Brand for phones, where the left panel is hidden */}
          <div className="lg:hidden flex items-center gap-3 mb-8">
            <div className="w-10 h-10 bg-amber-500 rounded-lg flex items-center justify-center">
              <LogoMark className="w-5 h-5 text-ink" />
            </div>
            <div>
              <p className="text-white font-semibold text-lg">BoerIT</p>
              <p className="text-stone-400 text-sm">{t('authLayout.mobileTagline')}</p>
            </div>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
