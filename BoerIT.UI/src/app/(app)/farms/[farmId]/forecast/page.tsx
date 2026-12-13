'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import useSWR from 'swr';
import { toast } from 'sonner';
import { TrendingUp, TrendingDown, Loader2, ChevronDown, ChevronUp, Trash2, RefreshCw } from 'lucide-react';
import { forecastsApi } from '@/lib/api/forecasts';
import { PageLoader, ErrorMessage } from '@/components/ui/Feedback';
import { cn, formatCurrency as formatAmount, formatDate, formatNumber } from '@/lib/utils';
import { useFarmStore } from '@/store/farmStore';
import { usePreferences, useT, type TFunction } from '@/components/PreferencesProvider';
import { SALE_CLASSES } from '@/constants/livestock';
import type { MessageKey } from '@/lib/i18n';
import type { Currency } from '@/types/farm';
import type { Forecast, ForecastLineItem, ForecastSummary, ForecastYear } from '@/types/forecast';

const YEAR_OPTIONS = [3, 5, 10];
/** The order lines are listed in, whatever order the server returns them */
const CATEGORY_ORDER = ['Cattle Sales', 'Sheep Sales', 'Feed', 'Lick', 'Veterinary', 'Labour', 'Running Costs', 'Animal Purchases', 'Selling Costs'];
const KEY_ORDER = [
  'sale',
  'tolliesOnHand', 'calvesSold', 'cullCows', 'oldBulls', 'lambsOnHand', 'lambsSold', 'cullEwes', 'oldRams',
  'labour', 'rations', 'labourOnCost', 'bullsBought', 'ramsBought', 'transport', 'commission', 'levies', 'sellingPct',
];
const YEARLY_ORDER = ['fuel', 'repairs', 'insurance', 'electricity', 'admin'];
const SALE_ORDER = SALE_CLASSES.map((c) => c.key as string);

/** The JSON details stored in a line's description, or null for old plain-text lines */
function lineDetails(item: ForecastLineItem): Record<string, unknown> | null {
  try {
    const d = JSON.parse(item.description);
    return d && typeof d === 'object' ? d : null;
  } catch {
    return null;
  }
}

function lineSortKey(item: ForecastLineItem): number {
  const d = lineDetails(item);
  const cat = CATEGORY_ORDER.indexOf(item.category);
  const key = d ? KEY_ORDER.indexOf(String(d.k)) : -1;
  const sub = d?.k === 'yearlyCost' ? YEARLY_ORDER.indexOf(String(d.c))
    : d?.k === 'sale' ? SALE_ORDER.indexOf(String(d.c))
    : d?.sp === 'sheep' ? 1 : 0;
  return (cat < 0 ? 99 : cat) * 10000 + (key < 0 ? 99 : key) * 100 + Math.max(sub, 0);
}

const byLineOrder = (a: ForecastLineItem, b: ForecastLineItem) => lineSortKey(a) - lineSortKey(b);

/** Whole numbers as they are, fractions (bulls replaced over their working life) to 2 decimals */
const qty = (n: number) => (Number.isInteger(n) ? formatNumber(n) : n.toLocaleString('en-ZA', { maximumFractionDigits: 2 }));

function useMoney() {
  const currency: Currency = useFarmStore((s) => s.activeFarm?.currency ?? 'ZAR');
  return (v: number, decimals = 0) => formatAmount(v, currency, decimals);
}

type Money = ReturnType<typeof useMoney>;

/**
 * Forecast lines carry their details as JSON (see ForecastService.Describe) so
 * they can be shown in the user's language. Forecasts made before that have
 * plain English text, which is shown as it is.
 */
function describeLine(item: ForecastLineItem, t: TFunction, money: Money): string {
  const d = lineDetails(item);
  if (!d) return item.description;
  const n = (v: unknown) => Number(v) || 0;
  switch (d.k) {
    case 'tolliesOnHand':
    case 'calvesSold':
    case 'lambsOnHand':
    case 'lambsSold':
    case 'cullCows':
    case 'oldBulls':
    case 'cullEwes':
    case 'oldRams':
      return t(`line.${d.k}`, { kg: n(d.kg).toLocaleString('en-ZA'), ppk: money(n(d.ppk), 2) });
    case 'bullsBought':
    case 'ramsBought':
      return t(`line.${d.k}`, { price: money(n(d.price)) });
    case 'transport':
      return t(d.sp === 'sheep' ? 'line.transportSheep' : 'line.transportCattle', { per: money(n(d.per), 2) });
    case 'sale':
      return t('line.sale', {
        name: t(`sale.${String(d.sp)}.${String(d.c)}` as MessageKey),
        channel: t(d.ch === 'abattoir' ? 'line.channel.abattoir' : 'line.channel.auction'),
        kg: n(d.kg).toLocaleString('en-ZA'),
        basis: t(d.b === 'carcass' ? 'sale.basis.carcass' : 'sale.basis.live'),
        ppk: money(n(d.ppk), 2),
      });
    case 'commission':
    case 'levies':
      return t(`line.${d.k}`, { pct: n(d.pct).toLocaleString('en-ZA'), sales: money(n(d.sales)) });
    case 'sellingPct':
      return t('line.sellingPct', { pct: n(d.pct).toLocaleString('en-ZA'), sales: money(n(d.sales)) });
    case 'periodCost': {
      const name = d.c === 'feed' ? t('line.feed') : d.c === 'lick' ? t('line.lick') : t('line.vet');
      return t(d.p === 'quarter' ? 'line.costQuarter' : 'line.costMonth', { name, amount: money(n(d.amt)) });
    }
    case 'yearlyCost':
      return t('line.yearlyCost', { name: t(`line.yearly.${String(d.c)}` as MessageKey) });
    case 'labour':
    case 'rations':
      return t(`line.${d.k}`, { n: n(d.n), amount: money(n(d.m)) });
    case 'labourOnCost':
      return t('line.labourOnCost', { pct: n(d.pct).toLocaleString('en-ZA') });
    default:
      return item.description;
  }
}

/** The small "how many × what price" line under a forecast line, or null when there is nothing to multiply */
function quantityLine(item: ForecastLineItem, t: TFunction, money: Money): string | null {
  const d = lineDetails(item);
  const k = d?.k;
  if (k === 'yearlyCost' || k === 'labourOnCost' || k === 'sellingPct' || k === 'commission' || k === 'levies') return null;
  if (k === 'periodCost') {
    return d?.pl == null ? null : t('forecast.lsuTimes', { n: qty(item.quantity), price: money(item.unitPrice, 2) });
  }
  if (k === 'labour' || k === 'rations' || item.category === 'Labour') {
    return t('forecast.workersTimes', { n: qty(item.quantity), price: money(item.unitPrice, 2) });
  }
  return t('forecast.animalsTimes', { n: qty(item.quantity), price: money(item.unitPrice, 2) });
}

export default function ForecastPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <ForecastView />
    </Suspense>
  );
}

function ForecastView() {
  const { farmId } = useParams<{ farmId: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useT();
  const { locale } = usePreferences();
  const [generating, setGenerating] = useState(false);
  const [forecastYears, setForecastYears] = useState(5);
  const [selectedForecastId, setSelectedForecastId] = useState<string | null>(null);
  const [expandedYear, setExpandedYear] = useState<string | null>(null);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const autoGenerated = useRef(false);

  const { data: summaries = [], isLoading, error, mutate: mutateSummaries } =
    useSWR<ForecastSummary[]>(`forecasts-${farmId}`, () => forecastsApi.list(farmId));

  const { data: activeForecast, isLoading: loadingForecast } =
    useSWR<Forecast>(
      selectedForecastId ? `forecast-${selectedForecastId}` : null,
      () => forecastsApi.get(farmId, selectedForecastId!)
    );

  // Show the most recent forecast straight away
  useEffect(() => {
    if (!selectedForecastId && summaries.length > 0) setSelectedForecastId(summaries[0].id);
  }, [summaries, selectedForecastId]);

  async function handleGenerate(years = forecastYears) {
    setGenerating(true);
    try {
      const forecast = await forecastsApi.generate(farmId, { forecastYears: years });
      await mutateSummaries();
      setSelectedForecastId(forecast.id);
      setExpandedYear(null);
      toast.success(t('forecast.ready'));
    } catch {
      toast.error(t('forecast.failed'));
    } finally {
      setGenerating(false);
    }
  }

  // Arriving from "Finish and see my forecast" makes a fresh forecast automatically
  useEffect(() => {
    if (isLoading || autoGenerated.current || searchParams.get('new') !== '1') return;
    autoGenerated.current = true;
    router.replace(`/farms/${farmId}/forecast`);
    handleGenerate(5);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, searchParams]);

  async function handleDelete(id: string) {
    setDeletingId(id);
    try {
      await forecastsApi.delete(farmId, id);
      await mutateSummaries();
      if (selectedForecastId === id) setSelectedForecastId(null);
      toast.success(t('forecast.deleted'));
    } catch {
      toast.error(t('forecast.deleteFailed'));
    } finally {
      setDeletingId(null);
      setConfirmingDeleteId(null);
    }
  }

  if (isLoading) return <PageLoader />;
  if (error) return <ErrorMessage message={t('forecast.loadError')} />;

  return (
    <div className="space-y-8">
      {/* Make a forecast */}
      <div className="bg-stone-900 border border-stone-800 rounded-xl p-5 sm:p-6">
        <h2 className="text-white text-xl font-semibold">
          {summaries.length === 0 ? t('forecast.makeFirst') : t('forecast.makeNew')}
        </h2>
        <p className="text-stone-300 text-base mt-1 mb-5">
          {t('forecast.intro1')}{' '}
          <Link href={`/farms/${farmId}/parameters`} className="text-amber-400 underline underline-offset-2 hover:text-amber-300">{t('farm.tab.setup')}</Link>{' '}
          {t('forecast.intro2')}
        </p>
        <p className="text-base text-white font-medium mb-2">{t('forecast.howManyYears')}</p>
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <div role="radiogroup" aria-label={t('forecast.howManyYears')} className="inline-flex rounded-lg border border-stone-600 overflow-hidden w-fit">
            {YEAR_OPTIONS.map((y) => (
              <button
                key={y}
                type="button"
                role="radio"
                aria-checked={forecastYears === y}
                onClick={() => setForecastYears(y)}
                className={cn(
                  'px-5 py-3 text-base font-medium transition-colors',
                  forecastYears === y ? 'bg-amber-500 text-ink' : 'text-stone-200 hover:bg-stone-800',
                )}
              >
                {t('forecast.years', { n: y })}
              </button>
            ))}
          </div>
          <button
            onClick={() => handleGenerate()}
            disabled={generating}
            className="inline-flex items-center justify-center gap-2 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-ink font-semibold px-6 py-3 rounded-lg text-base transition-colors"
          >
            {generating ? <Loader2 className="w-5 h-5 animate-spin" /> : <RefreshCw className="w-5 h-5" />}
            {generating ? t('forecast.working') : t('forecast.make')}
          </button>
        </div>
      </div>

      {/* Selected forecast */}
      {selectedForecastId && (
        loadingForecast ? (
          <PageLoader />
        ) : activeForecast ? (
          <ForecastDetail forecast={activeForecast} expandedYear={expandedYear} onToggleYear={setExpandedYear} />
        ) : null
      )}

      {/* Earlier forecasts */}
      {summaries.length > 1 && (
        <div>
          <h2 className="text-white text-lg font-semibold mb-1">{t('forecast.earlier')}</h2>
          <p className="text-stone-400 text-sm mb-3">{t('forecast.tapToView')}</p>
          <div className="space-y-2">
            {summaries.map((s, i) => (
              <div
                key={s.id}
                className={cn(
                  'flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl border transition-colors',
                  selectedForecastId === s.id ? 'border-amber-500/50 bg-amber-500/5' : 'border-stone-800 bg-stone-900',
                )}
              >
                <button onClick={() => setSelectedForecastId(s.id)} className="text-left flex-1">
                  <p className="text-white text-base font-medium">
                    {t('forecast.range', { from: s.baseYear, to: s.baseYear + s.forecastYears - 1, n: s.forecastYears })}
                    {i === 0 && <span className="ml-2 text-xs font-semibold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full">{t('forecast.latest')}</span>}
                    {selectedForecastId === s.id && <span className="ml-2 text-xs font-semibold text-amber-300">{t('forecast.showing')}</span>}
                  </p>
                  <p className="text-stone-400 text-sm mt-0.5">{t('forecast.madeOn', { date: formatDate(s.generatedAt, locale) })}</p>
                </button>
                {confirmingDeleteId === s.id ? (
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-red-200">{t('forecast.confirmDelete')}</span>
                    <button
                      onClick={() => handleDelete(s.id)}
                      disabled={deletingId === s.id}
                      className="inline-flex items-center gap-1.5 bg-red-500 hover:bg-red-600 text-paper text-sm font-semibold px-3 py-2 rounded-lg"
                    >
                      {deletingId === s.id && <Loader2 className="w-4 h-4 animate-spin" />}
                      {t('common.yesDelete')}
                    </button>
                    <button onClick={() => setConfirmingDeleteId(null)} className="text-sm text-stone-200 px-3 py-2 rounded-lg hover:bg-stone-800">
                      {t('common.keepIt')}
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => setConfirmingDeleteId(s.id)}
                    className="inline-flex items-center gap-1.5 self-start sm:self-auto px-3 py-2 text-sm text-stone-300 hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-colors"
                  >
                    <Trash2 className="w-4 h-4" /> {t('common.delete')}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ── ForecastDetail ───────────────────────────────────────────────────────────

function ForecastDetail({
  forecast, expandedYear, onToggleYear,
}: {
  forecast: Forecast;
  expandedYear: string | null;
  onToggleYear: (id: string | null) => void;
}) {
  const money = useMoney();
  const t = useT();
  const totalNet = forecast.years.reduce((s, y) => s + y.netProfit, 0);

  return (
    <div>
      <h2 className="text-white text-xl font-semibold">
        {t('forecast.title', { from: forecast.baseYear, to: forecast.baseYear + forecast.forecastYears - 1 })}
      </h2>
      <p className="text-stone-300 text-base mt-1">
        {t(totalNet >= 0 ? 'forecast.totalProfit' : 'forecast.totalLoss', { n: forecast.forecastYears })}{' '}
        <span className={cn('font-semibold', totalNet >= 0 ? 'text-emerald-400' : 'text-red-400')}>
          {money(Math.abs(totalNet))}
        </span>
      </p>
      <p className="text-stone-300 text-base mb-4">{t('forecast.tapYear')}</p>

      <NetProfitChart years={forecast.years} />

      <div className="space-y-3">
        {forecast.years.map((year) => (
          <YearCard
            key={year.id}
            year={year}
            expanded={expandedYear === year.id}
            onToggle={() => onToggleYear(expandedYear === year.id ? null : year.id)}
          />
        ))}
      </div>
    </div>
  );
}

function NetProfitChart({ years }: { years: ForecastYear[] }) {
  const money = useMoney();
  const t = useT();

  const values = years.map((y) => y.netProfit);
  const maxProfit = Math.max(0, ...values);
  const maxLoss = Math.max(0, ...values.map((v) => -v));
  const range = maxProfit + maxLoss || 1;
  // Share of the chart height that sits above the zero line
  const aboveZero = maxLoss === 0 ? 1 : maxProfit / range;

  return (
    <div className="bg-stone-900 border border-stone-800 rounded-xl p-4 sm:p-6 mb-6">
      <p className="text-base text-white font-medium mb-4">{t('forecast.chartTitle')}</p>
      <div className="relative h-40">
        <div className="absolute inset-x-0 border-t border-stone-600" style={{ top: `${aboveZero * 100}%` }} />
        <div className="relative flex h-full gap-1.5 sm:gap-2">
          {years.map((y) => {
            const positive = y.netProfit >= 0;
            const height = (Math.abs(y.netProfit) / range) * 100;
            return (
              <div key={y.id} className="flex-1 relative h-full" title={`${y.year}: ${money(y.netProfit)}`}>
                <div
                  className={cn('absolute inset-x-0 transition-all', positive ? 'bg-emerald-500/70 rounded-t' : 'bg-red-500/70 rounded-b')}
                  style={{
                    height: y.netProfit === 0 ? 0 : `max(${height}%, 2px)`,
                    ...(positive ? { bottom: `${(1 - aboveZero) * 100}%` } : { top: `${aboveZero * 100}%` }),
                  }}
                />
              </div>
            );
          })}
        </div>
      </div>
      <div className="flex gap-1.5 sm:gap-2 mt-2">
        {years.map((y) => (
          <div key={y.id} className="flex-1 min-w-0 text-center">
            <span className="block text-stone-300 text-sm">{y.year}</span>
            <span className={cn('block text-xs sm:text-sm font-medium truncate', y.netProfit >= 0 ? 'text-emerald-400' : 'text-red-400')}>
              {money(y.netProfit)}
            </span>
          </div>
        ))}
      </div>
      <div className="flex gap-4 mt-3 text-sm text-stone-300">
        <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-emerald-500/70 inline-block" /> {t('forecast.profit')}</span>
        <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-red-500/70 inline-block" /> {t('forecast.loss')}</span>
      </div>
    </div>
  );
}

function YearCard({ year, expanded, onToggle }: { year: ForecastYear; expanded: boolean; onToggle: () => void }) {
  const money = useMoney();
  const t = useT();
  const positive = year.netProfit >= 0;
  const income = year.lineItems.filter((l) => l.type === 'income').sort(byLineOrder);
  const expenses = year.lineItems.filter((l) => l.type === 'expense').sort(byLineOrder);

  return (
    <div className="bg-stone-900 border border-stone-800 rounded-xl overflow-hidden">
      <button
        onClick={onToggle}
        aria-expanded={expanded}
        className="w-full px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-stone-800/50 transition-colors text-left"
      >
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <span className="text-white font-semibold text-xl w-14">{year.year}</span>
          <div>
            <span className="text-stone-400 text-sm block">{t('forecast.income')}</span>
            <span className="text-emerald-400 font-medium">{money(year.totalIncome)}</span>
          </div>
          <div>
            <span className="text-stone-400 text-sm block">{t('forecast.costs')}</span>
            <span className="text-red-400 font-medium">{money(year.totalExpenses)}</span>
          </div>
          <div>
            <span className="text-stone-400 text-sm block">{positive ? t('forecast.profit') : t('forecast.loss')}</span>
            <span className={cn('font-semibold flex items-center gap-1', positive ? 'text-emerald-400' : 'text-red-400')}>
              {positive ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
              {money(Math.abs(year.netProfit))}
            </span>
          </div>
          {year.profitPerHa != null && (
            <div>
              <span className="text-stone-400 text-sm block">{t('forecast.perHa')}</span>
              <span className={cn('font-medium', year.profitPerHa >= 0 ? 'text-emerald-400' : 'text-red-400')}>{money(year.profitPerHa)}</span>
            </div>
          )}
        </div>
        <span className="inline-flex items-center gap-1 text-sm text-amber-400 font-medium">
          {expanded ? t('forecast.hideDetails') : t('forecast.showDetails')}
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </span>
      </button>

      {expanded && (
        <div className="px-4 sm:px-5 pb-5 border-t border-stone-800">
          <YearSafety year={year} planned={income.reduce((s, l) => s + l.quantity, 0)} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4">
            <div>
              <h4 className="text-base font-semibold text-white mb-3">{t('forecast.moneyIn')}</h4>
              {income.length === 0 && <p className="text-sm text-stone-400">{t('forecast.noSales')}</p>}
              <div className="space-y-3">
                {income.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-4 text-base">
                    <div className="min-w-0">
                      <p className="text-stone-200">{describeLine(item, t, money)}</p>
                      <p className="text-stone-400 text-sm">{quantityLine(item, t, money)}</p>
                    </div>
                    <span className="text-emerald-400 font-medium whitespace-nowrap">{money(item.amount)}</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <h4 className="text-base font-semibold text-white mb-3">{t('forecast.moneyOut')}</h4>
              <div className="space-y-3">
                {expenses.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-4 text-base">
                    <div className="min-w-0">
                      <p className="text-stone-200">{describeLine(item, t, money)}</p>
                      {quantityLine(item, t, money) && <p className="text-stone-400 text-sm">{quantityLine(item, t, money)}</p>}
                    </div>
                    <span className="text-red-400 font-medium whitespace-nowrap">{money(item.amount)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Break-even, margin of safety, profit per hectare and the herd at the start of the year */
function YearSafety({ year, planned }: { year: ForecastYear; planned: number }) {
  const money = useMoney();
  const t = useT();
  const hasSafety = year.marginOfSafetyPct != null || year.breakEvenIncome != null;
  const herd = Object.entries(year.herd ?? {}).filter(([, n]) => n > 0);
  // Forecasts made before these results were stored have none of them
  if (!hasSafety && year.profitPerHa == null && herd.length === 0) return null;

  const pct = year.marginOfSafetyPct;
  return (
    <div className="mt-4 rounded-xl bg-amber-500/5 border border-amber-500/20 p-4 space-y-2 text-base">
      <h4 className="font-semibold text-amber-300">{t('forecast.safetyTitle')}</h4>
      {year.breakEvenIncome != null ? (
        <>
          <p className="text-stone-200">{t('forecast.breakEven', { amount: money(year.breakEvenIncome) })}</p>
          {pct != null && (
            <p className={cn('font-medium', pct >= 0 ? 'text-emerald-400' : 'text-red-400')}>
              {pct >= 0
                ? t('forecast.marginOfSafety', { pct: formatNumber(pct) })
                : t('forecast.marginShort', { pct: formatNumber(-pct) })}
            </p>
          )}
          {year.breakEvenHead != null && (
            <p className="text-stone-300">{t('forecast.breakEvenHead', { n: qty(Math.ceil(year.breakEvenHead)), planned: qty(planned) })}</p>
          )}
        </>
      ) : year.totalIncome > 0 && year.lsu != null ? (
        <p className="text-red-400 font-medium">{t('forecast.noContribution')}</p>
      ) : null}
      {year.profitPerHa != null && <p className="text-stone-300">{t('forecast.profitPerHa', { amount: money(year.profitPerHa) })}</p>}
      {herd.length > 0 && (
        <p className="text-stone-300">
          {t('forecast.herdAtStart', { lsu: formatNumber(Math.round((year.lsu ?? 0) * 10) / 10) })}{' '}
          <span className="text-stone-200">
            {herd.map(([key, n]) => `${formatNumber(n)} ${t(`cat.${key.split('_')[1]}` as MessageKey).toLowerCase()}`).join(' · ')}
          </span>
        </p>
      )}
    </div>
  );
}
