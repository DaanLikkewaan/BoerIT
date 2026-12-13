'use client';

/**
 * Navigation shell.
 *
 * Desktop (lg and up): a fixed sidebar on the left.
 * Phones and tablets: a slim top bar with a large "Menu" button that slides the
 * same navigation in from the left — the sidebar alone would take two-thirds of
 * a phone screen.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Home, MapPin, LogOut, Wheat, Menu, X } from 'lucide-react';
import { cn, getInitials } from '@/lib/utils';
import { useAuth } from '@/lib/auth/useAuth';
import { useT } from '@/components/PreferencesProvider';
import { LanguageSwitch, ThemeSwitch } from '@/components/ui/PreferenceSwitches';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'nav.home',  icon: Home },
  { href: '/farms',     label: 'nav.farms', icon: MapPin },
] as const;

function Logo() {
  const t = useT();
  return (
    <div className="flex items-center gap-3">
      <div className="w-8 h-8 bg-amber-500 rounded flex items-center justify-center">
        <Wheat className="w-4 h-4 text-ink" />
      </div>
      <div>
        <p className="text-white font-semibold text-sm tracking-wide">BoerIT</p>
        <p className="text-stone-400 text-xs">{t('app.tagline')}</p>
      </div>
    </div>
  );
}

function NavContent({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const router = useRouter();
  const t = useT();

  function handleLogout() {
    logout();
    router.push('/login');
  }

  return (
    <>
      <nav className="flex-1 px-3 py-4 space-y-1">
        {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(href + '/');
          return (
            <Link
              key={href}
              href={href}
              onClick={onNavigate}
              className={cn(
                'flex items-center gap-3 px-3 py-3 rounded-lg text-base font-medium transition-colors',
                active
                  ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                  : 'text-stone-300 hover:text-white hover:bg-stone-800'
              )}
            >
              <Icon className="w-5 h-5 flex-shrink-0" />
              {t(label)}
            </Link>
          );
        })}
      </nav>

      <div className="px-3 py-4 border-t border-stone-800 space-y-3">
        <div className="px-3 space-y-3">
          <LanguageSwitch />
          <ThemeSwitch />
        </div>
      </div>

      <div className="px-3 py-4 border-t border-stone-800 space-y-1">
        <div className="flex items-center gap-3 px-3 py-2.5">
          <div className="w-9 h-9 rounded-full bg-amber-500 flex items-center justify-center text-ink text-xs font-bold flex-shrink-0">
            {user ? getInitials(user.firstName, user.lastName) : '?'}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-white text-sm font-medium truncate">
              {user?.firstName} {user?.lastName}
            </p>
            <p className="text-stone-400 text-xs truncate">{user?.email}</p>
          </div>
        </div>
        <button
          onClick={handleLogout}
          className="w-full flex items-center gap-3 px-3 py-3 rounded-lg text-base font-medium text-stone-300 hover:text-white hover:bg-stone-800 transition-colors"
        >
          <LogOut className="w-5 h-5" />
          {t('nav.signOut')}
        </button>
      </div>
    </>
  );
}

export function Sidebar() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const t = useT();

  // Close the phone menu whenever the page changes
  useEffect(() => setOpen(false), [pathname]);

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex print:!hidden w-64 flex-shrink-0 bg-stone-900 border-r border-stone-800 flex-col h-screen sticky top-0 overflow-y-auto">
        <div className="px-6 py-5 border-b border-stone-800">
          <Logo />
        </div>
        <NavContent />
      </aside>

      {/* Phone / tablet top bar */}
      <header className="lg:hidden print:hidden fixed top-0 inset-x-0 z-30 h-14 bg-stone-900 border-b border-stone-800 flex items-center justify-between px-4">
        <Logo />
        <button
          onClick={() => setOpen(true)}
          aria-expanded={open}
          className="inline-flex items-center gap-2 text-sm font-medium text-white bg-stone-800 hover:bg-stone-700 px-3 py-2 rounded-lg"
        >
          <Menu className="w-5 h-5" />
          {t('nav.menu')}
        </button>
      </header>

      {/* Phone / tablet slide-out menu */}
      {open && (
        <div className="lg:hidden fixed inset-0 z-40">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <aside className="absolute left-0 top-0 bottom-0 w-72 max-w-[85vw] bg-stone-900 border-r border-stone-800 flex flex-col overflow-y-auto">
            <div className="px-4 h-14 border-b border-stone-800 flex items-center justify-between">
              <Logo />
              <button
                onClick={() => setOpen(false)}
                className="inline-flex items-center gap-1.5 text-sm text-stone-300 hover:text-white px-2 py-2"
              >
                <X className="w-5 h-5" />
                {t('nav.close')}
              </button>
            </div>
            <NavContent onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}
    </>
  );
}
