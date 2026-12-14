'use client';

/**
 * A farm budget for one forecast year to print or save as PDF, for the bank
 * or Agribank. Costs are grouped as in the NAU livestock enterprise budgets
 * (labour, medicine and vet, fuel, feed and lick, electricity, repairs,
 * insurance, marketing, sundries), followed by net farming income, interest,
 * what is left after loans and the family, the bank balance month by month
 * and the years ahead.
 *
 * /farms/{farmId}/forecast/print?id={forecastId}&year={year}
 */

import { Suspense } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import useSWR from 'swr';
import { ArrowLeft, Printer } from 'lucide-react';
import { forecastsApi } from '@/lib/api/forecasts';
import { ErrorMessage, PageLoader } from '@/components/ui/Feedback';
import { cn, formatDate, formatNumber } from '@/lib/utils';
import { usePreferences, useT, type TFunction } from '@/components/PreferencesProvider';
import { useFarmStore } from '@/store/farmStore';
import { CATTLE_CATEGORIES, SHEEP_CATEGORIES } from '@/constants/livestock';
import { byLineOrder, describeLine, lineDetails, monthName, qty, quantityLine, useMoney, type Money } from '@/lib/forecastLines';
import type { MessageKey } from '@/lib/i18n';
import type { Forecast, ForecastLineItem, ForecastYear } from '@/types/forecast';

/** The NAU budget's cost groups, and which forecast lines go in each */
const GROUPS = ['labour', 'vet', 'fuel', 'feed', 'electricity', 'repairs', 'insurance', 'marketing', 'sundries'] as const;
type Group = (typeof GROUPS)[number];

/** Breeding animals first, as on the "Your animals" step */
const HERD_ORDER = [...CATTLE_CATEGORIES.map((c) => `cattle_${c.value}`), ...SHEEP_CATEGORIES.map((c) => `sheep_${c.value}`)];

function groupOf(line: ForecastLineItem): Group {
  const d = lineDetails(line);
  if (line.category === 'Labour') return 'labour';
  if (line.category === 'Veterinary') return 'vet';
  if (line.category === 'Feed' || line.category === 'Lick') return 'feed';
  if (line.category === 'Selling Costs') return 'marketing';
  if (d?.k === 'equipment') return 'repairs';
  if (d?.k === 'yearlyCost') {
    switch (d.c) {
      case 'fuel': return 'fuel';
      case 'electricity': return 'electricity';
      case 'repairs': return 'repairs';
      case 'insurance': return 'insurance';
      default: return 'sundries';
    }
  }
  return 'sundries';
}

export default function PrintBudgetPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <PrintBudget />
    </Suspense>
  );
}

function PrintBudget() {
  const { farmId } = useParams<{ farmId: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const t = useT();
  const id = searchParams.get('id');

  const { data: forecast, isLoading, error } = useSWR<Forecast>(
    id ? `forecast-${id}` : null,
    () => forecastsApi.get(farmId, id!),
  );

  if (!id) return <ErrorMessage message={t('forecast.loadError')} />;
  if (isLoading) return <PageLoader />;
  if (error || !forecast) return <ErrorMessage message={t('forecast.loadError')} />;

  const wanted = Number(searchParams.get('year'));
  const year = forecast.years.find((y) => y.year === wanted) ?? forecast.years[0];
  if (!year) return <ErrorMessage message={t('forecast.loadError')} />;

  return (
    <div className="space-y-5">
      {/* Not printed: back, which year, print */}
      <div className="print:hidden flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <Link
          href={`/farms/${farmId}/forecast`}
          className="inline-flex items-center gap-2 text-base text-stone-300 hover:text-white"
        >
          <ArrowLeft className="w-4 h-4" /> {t('budget.back')}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-base text-white">
            {t('budget.whichYear')}
            <select
              value={year.year}
              onChange={(e) => router.replace(`/farms/${farmId}/forecast/print?id=${id}&year=${e.target.value}`)}
              className="bg-stone-900 border border-stone-600 text-white text-base rounded-lg px-3 py-2.5"
            >
              {forecast.years.map((y) => <option key={y.year} value={y.year}>{y.year}</option>)}
            </select>
          </label>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 bg-amber-500 hover:bg-amber-600 text-ink font-semibold px-5 py-3 rounded-lg text-base"
          >
            <Printer className="w-5 h-5" /> {t('budget.print')}
          </button>
        </div>
      </div>
      <p className="print:hidden text-sm text-stone-400">{t('budget.printHint')}</p>

      <BudgetSheet forecast={forecast} year={year} />
    </div>
  );
}

// ── The sheet ────────────────────────────────────────────────────────────────

function BudgetSheet({ forecast, year }: { forecast: Forecast; year: ForecastYear }) {
  const t = useT();
  const money = useMoney();
  const { locale } = usePreferences();
  const farm = useFarmStore((s) => s.activeFarm);
  const ha = farm?.landHectares ?? 0;

  const lines = [...year.lineItems].sort(byLineOrder);
  const income = lines.filter((l) => l.type === 'income');
  const expenses = lines.filter((l) => l.type === 'expense');
  const purchases = expenses.filter((l) => l.category === 'Animal Purchases');
  const interest = expenses.filter((l) => l.category === 'Finance');
  const costs = expenses.filter((l) => l.category !== 'Animal Purchases' && l.category !== 'Finance');
  const cash = lines.filter((l) => l.type === 'cash');

  const sum = (ls: ForecastLineItem[]) => ls.reduce((s, l) => s + l.amount, 0);
  const totalCosts = sum(costs);
  const netFarmingIncome = year.totalIncome - sum(purchases) - totalCosts;
  const left = year.cashLeft ?? year.netProfit - sum(cash);
  const herd = Object.entries(year.herd ?? {})
    .filter(([, n]) => n > 0)
    .sort(([a], [b]) => HERD_ORDER.indexOf(a) - HERD_ORDER.indexOf(b));
  const heads = income.reduce((s, l) => s + l.quantity, 0);

  return (
    <article className="bg-stone-900 border border-stone-800 rounded-xl p-5 sm:p-8 text-sm text-white print:border-0 print:rounded-none print:p-0">
      {/* Heading */}
      <header className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 border-b-2 border-stone-600 pb-3 mb-5">
        <div>
          <p className="text-stone-400 text-xs uppercase tracking-wide">{t('budget.kind')}</p>
          <h1 className="text-2xl font-semibold">{t('budget.title', { year: year.year })}</h1>
          <p className="text-base text-stone-200">{farm?.name}</p>
        </div>
        <div className="text-stone-300 sm:text-right">
          {ha > 0 && <p>{t('budget.farmSize', { ha: formatNumber(ha) })}</p>}
          <p>{t('budget.madeOn', { date: formatDate(forecast.generatedAt, locale) })}</p>
        </div>
      </header>

      {/* The farm and the herd */}
      <Section title={t('budget.herdTitle')}>
        <div className="grid sm:grid-cols-2 gap-x-8">
          <Table>
            <tbody>
              {herd.map(([key, n]) => (
                <Row key={key} label={t(`cat.${key.split('_')[1]}` as MessageKey)} value={formatNumber(n)} />
              ))}
            </tbody>
          </Table>
          <Table>
            <tbody>
              {year.lsu != null && <Row label={t('budget.lsu')} value={formatNumber(Math.round(year.lsu * 10) / 10)} />}
              {year.lsu != null && ha > 0 && (
                <Row label={t('budget.biomass')} value={formatNumber(Math.round((year.lsu * 450) / ha * 10) / 10)} />
              )}
              {year.capacityLsu != null && <Row label={t('budget.capacity')} value={formatNumber(Math.round(year.capacityLsu))} />}
              {year.kgPerHa != null && <Row label={t('budget.kgPerHa')} value={formatNumber(Math.round(year.kgPerHa * 10) / 10)} />}
            </tbody>
          </Table>
        </div>
      </Section>

      {/* Income */}
      <Section title={t('budget.incomeTitle')}>
        <Table>
          <thead>
            <tr className="text-left text-stone-400 text-xs">
              <th className="font-normal py-1">{t('budget.col.class')}</th>
              <th className="font-normal py-1 text-right">{t('budget.col.number')}</th>
              <th className="font-normal py-1 text-right hidden sm:table-cell print:table-cell">{t('budget.col.kg')}</th>
              <th className="font-normal py-1 text-right hidden sm:table-cell print:table-cell">{t('budget.col.pricePerKg')}</th>
              <th className="font-normal py-1 text-right hidden sm:table-cell print:table-cell">{t('budget.col.perHead')}</th>
              <th className="font-normal py-1 text-right">{t('budget.col.total')}</th>
            </tr>
          </thead>
          <tbody>
            {income.map((l) => <IncomeRow key={l.id} line={l} t={t} money={money} />)}
            <TotalRow label={t('budget.totalIncome')} value={money(year.totalIncome)} span={5} />
          </tbody>
        </Table>
      </Section>

      {/* Animals bought */}
      {purchases.length > 0 && (
        <Section title={t('budget.purchasesTitle')}>
          <Table>
            <tbody>
              {purchases.map((l) => <LineRow key={l.id} line={l} t={t} money={money} />)}
              <TotalRow label={t('budget.totalPurchases')} value={money(sum(purchases))} />
            </tbody>
          </Table>
        </Section>
      )}

      {/* Costs of production, in the NAU groups */}
      <Section title={t('budget.costsTitle')}>
        <Table>
          <tbody>
            {GROUPS.map((g) => {
              const ls = costs.filter((l) => groupOf(l) === g);
              if (ls.length === 0) return null;
              return [
                <tr key={g} className="border-t border-stone-700">
                  <td className="pt-2.5 pb-1 font-semibold">{t(`budget.group.${g}` as MessageKey)}</td>
                  <td className="pt-2.5 pb-1 text-right font-semibold tabular-nums whitespace-nowrap">{money(sum(ls))}</td>
                </tr>,
                ...ls.map((l) => <LineRow key={l.id} line={l} t={t} money={money} indent />),
              ];
            })}
            <TotalRow label={t('budget.totalCosts')} value={money(totalCosts)} />
          </tbody>
        </Table>
      </Section>

      {/* The bottom line */}
      <Section title={t('budget.resultTitle')}>
        <Table>
          <tbody>
            <Row label={t('budget.totalIncome')} value={money(year.totalIncome)} />
            {purchases.length > 0 && <Row label={t('budget.lessPurchases')} value={`− ${money(sum(purchases))}`} />}
            <Row label={t('budget.lessCosts')} value={`− ${money(totalCosts)}`} />
            <TotalRow label={t('budget.netFarmingIncome')} value={money(netFarmingIncome)} negative={netFarmingIncome < 0} />
            {interest.map((l) => <LineRow key={l.id} line={l} t={t} money={money} minus />)}
            {interest.length > 0 && (
              <TotalRow label={t('budget.profitAfterInterest')} value={money(year.netProfit)} negative={year.netProfit < 0} />
            )}
            {ha > 0 && <Row label={t('budget.perHa')} value={money(netFarmingIncome / ha)} />}
            {year.breakEvenIncome != null && <Row label={t('budget.breakEven')} value={money(year.breakEvenIncome)} />}
            {year.marginOfSafetyPct != null && (
              <Row label={t('budget.marginOfSafety')} value={`${formatNumber(year.marginOfSafetyPct)}%`} />
            )}
            {year.breakEvenHead != null && (
              <Row label={t('budget.breakEvenHead')} value={t('budget.breakEvenHeadValue', { n: qty(Math.ceil(year.breakEvenHead)), planned: qty(heads) })} />
            )}
          </tbody>
        </Table>
      </Section>

      {/* After the farm's costs */}
      {cash.length > 0 && (
        <Section title={t('forecast.afterCosts')}>
          <Table>
            <tbody>
              <Row label={t(year.netProfit >= 0 ? 'forecast.profit' : 'forecast.loss')} value={money(year.netProfit)} />
              {cash.map((l) => <LineRow key={l.id} line={l} t={t} money={money} minus />)}
              <TotalRow label={t('forecast.leftOverLong')} value={money(left)} negative={left < 0} />
            </tbody>
          </Table>
        </Section>
      )}

      {/* Bank balance month by month */}
      {year.cashFlow && (
        <Section title={t('forecast.bankTitle')} breakBefore>
          <Table>
            <thead>
              <tr className="text-left text-stone-400 text-xs">
                <th className="font-normal py-1">{t('budget.col.month')}</th>
                <th className="font-normal py-1 text-right">{t('budget.col.in')}</th>
                <th className="font-normal py-1 text-right">{t('budget.col.out')}</th>
                <th className="font-normal py-1 text-right">{t('budget.col.balance')}</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-stone-800">
                <td className="py-1 text-stone-300" colSpan={3}>{t('budget.opening')}</td>
                <td className="py-1 text-right tabular-nums">{money(year.cashFlow.opening)}</td>
              </tr>
              {year.cashFlow.months.map((m, i) => (
                <tr key={i} className="border-t border-stone-800">
                  <td className="py-1">{monthName(t, i + 1)}</td>
                  <td className="py-1 text-right tabular-nums">{money(m.in)}</td>
                  <td className="py-1 text-right tabular-nums">{money(m.out)}</td>
                  <td className={cn('py-1 text-right tabular-nums font-medium', m.balance < 0 && 'text-red-400')}>{money(m.balance)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Section>
      )}

      {/* The years ahead */}
      <Section title={t('budget.yearsTitle')}>
        <Table>
          <thead>
            <tr className="text-left text-stone-400 text-xs">
              <th className="font-normal py-1">{t('budget.col.year')}</th>
              <th className="font-normal py-1 text-right">{t('budget.col.income')}</th>
              <th className="font-normal py-1 text-right">{t('budget.col.costs')}</th>
              <th className="font-normal py-1 text-right">{t('budget.col.profit')}</th>
              <th className="font-normal py-1 text-right hidden sm:table-cell print:table-cell">{t('budget.col.left')}</th>
              <th className="font-normal py-1 text-right hidden sm:table-cell print:table-cell">{t('budget.col.bank')}</th>
            </tr>
          </thead>
          <tbody>
            {forecast.years.map((y) => {
              const bank = y.cashFlow?.months[y.cashFlow.months.length - 1]?.balance;
              return (
                <tr key={y.year} className={cn('border-t border-stone-800', y.year === year.year && 'font-semibold')}>
                  <td className="py-1">{y.year}</td>
                  <td className="py-1 text-right tabular-nums">{money(y.totalIncome)}</td>
                  <td className="py-1 text-right tabular-nums">{money(y.totalExpenses)}</td>
                  <td className={cn('py-1 text-right tabular-nums', y.netProfit < 0 && 'text-red-400')}>{money(y.netProfit)}</td>
                  <td className="py-1 text-right tabular-nums hidden sm:table-cell print:table-cell">{y.cashLeft != null ? money(y.cashLeft) : '—'}</td>
                  <td className={cn('py-1 text-right tabular-nums hidden sm:table-cell print:table-cell', bank != null && bank < 0 && 'text-red-400')}>
                    {bank != null ? money(bank) : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </Section>

      <footer className="mt-6 pt-3 border-t border-stone-700 text-xs text-stone-400 space-y-1">
        <p>{t('budget.footerGroups')}</p>
        <p>{t('budget.footerForecast')}</p>
      </footer>
    </article>
  );
}

// ── Building blocks ──────────────────────────────────────────────────────────

function Section({ title, children, breakBefore }: { title: string; children: React.ReactNode; breakBefore?: boolean }) {
  return (
    <section className={cn('mb-6 break-inside-avoid', breakBefore && 'print:break-before-page')}>
      <h2 className="text-base font-semibold text-amber-300 mb-2 print:text-black">{title}</h2>
      {children}
    </section>
  );
}

function Table({ children }: { children: React.ReactNode }) {
  return <table className="w-full border-collapse">{children}</table>;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <tr className="border-t border-stone-800">
      <td className="py-1 text-stone-200">{label}</td>
      <td className="py-1 text-right tabular-nums whitespace-nowrap">{value}</td>
    </tr>
  );
}

function TotalRow({ label, value, span = 1, negative }: { label: string; value: string; span?: number; negative?: boolean }) {
  return (
    <tr className="border-t-2 border-stone-600">
      <td className="py-1.5 font-semibold" colSpan={span}>{label}</td>
      <td className={cn('py-1.5 text-right font-semibold tabular-nums whitespace-nowrap', negative && 'text-red-400')}>{value}</td>
    </tr>
  );
}

/** A cost or cash line: its words, the sum behind it, and the amount */
function LineRow({ line, t, money, indent, minus }: { line: ForecastLineItem; t: TFunction; money: Money; indent?: boolean; minus?: boolean }) {
  // Labour lines already say "3 workers × N$ 3 500 a month"
  const how = line.category === 'Labour' ? null : quantityLine(line, t, money);
  return (
    <tr>
      <td className={cn('py-0.5 text-stone-300', indent && 'pl-4')}>
        {describeLine(line, t, money)}
        {how && <span className="text-stone-400"> · {how}</span>}
      </td>
      <td className="py-0.5 text-right tabular-nums whitespace-nowrap text-stone-200">{minus ? `− ${money(line.amount)}` : money(line.amount)}</td>
    </tr>
  );
}

/** A sale: class and channel, head, kg, price per kg, per head and total */
function IncomeRow({ line, t, money }: { line: ForecastLineItem; t: TFunction; money: Money }) {
  const d = lineDetails(line);
  const isSale = d?.k === 'sale';
  const n = (v: unknown) => Number(v) || 0;
  const name = isSale
    ? `${t(`sale.${String(d.sp)}.${String(d.c)}` as MessageKey)} · ${t(d.ch === 'abattoir' ? 'line.channel.abattoir' : 'line.channel.auction')}`
      + (n(d.mo) >= 1 ? ` · ${monthName(t, n(d.mo))}` : '')
    : describeLine(line, t, money);
  return (
    <tr className="border-t border-stone-800">
      <td className="py-1 text-stone-200">{name}</td>
      <td className="py-1 text-right tabular-nums">{qty(line.quantity)}</td>
      <td className="py-1 text-right tabular-nums hidden sm:table-cell print:table-cell">
        {isSale ? `${formatNumber(n(d.kg))} ${t(d.b === 'carcass' ? 'budget.carcass' : 'budget.live')}` : ''}
      </td>
      <td className="py-1 text-right tabular-nums hidden sm:table-cell print:table-cell">{isSale ? money(n(d.ppk), 2) : ''}</td>
      <td className="py-1 text-right tabular-nums hidden sm:table-cell print:table-cell">{money(line.unitPrice)}</td>
      <td className="py-1 text-right tabular-nums whitespace-nowrap">{money(line.amount)}</td>
    </tr>
  );
}
