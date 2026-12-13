'use client';

/**
 * app/(app)/farms/[farmId]/layout.tsx — Farm-scoped layout
 *
 * This layout wraps all pages under /farms/[farmId] — the farm overview,
 * parameters, and forecast pages. It:
 *   1. Fetches the farm record using the [farmId] URL param
 *   2. Puts it into the Zustand farmStore so child pages don't need to re-fetch
 *   3. Renders farm-level sub-navigation tabs
 *
 * WHY LAYOUT-LEVEL DATA FETCHING?
 * If each child page fetched the farm independently, you'd get waterfall
 * requests and loading flickers on every tab switch. Fetching once here and
 * sharing via the store gives instant sub-navigation.
 */

import { useEffect } from 'react';
import { useParams, usePathname } from 'next/navigation';
import Link from 'next/link';
import useSWR from 'swr';
import { ChevronRight, Settings, TrendingUp, LayoutGrid, CloudRain } from 'lucide-react';
import { farmsApi } from '@/lib/api/farms';
import { useFarmStore } from '@/store/farmStore';
import { PageLoader, ErrorMessage } from '@/components/ui/Feedback';
import { cn } from '@/lib/utils';
import { useT } from '@/components/PreferencesProvider';
import type { Farm } from '@/types/farm';

export default function FarmLayout({ children }: { children: React.ReactNode }) {
  const { farmId } = useParams<{ farmId: string }>();
  const pathname = usePathname();
  const setActiveFarm = useFarmStore((s) => s.setActiveFarm);
  const t = useT();

  const { data: farm, isLoading, error } = useSWR<Farm>(
    farmId ? `farm-${farmId}` : null,
    () => farmsApi.get(farmId)
  );

  useEffect(() => {
    if (farm) setActiveFarm(farm);
    return () => setActiveFarm(null);
  }, [farm, setActiveFarm]);

  if (isLoading) return <PageLoader />;
  if (error || !farm) return <ErrorMessage message={t('farms.notFound')} />;

  const tabs = [
    { href: `/farms/${farmId}`,            label: t('farm.tab.overview'), icon: LayoutGrid },
    { href: `/farms/${farmId}/parameters`, label: t('farm.tab.setup'), icon: Settings },
    { href: `/farms/${farmId}/forecast`,   label: t('farm.tab.forecast'), icon: TrendingUp },
    { href: `/farms/${farmId}/what-if`,    label: t('farm.tab.whatIf'), icon: CloudRain },
  ];

  return (
    <div>
      {/* Breadcrumb */}
      <nav className="flex items-center gap-1.5 text-sm text-stone-400 mb-4 print:hidden">
        <Link href="/farms" className="hover:text-white underline-offset-2 hover:underline transition-colors">{t('nav.farms')}</Link>
        <ChevronRight className="w-3 h-3" />
        <span className="text-stone-300">{farm.name}</span>
      </nav>

      {/* Farm name + sub-tabs */}
      <div className="mb-8 print:hidden">
        <h1 className="text-2xl font-semibold text-white mb-4">{farm.name}</h1>
        <div className="flex gap-1 border-b border-stone-800 -mb-px overflow-x-auto">
          {tabs.map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                className={cn(
                  'inline-flex items-center gap-2 px-4 py-3 text-base font-medium border-b-2 -mb-px transition-colors whitespace-nowrap',
                  active
                    ? 'border-amber-500 text-amber-400'
                    : 'border-transparent text-stone-300 hover:text-white hover:border-stone-600'
                )}
              >
                <Icon className="w-4 h-4" />
                {label}
              </Link>
            );
          })}
        </div>
      </div>

      {children}
    </div>
  );
}
