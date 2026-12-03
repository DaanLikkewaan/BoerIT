'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import useSWR from 'swr';
import { Settings, TrendingUp, Ruler, PawPrint, ArrowRight, Wallet } from 'lucide-react';
import { useFarmStore } from '@/store/farmStore';
import { forecastsApi } from '@/lib/api/forecasts';
import { parametersApi } from '@/lib/api/parameters';
import { StatCard } from '@/components/ui/StatCard';
import { PageLoader } from '@/components/ui/Feedback';
import { formatCurrency, formatDate, formatNumber } from '@/lib/utils';
import { usePreferences, useT } from '@/components/PreferencesProvider';
import type { Forecast, ForecastSummary } from '@/types/forecast';
import type { LivestockGroup } from '@/types/parameters';

export default function FarmOverviewPage() {
  const { farmId } = useParams<{ farmId: string }>();
  const farm = useFarmStore((s) => s.activeFarm);
  const currency = farm?.currency ?? 'ZAR';
  const t = useT();
  const { locale } = usePreferences();

  const { data: forecasts, isLoading: loadingForecasts } = useSWR<ForecastSummary[]>(
    `forecasts-${farmId}`, () => forecastsApi.list(farmId)
  );
  const { data: livestock, isLoading: loadingLivestock } = useSWR<LivestockGroup[]>(
    `livestock-${farmId}`, () => parametersApi.listLivestock(farmId)
  );
  const latestSummary = forecasts?.[0];
  const { data: latest } = useSWR<Forecast>(
    latestSummary ? `forecast-${latestSummary.id}` : null,
    () => forecastsApi.get(farmId, latestSummary!.id)
  );

  if (loadingForecasts || loadingLivestock) return <PageLoader />;

  const totalAnimals = livestock?.reduce((s, g) => s + g.currentCount, 0) ?? 0;
  const needsSetup = totalAnimals === 0;
  const totalNet = latest?.years.reduce((s, y) => s + y.netProfit, 0) ?? 0;

  return (
    <div className="space-y-6">
      {/* What to do next */}
      {needsSetup ? (
        <NextStep
          href={`/farms/${farmId}/parameters`}
          title={t('overview.setupTitle')}
          text={t('overview.setupText')}
          button={t('overview.setupButton')}
        />
      ) : !latestSummary ? (
        <NextStep
          href={`/farms/${farmId}/forecast?new=1`}
          title={t('overview.forecastTitle')}
          text={t('overview.forecastText')}
          button={t('overview.forecastButton')}
        />
      ) : latest ? (
        <div className="bg-stone-900 border border-stone-800 rounded-xl p-5 sm:p-6">
          <p className="text-stone-300 text-base">
            {t('overview.latestIntro', { date: formatDate(latest.generatedAt, locale), years: latest.forecastYears })}
          </p>
          <p className={`text-3xl font-semibold mt-2 ${totalNet >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
            {t(totalNet >= 0 ? 'overview.totalProfit' : 'overview.totalLoss', { amount: formatCurrency(Math.abs(totalNet), currency) })}
          </p>
          <Link
            href={`/farms/${farmId}/forecast`}
            className="inline-flex items-center gap-2 mt-4 text-amber-400 hover:text-amber-300 text-base font-medium"
          >
            {t('overview.seeDetail')} <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      ) : null}

      {/* Key facts */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label={t('overview.statSize')} value={`${formatNumber(farm?.landHectares ?? 0)} ha`} icon={Ruler} />
        <StatCard label={t('overview.statAnimals')} value={totalAnimals === 0 ? t('overview.noneYet') : formatNumber(totalAnimals)} icon={PawPrint} />
        <StatCard label={t('overview.statCurrency')} value={currency === 'NAD' ? t('overview.currencyNAD') : t('overview.currencyZAR')} icon={Wallet} />
      </div>

      {/* Where to go */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <QuickLink
          href={`/farms/${farmId}/parameters`}
          icon={Settings}
          title={t('farm.tab.setup')}
          text={t('overview.linkSetupText')}
        />
        <QuickLink
          href={`/farms/${farmId}/forecast`}
          icon={TrendingUp}
          title={t('farm.tab.forecast')}
          text={t('overview.linkForecastText')}
        />
      </div>
    </div>
  );
}

function NextStep({ href, title, text, button }: { href: string; title: string; text: string; button: string }) {
  return (
    <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-5 sm:p-6">
      <h2 className="text-white text-xl font-semibold">{title}</h2>
      <p className="text-stone-300 text-base mt-1">{text}</p>
      <Link
        href={href}
        className="inline-flex items-center gap-2 mt-4 bg-amber-500 hover:bg-amber-600 text-ink font-semibold px-5 py-3 rounded-lg text-base transition-colors"
      >
        {button} <ArrowRight className="w-4 h-4" />
      </Link>
    </div>
  );
}

function QuickLink({ href, icon: Icon, title, text }: { href: string; icon: typeof Settings; title: string; text: string }) {
  return (
    <Link
      href={href}
      className="bg-stone-900 border border-stone-800 hover:border-amber-500/40 rounded-xl p-5 flex items-center gap-4 transition-colors group"
    >
      <div className="w-11 h-11 bg-amber-500/10 rounded-lg flex items-center justify-center flex-shrink-0">
        <Icon className="w-5 h-5 text-amber-400" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-white text-base font-semibold group-hover:text-amber-400 transition-colors">{title}</p>
        <p className="text-stone-300 text-sm">{text}</p>
      </div>
      <ArrowRight className="w-5 h-5 text-stone-400 group-hover:text-amber-400 flex-shrink-0" />
    </Link>
  );
}
