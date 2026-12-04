'use client';

/**
 * app/(app)/dashboard/page.tsx
 *
 * The landing page after login. Shows a summary of the user's farms
 * and quick-access cards. Uses SWR for data fetching.
 *
 * WHY SWR?
 * SWR (stale-while-revalidate) is a React data-fetching library by Vercel.
 * It caches responses and revalidates in the background, giving the user
 * instant perceived performance. Key benefits:
 *   - Automatic caching by URL key
 *   - Background revalidation on window focus
 *   - Loading and error states out of the box
 *   - Deduplicates simultaneous requests for the same key
 *
 * Pattern: `useSWR(key, fetcher)` — if the key is null/undefined,
 * the fetch is skipped. We use this to conditionally fetch farm-scoped data.
 */

import useSWR from 'swr';
import Link from 'next/link';
import { Plus, MapPin, Wheat, ArrowRight } from 'lucide-react';
import { farmsApi } from '@/lib/api/farms';
import { useAuth } from '@/lib/auth/useAuth';
import { PageHeader } from '@/components/layout/PageHeader';
import { StatCard } from '@/components/ui/StatCard';
import { PageLoader, ErrorMessage } from '@/components/ui/Feedback';
import { formatNumber } from '@/lib/utils';
import { useT } from '@/components/PreferencesProvider';
import type { Farm } from '@/types/farm';

export default function DashboardPage() {
  const { user } = useAuth();
  const { data: farms, isLoading, error } = useSWR<Farm[]>('farms', farmsApi.list);
  const t = useT();

  if (isLoading) return <PageLoader />;
  if (error) return <ErrorMessage message={t('farms.loadError')} className="mt-8" />;

  const farmCount = farms?.length ?? 0;
  const totalHectares = farms?.reduce((sum, f) => sum + f.landHectares, 0) ?? 0;

  return (
    <div>
      <PageHeader
        title={t('dashboard.greeting', { name: user?.firstName ?? t('dashboard.farmerFallback') })}
        description={farmCount === 0 ? t('dashboard.welcomeEmpty') : t('dashboard.welcome')}
        action={
          farmCount > 0 && (
            <Link
              href="/farms?new=1"
              className="inline-flex items-center gap-2 bg-amber-500 hover:bg-amber-600 text-ink font-semibold px-5 py-3 rounded-lg text-base transition-colors"
            >
              <Plus className="w-5 h-5" />
              {t('common.addFarm')}
            </Link>
          )
        }
      />

      {/* Stats */}
      {farmCount > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-8">
          <StatCard label={t('dashboard.statFarms')} value={farmCount} icon={MapPin} />
          <StatCard label={t('dashboard.statLand')} value={`${formatNumber(totalHectares)} ha`} icon={Wheat} />
        </div>
      )}

      {/* Farm cards */}
      {farmCount === 0 ? (
        <div className="border border-dashed border-stone-700 rounded-xl p-8 sm:p-12 text-center">
          <Wheat className="w-12 h-12 text-amber-500/70 mx-auto mb-4" />
          <h3 className="text-white text-xl font-semibold mb-2">{t('dashboard.emptyTitle')}</h3>
          <p className="text-stone-300 text-base mb-6 max-w-md mx-auto">
            {t('dashboard.emptyText')}
          </p>
          <Link
            href="/farms?new=1"
            className="inline-flex items-center gap-2 bg-amber-500 hover:bg-amber-600 text-ink font-semibold px-6 py-3 rounded-lg text-base transition-colors"
          >
            <Plus className="w-5 h-5" />
            {t('dashboard.addFirst')}
          </Link>
        </div>
      ) : (
        <div>
          <h2 className="text-lg font-semibold text-white mb-4">{t('dashboard.yourFarms')}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {farms?.map((farm) => (
              <Link
                key={farm.id}
                href={`/farms/${farm.id}`}
                className="bg-stone-900 border border-stone-800 hover:border-stone-700 rounded-xl p-5 transition-colors group"
              >
                <div className="w-10 h-10 bg-amber-500/10 border border-amber-500/20 rounded-lg flex items-center justify-center mb-3">
                  <MapPin className="w-5 h-5 text-amber-400" />
                </div>
                <h3 className="text-white text-lg font-semibold group-hover:text-amber-400 transition-colors">{farm.name}</h3>
                {farm.location && <p className="text-stone-400 text-sm mt-0.5">{farm.location}</p>}
                <p className="text-stone-300 text-sm mt-3">{formatNumber(farm.landHectares)} {t('common.hectares')}</p>
                <p className="inline-flex items-center gap-1.5 text-amber-400 text-sm font-medium mt-3">
                  {t('common.openFarm')} <ArrowRight className="w-4 h-4" />
                </p>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
