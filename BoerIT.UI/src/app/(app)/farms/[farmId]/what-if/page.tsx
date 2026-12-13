'use client';

/**
 * "What if?" — the farm's saved setup run as a normal forecast and next to it
 * a drought, a foot-and-mouth standstill, lower or higher prices and (for
 * cattle farms) another way of selling calves. Nothing is saved: the server's
 * compare endpoint runs the same forecast model once per scenario.
 */

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import useSWR from 'swr';
import { AlertTriangle, ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import { forecastsApi } from '@/lib/api/forecasts';
import { parametersApi } from '@/lib/api/parameters';
import { ErrorMessage, PageLoader } from '@/components/ui/Feedback';
import { NumberInput } from '@/components/ui/NumberInput';
import { cn, formatCurrency } from '@/lib/utils';
import { useT, type TFunction } from '@/components/PreferencesProvider';
import { useFarmCurrency } from '@/store/farmStore';
import type { MessageKey } from '@/lib/i18n';
import type { FarmParameter, LivestockGroup } from '@/types/parameters';
import type { CompareResult, DroughtSettings, ScenarioRequest, ScenarioYear, StandstillSettings } from '@/types/forecast';

const YEAR_OPTIONS = [3, 5, 10];
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

type Key = 'normal' | 'drought' | 'fmd' | 'priceDown' | 'priceUp' | 'weaners' | 'oxen';

interface Settings {
  drought: DroughtSettings;
  fmd: StandstillSettings;
  priceDown: number;
  priceUp: number;
}

/**
 * Defaults: a drought next year, and the foot-and-mouth standstill that began
 * in September 2026 lasting six months (into the next year).
 */
function defaultSettings(baseYear: number): Settings {
  return {
    drought: { year: baseYear + 1, weaningDropPct: 30, feedIncreasePct: 100, extraCullPct: 15, priceDropPct: 15 },
    fmd: { year: baseYear, startMonth: 9, months: 6, priceDropPct: 10, feedIncreasePct: 50 },
    priceDown: 10,
    priceUp: 10,
  };
}

function toRequests(keys: Key[], s: Settings): ScenarioRequest[] {
  return keys.map((key): ScenarioRequest => {
    switch (key) {
      case 'drought': return { key, drought: s.drought };
      case 'fmd': return { key, standstill: s.fmd };
      case 'priceDown': return { key, priceChangePct: -s.priceDown };
      case 'priceUp': return { key, priceChangePct: s.priceUp };
      case 'weaners': return { key, cattleSystem: 'weaners' };
      case 'oxen': return { key, cattleSystem: 'oxen' };
      default: return { key };
    }
  });
}

const monthName = (t: TFunction, m: number) => t(`month.${m}` as MessageKey);
const pct = (n: number) => n.toLocaleString('en-ZA');

export default function WhatIfPage() {
  const { farmId } = useParams<{ farmId: string }>();
  const t = useT();
  const currency = useFarmCurrency();
  const money = (v: number) => formatCurrency(v, currency);
  const baseYear = new Date().getFullYear();

  const [years, setYears] = useState(5);
  const [draft, setDraft] = useState<Settings>(() => defaultSettings(baseYear));
  const [settings, setSettings] = useState<Settings>(draft);
  const [open, setOpen] = useState<Key | null>(null);

  // Work it out again shortly after the farmer stops typing
  useEffect(() => {
    const timer = setTimeout(() => setSettings(draft), 500);
    return () => clearTimeout(timer);
  }, [draft]);

  // A drought or standstill year past the end of a shorter forecast moves back into it
  useEffect(() => {
    const last = baseYear + years - 1;
    setDraft((d) => ({
      ...d,
      drought: { ...d.drought, year: Math.min(d.drought.year, last) },
      fmd: { ...d.fmd, year: Math.min(d.fmd.year, last) },
    }));
  }, [years, baseYear]);

  const { data: groups, isLoading: loadingGroups } =
    useSWR<LivestockGroup[]>(`livestock-${farmId}`, () => parametersApi.listLivestock(farmId));
  const { data: params } =
    useSWR<FarmParameter[]>(`params-${farmId}`, () => parametersApi.list(farmId));

  const hasAnimals = (groups ?? []).some((g) => g.currentCount > 0);
  const hasCows = (groups ?? []).some((g) => g.species === 'cattle' && g.category === 'cow' && g.currentCount > 0);
  const calvesSoldPct = Number(params?.find((p) => p.parameterKey === 'cattle_calves_sold_pct')?.parameterValue ?? 80);

  // The other ways of selling calves only differ when the farm does something in between
  const keys = useMemo<Key[]>(() => {
    const list: Key[] = ['normal', 'drought', 'fmd', 'priceDown', 'priceUp'];
    if (hasCows && calvesSoldPct < 100) list.push('weaners');
    if (hasCows && calvesSoldPct > 0) list.push('oxen');
    return list;
  }, [hasCows, calvesSoldPct]);

  const payload = { years, scenarios: toRequests(keys, settings) };
  const { data, error, isValidating } = useSWR<CompareResult>(
    hasAnimals ? ['compare', farmId, JSON.stringify(payload)] : null,
    () => forecastsApi.compare(farmId, payload),
    { keepPreviousData: true, revalidateOnFocus: false },
  );

  if (loadingGroups) return <PageLoader />;

  if (!hasAnimals) {
    return (
      <div className="bg-stone-900 border border-stone-800 rounded-xl p-6">
        <h2 className="text-white text-xl font-semibold">{t('whatif.title')}</h2>
        <p className="text-stone-300 text-base mt-2">
          {t('whatif.noAnimals')}{' '}
          <Link href={`/farms/${farmId}/parameters`} className="text-amber-400 underline underline-offset-2">{t('farm.tab.setup')}</Link>
        </p>
      </div>
    );
  }

  const results = new Map((data?.scenarios ?? []).map((s) => [s.key as Key, s.years]));
  const total = (ys: ScenarioYear[] | undefined) => (ys ?? []).reduce((sum, y) => sum + y.profit, 0);
  const normalTotal = total(results.get('normal'));
  const normalByYear = new Map((results.get('normal') ?? []).map((y) => [y.year, y.profit]));
  const maxAbs = Math.max(1, ...keys.map((k) => Math.abs(total(results.get(k)))));

  // The scenario that hurts most, in one sentence at the top
  const hardest = data
    ? keys.filter((k) => k !== 'normal' && results.has(k))
        .map((k) => ({ k, diff: total(results.get(k)) - normalTotal }))
        .sort((a, b) => a.diff - b.diff)[0]
    : undefined;

  function name(key: Key): string {
    switch (key) {
      case 'drought': return t('whatif.drought.name', { year: draft.drought.year });
      case 'fmd': return t('whatif.fmd.name', { month: monthName(t, draft.fmd.startMonth), year: draft.fmd.year });
      case 'priceDown': return t('whatif.priceDown.name', { pct: pct(draft.priceDown) });
      case 'priceUp': return t('whatif.priceUp.name', { pct: pct(draft.priceUp) });
      default: return t(`whatif.${key}.name` as MessageKey);
    }
  }

  function what(key: Key): string {
    switch (key) {
      case 'drought': return t('whatif.drought.what', {
        weaning: pct(draft.drought.weaningDropPct), feed: pct(draft.drought.feedIncreasePct),
        cull: pct(draft.drought.extraCullPct), price: pct(draft.drought.priceDropPct),
      });
      case 'fmd': return t('whatif.fmd.what', {
        months: draft.fmd.months, price: pct(draft.fmd.priceDropPct), feed: pct(draft.fmd.feedIncreasePct),
      });
      case 'priceDown': return t('whatif.priceDown.what', { pct: pct(draft.priceDown) });
      case 'priceUp': return t('whatif.priceUp.what', { pct: pct(draft.priceUp) });
      case 'weaners':
      case 'oxen': return t(`whatif.${key}.what`, { pct: pct(calvesSoldPct) });
      default: return t('whatif.normal.what');
    }
  }

  const forecastYears = Array.from({ length: years }, (_, i) => baseYear + i);

  return (
    <div className="space-y-6">
      <div className="bg-stone-900 border border-stone-800 rounded-xl p-5 sm:p-6">
        <h2 className="text-white text-xl font-semibold">{t('whatif.title')}</h2>
        <p className="text-stone-300 text-base mt-1 mb-5">{t('whatif.intro')}</p>
        <p className="text-base text-white font-medium mb-2">{t('forecast.howManyYears')}</p>
        <div className="flex flex-wrap items-center gap-3">
          <div role="radiogroup" aria-label={t('forecast.howManyYears')} className="inline-flex rounded-lg border border-stone-600 overflow-hidden w-fit">
            {YEAR_OPTIONS.map((y) => (
              <button
                key={y}
                type="button"
                role="radio"
                aria-checked={years === y}
                onClick={() => setYears(y)}
                className={cn('px-5 py-3 text-base font-medium transition-colors',
                  years === y ? 'bg-amber-500 text-ink' : 'text-stone-200 hover:bg-stone-800')}
              >
                {t('forecast.years', { n: y })}
              </button>
            ))}
          </div>
          {isValidating && (
            <span className="inline-flex items-center gap-2 text-stone-300 text-sm">
              <Loader2 className="w-4 h-4 animate-spin" /> {t('whatif.working')}
            </span>
          )}
        </div>
      </div>

      {error && <ErrorMessage message={t('whatif.error')} />}

      {hardest && hardest.diff < 0 && (
        <p className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-base text-amber-200">
          <AlertTriangle className="w-5 h-5 flex-shrink-0 mt-0.5" />
          {t('whatif.hardest', { name: name(hardest.k), amount: money(-hardest.diff), n: years })}
        </p>
      )}

      {!data && !error && <PageLoader />}

      {data && (
        <div className="space-y-3">
          {keys.map((key) => {
            const ys = results.get(key);
            if (!ys) return null;
            const sum = total(ys);
            const diff = sum - normalTotal;
            const low = ys.reduce<ScenarioYear | null>(
              (l, y) => (y.lowestBalance != null && (l == null || y.lowestBalance < l.lowestBalance!) ? y : l), null);
            const worst = ys.reduce((w, y) => (y.profit < w.profit ? y : w), ys[0]);
            const editable = key === 'drought' || key === 'fmd' || key === 'priceDown' || key === 'priceUp';
            return (
              <div key={key} className={cn('bg-stone-900 border rounded-xl p-4 sm:p-5',
                key === 'normal' ? 'border-amber-500/40' : 'border-stone-800')}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-white text-lg font-semibold">{name(key)}</h3>
                    <p className="text-stone-300 text-sm mt-0.5">{what(key)}</p>
                  </div>
                  {editable && (
                    <button
                      type="button"
                      onClick={() => setOpen(open === key ? null : key)}
                      aria-expanded={open === key}
                      className="inline-flex items-center gap-1 flex-shrink-0 text-amber-400 hover:text-amber-300 text-sm font-medium px-2 py-1.5 rounded-lg hover:bg-stone-800"
                    >
                      {open === key ? t('whatif.done') : t('whatif.change')}
                      {open === key ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </button>
                  )}
                </div>

                {open === key && (
                  <ScenarioSettings
                    scenario={key}
                    settings={draft}
                    years={forecastYears}
                    onChange={setDraft}
                  />
                )}

                <div className="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="text-stone-300 text-sm">
                    {t(sum >= 0 ? 'whatif.profitOver' : 'whatif.lossOver', { n: years })}
                  </span>
                  <span className={cn('text-2xl font-semibold tabular-nums', sum >= 0 ? 'text-emerald-400' : 'text-red-400')}>
                    {money(Math.abs(sum))}
                  </span>
                  {key !== 'normal' && (
                    <span className={cn('text-sm font-medium', diff < 0 ? 'text-red-300' : diff > 0 ? 'text-emerald-300' : 'text-stone-300')}>
                      {Math.round(diff) === 0
                        ? t('whatif.same')
                        : t(diff < 0 ? 'whatif.less' : 'whatif.more', { amount: money(Math.abs(diff)) })}
                    </span>
                  )}
                </div>
                <div className="mt-2 h-2.5 rounded-full bg-stone-800 overflow-hidden" aria-hidden>
                  <div
                    className={cn('h-full rounded-full', sum >= 0 ? 'bg-emerald-500/70' : 'bg-red-500/70')}
                    style={{ width: `${(Math.abs(sum) / maxAbs) * 100}%` }}
                  />
                </div>

                <p className="text-stone-300 text-sm mt-3 mb-1.5">{t('whatif.eachYear')}</p>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {ys.map((y) => (
                    <div key={y.year} className={cn('rounded-lg px-3 py-2 bg-stone-800/60',
                      key !== 'normal' && y.year === worst.year && y.profit < (normalByYear.get(y.year) ?? Infinity) && 'ring-1 ring-red-500/50')}>
                      <span className="block text-stone-400 text-xs">{y.year}</span>
                      <span className={cn('block text-sm font-medium tabular-nums', y.profit >= 0 ? 'text-emerald-300' : 'text-red-300')}>
                        {money(y.profit)}
                      </span>
                    </div>
                  ))}
                </div>

                {low && low.lowestBalance != null && low.lowestMonth != null && (
                  low.lowestBalance < 0 ? (
                    <p className="flex items-start gap-2 text-sm text-red-300 mt-3">
                      <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                      {t('whatif.overdraft', { amount: money(-low.lowestBalance), month: monthName(t, low.lowestMonth), year: low.year })}
                    </p>
                  ) : (
                    <p className="text-sm text-stone-300 mt-3">
                      {t('whatif.lowestBank', { amount: money(low.lowestBalance), month: monthName(t, low.lowestMonth), year: low.year })}
                    </p>
                  )
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Settings for one scenario ────────────────────────────────────────────────

function ScenarioSettings({
  scenario, settings, years, onChange,
}: {
  scenario: Key;
  settings: Settings;
  years: number[];
  onChange: (s: Settings) => void;
}) {
  const t = useT();

  const yearSelect = (value: number, set: (y: number) => void) => (
    <select
      value={value}
      onChange={(e) => set(Number(e.target.value))}
      className="bg-stone-900 border border-stone-600 text-white text-base rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
    >
      {years.map((y) => <option key={y} value={y}>{y}</option>)}
    </select>
  );

  if (scenario === 'drought') {
    const d = settings.drought;
    const set = (patch: Partial<DroughtSettings>) => onChange({ ...settings, drought: { ...d, ...patch } });
    return (
      <SettingsGrid>
        <Field label={t('whatif.set.year')}>{yearSelect(d.year, (year) => set({ year }))}</Field>
        <PctField label={t('whatif.set.weaning')} value={d.weaningDropPct} max={100} onChange={(v) => set({ weaningDropPct: v })} />
        <PctField label={t('whatif.set.feed')} value={d.feedIncreasePct} max={500} onChange={(v) => set({ feedIncreasePct: v })} />
        <PctField label={t('whatif.set.cull')} value={d.extraCullPct} max={100} onChange={(v) => set({ extraCullPct: v })} />
        <PctField label={t('whatif.set.priceDrop')} value={d.priceDropPct} max={90} onChange={(v) => set({ priceDropPct: v })} />
      </SettingsGrid>
    );
  }

  if (scenario === 'fmd') {
    const f = settings.fmd;
    const set = (patch: Partial<StandstillSettings>) => onChange({ ...settings, fmd: { ...f, ...patch } });
    return (
      <>
        <SettingsGrid>
          <Field label={t('whatif.set.startMonth')}>
            <div className="flex gap-2">
              <select
                value={f.startMonth}
                onChange={(e) => set({ startMonth: Number(e.target.value) })}
                className="bg-stone-900 border border-stone-600 text-white text-base rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
              >
                {MONTHS.map((m) => <option key={m} value={m}>{monthName(t, m)}</option>)}
              </select>
              {yearSelect(f.year, (year) => set({ year }))}
            </div>
          </Field>
          <Field label={t('whatif.set.months')}>
            <select
              value={f.months}
              onChange={(e) => set({ months: Number(e.target.value) })}
              className="bg-stone-900 border border-stone-600 text-white text-base rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
            >
              {MONTHS.map((m) => <option key={m} value={m}>{t('costs.months', { n: m })}</option>)}
            </select>
          </Field>
          <PctField label={t('whatif.set.priceAfter')} value={f.priceDropPct} max={90} onChange={(v) => set({ priceDropPct: v })} />
          <PctField label={t('whatif.set.feed')} value={f.feedIncreasePct} max={500} onChange={(v) => set({ feedIncreasePct: v })} />
        </SettingsGrid>
        <p className="text-stone-400 text-sm mt-2">{t('whatif.fmd.note')}</p>
      </>
    );
  }

  const key = scenario === 'priceDown' ? 'priceDown' : 'priceUp';
  return (
    <SettingsGrid>
      <PctField
        label={t(key === 'priceDown' ? 'whatif.set.priceDown' : 'whatif.set.priceUp')}
        value={settings[key]}
        max={key === 'priceDown' ? 90 : 200}
        onChange={(v) => onChange({ ...settings, [key]: v })}
      />
    </SettingsGrid>
  );
}

function SettingsGrid({ children }: { children: React.ReactNode }) {
  return <div className="mt-3 grid sm:grid-cols-2 gap-3 rounded-lg bg-stone-800/50 p-3 sm:p-4">{children}</div>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-white text-sm font-medium mb-1.5">{label}</span>
      {children}
    </label>
  );
}

/** A percentage box; an empty box counts as 0, and values are kept within 0 and max */
function PctField({ label, value, max, onChange }: { label: string; value: number; max: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { if (Number(text || 0) !== value) setText(String(value)); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Field label={label}>
      <div className="flex items-center gap-2">
        <NumberInput
          value={text}
          onChange={(v) => {
            const n = Math.min(max, Number(v || 0));
            setText(Number(v || 0) > max ? String(max) : v);
            onChange(n);
          }}
          className="w-24"
        />
        <span className="text-stone-300">%</span>
      </div>
    </Field>
  );
}
