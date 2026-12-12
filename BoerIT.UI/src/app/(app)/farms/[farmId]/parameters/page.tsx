'use client';

/**
 * Farm setup — a step-by-step wizard written for people who rarely use web apps.
 *
 *  - Every step asks plain questions with a hint under each box.
 *  - Changes save automatically a moment after typing (with a visible
 *    "Saving… / All changes saved" status), so nothing is lost by leaving.
 *  - The herd step lists every animal type with its own "How many?" box —
 *    no dropdowns or re-used forms.
 *  - The Cattle / Sheep steps only appear for the animals the farm keeps.
 *  - Calculated values (price per animal, culls and replacements, yearly and
 *    per-LSU costs) are shown live beside the inputs.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import useSWR from 'swr';
import { toast } from 'sonner';
import { Loader2, Check, ArrowLeft, ArrowRight, Calculator, CloudCheck, Info } from 'lucide-react';

import { parametersApi } from '@/lib/api/parameters';
import { DEFAULT_PARAMETERS, PARAMETER_DEFS, CATTLE_CATEGORIES, SHEEP_CATEGORIES, YEARLY_COST_KEYS, LABOUR_ON_COST_PCT } from '@/constants/livestock';
import { useT, type TFunction } from '@/components/PreferencesProvider';
import type { MessageKey } from '@/lib/i18n';
import { ApiError } from '@/lib/api/client';
import { PageLoader } from '@/components/ui/Feedback';
import { NumberInput } from '@/components/ui/NumberInput';
import { useFarmCurrency } from '@/store/farmStore';
import { deriveValues, herdFlow, herdLsu, type DerivedValues, type HerdFlowResult, type PeriodCostResult } from '@/lib/calculations';
import { cn, currencySymbol, formatCurrency, formatNumber } from '@/lib/utils';
import type { Currency } from '@/types/farm';
import type { FarmParameter, LivestockCategory, LivestockGroup } from '@/types/parameters';

type Species = 'cattle' | 'sheep';
type StepId = 'herd' | 'cattle' | 'sheep' | 'costs' | 'more' | 'review';

const stepLabel = (t: TFunction, id: StepId) => t(`wizard.step.${id}` as MessageKey);
const paramLabel = (t: TFunction, key: string) => t(`param.${key}.label` as MessageKey);
const paramHint = (t: TFunction, key: string) => t(`param.${key}.hint` as MessageKey);
const categoryLabel = (t: TFunction, category: string) => t(`cat.${category}` as MessageKey);
const speciesLabel = (t: TFunction, species: Species) => t(`species.${species}`);

const SPECIES_CATEGORIES = { cattle: CATTLE_CATEGORIES, sheep: SHEEP_CATEGORIES } as const;
const herdKey = (species: Species, category: string) => `${species}_${category}`;

const AUTOSAVE_DELAY_MS = 800;

export default function FarmSetupPage() {
  const { farmId } = useParams<{ farmId: string }>();
  const router = useRouter();
  const currency = useFarmCurrency();
  const t = useT();

  const { data: parameters = [], isLoading: paramsLoading, mutate: mutateParams } =
    useSWR<FarmParameter[]>(`params-${farmId}`, () => parametersApi.list(farmId));
  const { data: livestock = [], isLoading: livestockLoading, mutate: mutateLivestock } =
    useSWR<LivestockGroup[]>(`livestock-${farmId}`, () => parametersApi.listLivestock(farmId));

  // ── Local state ────────────────────────────────────────────────────────────
  const [stepId, setStepId] = useState<StepId>('herd');
  const [paramEdits, setParamEdits] = useState<Record<string, string>>({});
  const [herdCounts, setHerdCounts] = useState<Record<string, string>>({});
  const [species, setSpecies] = useState<Record<Species, boolean>>({ cattle: false, sheep: false });
  const [herdDirty, setHerdDirty] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [finishing, setFinishing] = useState(false);
  const initialised = useRef(false);
  // Bumped on every herd edit, so a save only clears "unsaved" if nothing changed meanwhile
  const herdVersion = useRef(0);
  // Saves run one at a time; a new save waits for the one in flight
  const inFlight = useRef<Promise<boolean> | null>(null);

  // Seed the herd form once from the saved herd
  useEffect(() => {
    if (initialised.current || livestockLoading) return;
    initialised.current = true;
    const counts: Record<string, string> = {};
    for (const g of livestock) counts[herdKey(g.species, g.category)] = String(g.currentCount);
    setHerdCounts(counts);
    setSpecies({
      cattle: livestock.some((g) => g.species === 'cattle'),
      sheep: livestock.some((g) => g.species === 'sheep'),
    });
  }, [livestock, livestockLoading]);

  const values = useMemo(() => {
    const merged: Record<string, string> = {};
    for (const def of DEFAULT_PARAMETERS) {
      merged[def.parameterKey] =
        parameters.find((p) => p.parameterKey === def.parameterKey)?.parameterValue ?? def.parameterValue;
    }
    return { ...merged, ...paramEdits };
  }, [parameters, paramEdits]);

  const headCount = (Object.keys(species) as Species[])
    .filter((s) => species[s])
    .flatMap((s) => SPECIES_CATEGORIES[s].map((c) => parseInt(herdCounts[herdKey(s, c.value)] || '0', 10)))
    .reduce((a, b) => a + b, 0);
  const count = (s: Species, c: string) => (species[s] ? parseInt(herdCounts[herdKey(s, c)] || '0', 10) : 0);
  const lsu = herdLsu(Object.fromEntries(
    (['cattle', 'sheep'] as Species[]).flatMap((s) => SPECIES_CATEGORIES[s].map((c) => [herdKey(s, c.value), count(s, c.value)])),
  ));
  const derived = deriveValues(values, lsu);
  const calves = herdFlow(values, 'cattle', count('cattle', 'cow'), count('cattle', 'bull'), count('cattle', 'tolly'));
  const lambs = herdFlow(values, 'sheep', count('sheep', 'ewe'), count('sheep', 'ram'), count('sheep', 'lamb'));

  // Only show the steps that apply to this farm
  const steps: StepId[] = [
    'herd',
    ...(species.cattle || !species.sheep ? (['cattle'] as const) : []),
    ...(species.sheep || !species.cattle ? (['sheep'] as const) : []),
    'costs',
    'more',
    'review',
  ];
  const stepIndex = Math.max(0, steps.indexOf(stepId));

  // ── Saving ─────────────────────────────────────────────────────────────────
  const saveParams = useCallback(async (edits: Record<string, string>) => {
    if (Object.keys(edits).length === 0) return;
    const payload = DEFAULT_PARAMETERS.map((def) => ({
      parameterKey: def.parameterKey,
      parameterValue: (edits[def.parameterKey] ?? values[def.parameterKey]) || '0',
      unit: def.unit.replace('{cur}', currency),
      category: def.category,
    }));
    await parametersApi.upsert(farmId, { parameters: payload });
    await mutateParams();
    setParamEdits((prev) => {
      // Keep any edits typed while this save was in flight
      const next = { ...prev };
      for (const [k, v] of Object.entries(edits)) if (next[k] === v) delete next[k];
      return next;
    });
  }, [farmId, currency, values, mutateParams]);

  const saveHerd = useCallback(async () => {
    const version = herdVersion.current;
    const calls: Promise<unknown>[] = [];
    for (const s of ['cattle', 'sheep'] as Species[]) {
      for (const c of SPECIES_CATEGORIES[s]) {
        const existing = livestock.find((g) => g.species === s && g.category === c.value);
        const count = species[s] ? parseInt(herdCounts[herdKey(s, c.value)] || '0', 10) : 0;
        if (count > 0 && existing?.currentCount !== count) {
          calls.push(parametersApi.upsertLivestock(farmId, {
            species: s,
            category: c.value as LivestockCategory,
            currentCount: count,
            targetCount: existing?.targetCount,
          }));
        } else if (count === 0 && existing) {
          calls.push(parametersApi.deleteLivestock(farmId, existing.id).catch((err) => {
            if (!(err instanceof ApiError && err.status === 404)) throw err; // already removed
          }));
        }
      }
    }
    await Promise.all(calls);
    await mutateLivestock();
    if (herdVersion.current === version) setHerdDirty(false);
  }, [farmId, herdCounts, livestock, species, mutateLivestock]);

  // Always read the newest state, even from a save that waited for an earlier one
  const latest = useRef({ saveParams, saveHerd, paramEdits, herdDirty, saveFailedText: '' });
  latest.current = { saveParams, saveHerd, paramEdits, herdDirty, saveFailedText: t('wizard.saveFailed') };

  const saveAll = useCallback(async (): Promise<boolean> => {
    if (inFlight.current) await inFlight.current;
    const run = (async () => {
      const { saveParams: sp, saveHerd: sh, paramEdits: edits, herdDirty: dirty } = latest.current;
      setSaveState('saving');
      try {
        await Promise.all([sp(edits), dirty ? sh() : Promise.resolve()]);
        setSaveState('saved');
        return true;
      } catch {
        setSaveState('error');
        toast.error(latest.current.saveFailedText);
        return false;
      }
    })();
    inFlight.current = run;
    try {
      return await run;
    } finally {
      if (inFlight.current === run) inFlight.current = null;
    }
  }, []);

  // Autosave shortly after the user stops typing
  const hasUnsaved = Object.keys(paramEdits).length > 0 || herdDirty;
  useEffect(() => {
    if (!hasUnsaved) return;
    const timer = setTimeout(saveAll, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
    // saveState is a dependency so that edits made during a save get their own save afterwards
  }, [hasUnsaved, paramEdits, herdCounts, species, saveState, saveAll]);

  // Warn before closing the tab with unsaved changes
  useEffect(() => {
    if (!hasUnsaved) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsaved]);

  function setValue(key: string, value: string) {
    setParamEdits((prev) => ({ ...prev, [key]: value }));
  }
  function setCount(key: string, value: string) {
    setHerdCounts((prev) => ({ ...prev, [key]: value }));
    herdVersion.current++;
    setHerdDirty(true);
  }
  function toggleSpecies(s: Species) {
    setSpecies((prev) => ({ ...prev, [s]: !prev[s] }));
    herdVersion.current++;
    setHerdDirty(true);
  }

  async function goTo(target: StepId) {
    if (hasUnsaved && !(await saveAll())) return;
    setStepId(target);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function finish() {
    setFinishing(true);
    if (hasUnsaved && !(await saveAll())) { setFinishing(false); return; }
    router.push(`/farms/${farmId}/forecast?new=1`);
  }

  if (paramsLoading || livestockLoading) return <PageLoader />;

  const isLast = stepIndex === steps.length - 1;
  const nextStep = steps[stepIndex + 1];
  const herdMissing = stepId === 'herd' && headCount === 0;

  return (
    <div className="space-y-5">
      <Stepper steps={steps} current={stepIndex} onSelect={goTo} />

      <div className="bg-stone-900/40 border border-stone-800 rounded-xl p-4 sm:p-6">
        {stepId === 'herd' && (
          <HerdStep
            species={species}
            onToggleSpecies={toggleSpecies}
            counts={herdCounts}
            onCount={setCount}
            headCount={headCount}
          />
        )}

        {stepId === 'cattle' && (
          <ProductionStep
            title={t('species.cattle')}
            description={t('cattle.description')}
            sections={[
              { title: t('cattle.sectionCalves'), fields: ['cattle_calving_rate_pct', 'cattle_calf_mortality_pct', 'cattle_calves_sold_pct', 'cattle_tolly_sale_weight_kg', 'cattle_tolly_price_per_kg'] },
              { title: t('cattle.sectionCows'), fields: ['cattle_cow_mortality_pct', 'cattle_cow_cull_pct', 'cattle_cull_cow_weight_kg', 'cattle_cull_cow_price_per_kg', 'cattle_bull_price', 'cattle_bull_years'] },
            ]}
            values={values}
            onChange={setValue}
            currency={currency}
            calculated={productionPanel(t, currency, {
              kind: 'cattle',
              flow: calves,
              breeders: count('cattle', 'cow'),
              sires: count('cattle', 'bull'),
              youngOnHand: count('cattle', 'tolly'),
              weightKg: +values.cattle_tolly_sale_weight_kg || 0,
              pricePerKg: +values.cattle_tolly_price_per_kg || 0,
            })}
          />
        )}

        {stepId === 'sheep' && (
          <ProductionStep
            title={t('species.sheep')}
            description={t('sheep.description')}
            sections={[
              { title: t('sheep.sectionLambs'), fields: ['sheep_lambing_rate_pct', 'sheep_lamb_mortality_pct', 'sheep_lambs_sold_pct', 'sheep_lamb_sale_weight_kg', 'sheep_lamb_price_per_kg'] },
              { title: t('sheep.sectionEwes'), fields: ['sheep_ewe_mortality_pct', 'sheep_ewe_cull_pct', 'sheep_cull_ewe_weight_kg', 'sheep_cull_ewe_price_per_kg', 'sheep_ram_price', 'sheep_ram_years'] },
            ]}
            values={values}
            onChange={setValue}
            currency={currency}
            calculated={productionPanel(t, currency, {
              kind: 'sheep',
              flow: lambs,
              breeders: count('sheep', 'ewe'),
              sires: count('sheep', 'ram'),
              youngOnHand: count('sheep', 'lamb'),
              weightKg: +values.sheep_lamb_sale_weight_kg || 0,
              pricePerKg: +values.sheep_lamb_price_per_kg || 0,
            })}
          />
        )}

        {stepId === 'costs' && (
          <CostsStep values={values} onChange={setValue} derived={derived} currency={currency} />
        )}

        {stepId === 'more' && (
          <MoreCostsStep values={values} onChange={setValue} derived={derived} species={species} currency={currency} />
        )}

        {stepId === 'review' && (
          <ReviewStep
            values={values}
            derived={derived}
            calves={calves}
            lambs={lambs}
            headCount={headCount}
            herdCounts={herdCounts}
            species={species}
            currency={currency}
            onEdit={goTo}
          />
        )}
      </div>

      {/* Navigation */}
      <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-4">
          {stepIndex > 0 && (
            <button
              onClick={() => goTo(steps[stepIndex - 1])}
              className="inline-flex items-center gap-2 px-4 py-3 rounded-lg text-base text-stone-300 hover:text-white hover:bg-stone-800 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              {t('common.back')}
            </button>
          )}
          <SaveStatus state={saveState} unsaved={hasUnsaved} />
        </div>
        <div className="flex flex-col items-stretch sm:items-end gap-1.5">
          <button
            onClick={isLast ? finish : () => goTo(nextStep)}
            disabled={finishing || herdMissing}
            className="inline-flex items-center justify-center gap-2 bg-amber-500 hover:bg-amber-600 disabled:opacity-40 disabled:cursor-not-allowed text-ink font-semibold px-6 py-3 rounded-lg text-base transition-colors"
          >
            {finishing && <Loader2 className="w-4 h-4 animate-spin" />}
            {isLast ? t('wizard.finish') : t('wizard.next', { step: stepLabel(t, nextStep) })}
            {!finishing && <ArrowRight className="w-4 h-4" />}
          </button>
          {herdMissing && (
            <p className="text-sm text-stone-400">{t('wizard.herdMissing')}</p>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Stepper & save status ────────────────────────────────────────────────────

function Stepper({ steps, current, onSelect }: { steps: StepId[]; current: number; onSelect: (s: StepId) => void }) {
  const t = useT();
  return (
    <div>
      <p className="text-sm text-stone-400 mb-2">
        {t('wizard.stepOf', { n: current + 1, total: steps.length })}{' '}
        <span className="text-white font-medium">{stepLabel(t, steps[current])}</span>
      </p>
      <ol className="flex items-center gap-1 sm:gap-2 overflow-x-auto pb-1">
        {steps.map((id, i) => {
          const done = i < current;
          const active = i === current;
          return (
            <li key={id} className="flex items-center gap-1 sm:gap-2 flex-shrink-0">
              {i > 0 && <span className={cn('h-px w-3 sm:w-8', done || active ? 'bg-amber-500/60' : 'bg-stone-700')} />}
              <button
                onClick={() => onSelect(id)}
                aria-current={active ? 'step' : undefined}
                className={cn(
                  'inline-flex items-center gap-2 rounded-full pl-1.5 pr-3 py-1.5 text-sm font-medium border transition-colors',
                  active && 'border-amber-500/60 bg-amber-500/10 text-amber-300',
                  done && 'border-stone-700 text-stone-200 hover:border-stone-500',
                  !active && !done && 'border-stone-800 text-stone-400 hover:text-stone-200',
                )}
              >
                <span className={cn(
                  'w-6 h-6 rounded-full flex items-center justify-center text-xs',
                  active ? 'bg-amber-500 text-ink' : done ? 'bg-stone-700 text-amber-400' : 'bg-stone-800',
                )}>
                  {done ? <Check className="w-3.5 h-3.5" /> : i + 1}
                </span>
                <span className={cn(!active && 'hidden sm:inline')}>{stepLabel(t, id)}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function SaveStatus({ state, unsaved }: { state: 'idle' | 'saving' | 'saved' | 'error'; unsaved: boolean }) {
  const t = useT();
  if (state === 'saving' || (unsaved && state !== 'error')) {
    return <span className="inline-flex items-center gap-1.5 text-sm text-stone-400"><Loader2 className="w-4 h-4 animate-spin" /> {t('wizard.saving')}</span>;
  }
  if (state === 'error') {
    return <span className="text-sm text-red-400">{t('wizard.saveError')}</span>;
  }
  if (state === 'saved') {
    return <span className="inline-flex items-center gap-1.5 text-sm text-emerald-400"><CloudCheck className="w-4 h-4" /> {t('wizard.saved')}</span>;
  }
  return <span className="text-sm text-stone-400">{t('wizard.autoSave')}</span>;
}

// ── Shared pieces ────────────────────────────────────────────────────────────

function unitLabel(t: TFunction, key: string, currency: Currency) {
  const unit: string = PARAMETER_DEFS[key]?.unit ?? '';
  const cur = currencySymbol(currency);
  switch (unit) {
    case '{cur} per kg': return t('unit.perKg', { cur });
    case '{cur} per month': return t('unit.perMonth', { cur });
    case '{cur} per year': return t('unit.perYear', { cur });
    case '{cur} per head': return t('unit.perHead', { cur });
    case '{cur}': return cur;
    case 'workers': return t('unit.workers');
    case 'years': return t('unit.years');
    case '% a year': return t('unit.pctYear');
    default: return unit;
  }
}

function StepHeader({ title, description }: { title: string; description: string }) {
  return (
    <div className="mb-6">
      <h2 className="text-white text-xl font-semibold">{title}</h2>
      <p className="text-stone-300 text-base mt-1">{description}</p>
    </div>
  );
}

/** One question: label + hint on the left, number box + unit on the right */
function Question({
  paramKey, values, onChange, currency,
}: { paramKey: string; values: Record<string, string>; onChange: (k: string, v: string) => void; currency: Currency }) {
  const t = useT();
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-6 py-3 border-b border-stone-800 last:border-0">
      <div className="min-w-0">
        <label htmlFor={paramKey} className="block text-base text-white font-medium">{paramLabel(t, paramKey)}</label>
        <p className="text-sm text-stone-400 mt-0.5">{paramHint(t, paramKey)}</p>
      </div>
      <div className="flex items-center gap-2 flex-shrink-0">
        <NumberInput
          id={paramKey}
          value={values[paramKey]}
          onChange={(v) => onChange(paramKey, v)}
          integer={paramKey === 'worker_count'}
          className="w-32"
        />
        <span className="text-sm text-stone-300 w-24">{unitLabel(t, paramKey, currency)}</span>
      </div>
    </div>
  );
}

interface CalculatedItem { label: string; value: string; detail?: string }

function CalculatedPanel({ items, note }: { items: CalculatedItem[]; note?: string }) {
  const t = useT();
  return (
    <div className="bg-amber-500/5 border border-amber-500/20 rounded-xl p-4 h-fit">
      <p className="flex items-center gap-2 text-sm font-medium text-amber-400 mb-3">
        <Calculator className="w-4 h-4" /> {t('wizard.workedOut')}
      </p>
      <dl className="space-y-3">
        {items.map((item) => (
          <div key={item.label}>
            <dt className="text-sm text-stone-300">{item.label}</dt>
            <dd className="text-white text-lg font-semibold">{item.value}</dd>
            {item.detail && <dd className="text-sm text-stone-400">{item.detail}</dd>}
          </div>
        ))}
      </dl>
      {note && <p className="text-sm text-stone-400 mt-3 pt-3 border-t border-amber-500/10">{note}</p>}
    </div>
  );
}

// ── Step: Your animals ───────────────────────────────────────────────────────

function HerdStep({
  species, onToggleSpecies, counts, onCount, headCount,
}: {
  species: Record<Species, boolean>;
  onToggleSpecies: (s: Species) => void;
  counts: Record<string, string>;
  onCount: (key: string, value: string) => void;
  headCount: number;
}) {
  const none = !species.cattle && !species.sheep;
  const t = useT();

  return (
    <div>
      <StepHeader title={t('wizard.step.herd')} description={t('herd.description')} />

      <p className="text-base text-white font-medium mb-3">{t('herd.which')}</p>
      <div className="grid grid-cols-2 gap-3 mb-6 max-w-md">
        {(['cattle', 'sheep'] as Species[]).map((s) => (
          <button
            key={s}
            type="button"
            role="checkbox"
            aria-checked={species[s]}
            onClick={() => onToggleSpecies(s)}
            className={cn(
              'flex items-center gap-3 rounded-xl border-2 px-4 py-4 text-left text-base font-semibold transition-colors',
              species[s]
                ? 'border-amber-500 bg-amber-500/10 text-white'
                : 'border-stone-700 text-stone-300 hover:border-stone-500',
            )}
          >
            <span className={cn(
              'w-6 h-6 rounded-md border-2 flex items-center justify-center flex-shrink-0',
              species[s] ? 'bg-amber-500 border-amber-500' : 'border-stone-500',
            )}>
              {species[s] && <Check className="w-4 h-4 text-ink" />}
            </span>
            {speciesLabel(t, s)}
          </button>
        ))}
      </div>

      {none ? (
        <p className="flex items-start gap-2 text-base text-stone-300 bg-stone-800/60 rounded-lg px-4 py-3">
          <Info className="w-5 h-5 text-amber-400 flex-shrink-0 mt-0.5" />
          {t('herd.tapToStart')}
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(['cattle', 'sheep'] as Species[]).filter((s) => species[s]).map((s) => {
            const subtotal = SPECIES_CATEGORIES[s].reduce((sum, c) => sum + parseInt(counts[herdKey(s, c.value)] || '0', 10), 0);
            return (
              <div key={s} className="bg-stone-900 border border-stone-800 rounded-xl p-4">
                <h3 className="text-lg text-white font-semibold mb-1">{speciesLabel(t, s)}</h3>
                <p className="text-sm text-stone-400 mb-2">{t('herd.howMany')}</p>
                {SPECIES_CATEGORIES[s].map((c) => {
                  const key = herdKey(s, c.value);
                  return (
                    <div key={key} className="flex items-center justify-between gap-4 py-2.5 border-b border-stone-800 last:border-0">
                      <label htmlFor={key} className="min-w-0">
                        <span className="block text-base text-white">{categoryLabel(t, c.value)}</span>
                        <span className="block text-sm text-stone-400">{t(`cat.${c.value}.hint` as MessageKey)}</span>
                      </label>
                      <NumberInput
                        id={key}
                        integer
                        placeholder="0"
                        value={counts[key] ?? ''}
                        onChange={(v) => onCount(key, v)}
                        className="w-28 flex-shrink-0"
                      />
                    </div>
                  );
                })}
                <p className="text-sm text-stone-300 mt-3 text-right">
                  {t('herd.speciesTotal', { species: speciesLabel(t, s) })} <span className="text-white font-semibold">{formatNumber(subtotal)}</span>
                </p>
              </div>
            );
          })}
        </div>
      )}

      {!none && (
        <p className="text-base text-stone-300 mt-5">
          {t('herd.total')} <span className="text-amber-400 text-xl font-semibold">{formatNumber(headCount)}</span>
        </p>
      )}
    </div>
  );
}

// ── Steps: Cattle / Sheep ────────────────────────────────────────────────────

function ProductionStep({
  title, description, sections, values, onChange, currency, calculated,
}: {
  title: string;
  description: string;
  sections: { title: string; fields: string[] }[];
  values: Record<string, string>;
  onChange: (k: string, v: string) => void;
  currency: Currency;
  calculated: CalculatedItem[];
}) {
  return (
    <div>
      <StepHeader title={title} description={description} />
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-6">
        <div className="space-y-6">
          {sections.map((section) => (
            <section key={section.title}>
              <h3 className="text-lg text-amber-300 font-semibold mb-1">{section.title}</h3>
              {section.fields.map((key) => (
                <Question key={key} paramKey={key} values={values} onChange={onChange} currency={currency} />
              ))}
            </section>
          ))}
        </div>
        <CalculatedPanel items={calculated} />
      </div>
    </div>
  );
}

/** The "Worked out for you" panel on the Cattle and Sheep steps */
function productionPanel(
  t: TFunction,
  currency: Currency,
  p: {
    kind: Species; flow: HerdFlowResult; breeders: number; sires: number; youngOnHand: number;
    weightKg: number; pricePerKg: number;
  },
): CalculatedItem[] {
  const money = (v: number, d = 0) => formatCurrency(v, currency, d);
  const k = p.kind;
  const items: CalculatedItem[] = [
    {
      label: t(`${k}.perYoung` as MessageKey),
      value: money(p.flow.youngPrice, 2),
      detail: t('calc.weightTimesPrice', { kg: formatNumber(p.weightKg), price: money(p.pricePerKg, 2) }),
    },
  ];

  if (p.breeders === 0) {
    items.push({ label: t(`${k}.youngPerYear` as MessageKey), value: '—', detail: t(`${k}.noBreeders` as MessageKey) });
  } else {
    items.push(
      {
        label: t(`${k}.youngPerYear` as MessageKey),
        value: formatNumber(p.flow.sold),
        detail: t(`${k}.youngDetail` as MessageKey, {
          breeders: formatNumber(p.breeders), alive: formatNumber(p.flow.alive), kept: formatNumber(p.flow.kept),
          sold: formatNumber(p.flow.sold), carried: formatNumber(p.flow.carried),
        }),
      },
      {
        label: t(`${k}.replaced` as MessageKey),
        value: formatNumber(p.flow.deaths + p.flow.culled),
        detail: t(`${k}.replacedDetail` as MessageKey, {
          deaths: formatNumber(p.flow.deaths), culled: formatNumber(p.flow.culled), price: money(p.flow.cullPrice),
        }),
      },
    );
  }

  if (p.sires > 0) {
    items.push({
      label: t(`${k}.siresBought` as MessageKey),
      value: formatNumber(p.flow.siresReplaced),
      detail: t(`${k}.siresDetail` as MessageKey, { n: formatNumber(p.sires), price: money(p.flow.oldSirePrice) }),
    });
  }

  items.push({
    label: t('calc.firstYearIncome'),
    value: money(p.flow.firstYearIncome),
    detail: t(`${k}.firstYearDetail` as MessageKey, {
      onHand: formatNumber(p.youngOnHand), sold: formatNumber(p.flow.sold), culled: formatNumber(p.flow.culled),
    }),
  });
  return items;
}

// ── Step: Costs ──────────────────────────────────────────────────────────────

function PeriodCostQuestion({
  prefix, values, onChange, currency, result,
}: {
  prefix: 'feed' | 'lick' | 'vet';
  values: Record<string, string>;
  onChange: (k: string, v: string) => void;
  currency: Currency;
  result: PeriodCostResult;
}) {
  const amountKey = `${prefix}_cost_amount`;
  const periodKey = `${prefix}_cost_period`;
  const t = useT();
  const label = paramLabel(t, amountKey);
  return (
    <div className="bg-stone-900 border border-stone-800 rounded-xl p-4">
      <label htmlFor={amountKey} className="block text-base text-white font-medium">{label}</label>
      <p className="text-sm text-stone-400 mt-0.5 mb-3">{paramHint(t, amountKey)}</p>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-base text-stone-300">{currencySymbol(currency)}</span>
        <NumberInput
          id={amountKey}
          value={values[amountKey]}
          onChange={(v) => onChange(amountKey, v)}
          className="w-36"
        />
        <div role="radiogroup" aria-label={t('costs.howOften', { label })} className="inline-flex rounded-lg border border-stone-600 overflow-hidden">
          {(['month', 'quarter'] as const).map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={values[periodKey] === p}
              onClick={() => onChange(periodKey, p)}
              className={cn(
                'px-3 py-2.5 text-sm font-medium transition-colors',
                values[periodKey] === p ? 'bg-amber-500 text-ink' : 'text-stone-300 hover:bg-stone-800',
              )}
            >
              {p === 'month' ? t('costs.perMonth') : t('costs.perQuarter')}
            </button>
          ))}
        </div>
      </div>

      <p className="text-sm text-stone-400 mt-3">
        {formatCurrency(result.amount, currency)} × {result.period === 'quarter' ? t('costs.fourQuarters') : t('costs.twelveMonths')} ={' '}
        <span className="text-white font-medium">{t('costs.aYear', { amount: formatCurrency(result.annual, currency) })}</span>
        {result.perLsuAnnual != null && (
          <> · <span className="text-amber-300 font-medium">{t('costs.perLsuYear', { amount: formatCurrency(result.perLsuAnnual, currency, 2) })}</span></>
        )}
      </p>
    </div>
  );
}

function CostsStep({
  values, onChange, derived, currency,
}: {
  values: Record<string, string>;
  onChange: (k: string, v: string) => void;
  derived: DerivedValues;
  currency: Currency;
}) {
  const t = useT();
  const perLsu = (v: number | null) => (v == null ? undefined : t('costs.perLsuYear', { amount: formatCurrency(v, currency, 2) }));
  const aYear = (v: number) => t('costs.aYear', { amount: formatCurrency(v, currency) });

  return (
    <div>
      <StepHeader title={t('wizard.step.costs')} description={t('costs.description')} />
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-6">
        <div className="space-y-3">
          <PeriodCostQuestion prefix="feed" values={values} onChange={onChange} currency={currency} result={derived.feed} />
          <PeriodCostQuestion prefix="lick" values={values} onChange={onChange} currency={currency} result={derived.lick} />
          <PeriodCostQuestion prefix="vet" values={values} onChange={onChange} currency={currency} result={derived.vet} />

          <div className="bg-stone-900 border border-stone-800 rounded-xl px-4 py-1">
            <Question paramKey="labour_cost_per_worker_monthly" values={values} onChange={onChange} currency={currency} />
            <Question paramKey="ration_per_worker_monthly" values={values} onChange={onChange} currency={currency} />
            <Question paramKey="worker_count" values={values} onChange={onChange} currency={currency} />
            <p className="text-sm text-stone-400 py-3">
              {t('costs.labourCalc', {
                monthly: formatCurrency(derived.labourMonthly, currency),
                ration: formatCurrency(derived.rationMonthly, currency),
                workers: formatNumber(derived.workers),
                pct: LABOUR_ON_COST_PCT,
              })}{' '}
              <span className="text-amber-300 font-medium">{aYear(derived.labourAnnualTotal)}</span>
            </p>
          </div>
        </div>

        <CalculatedPanel
          items={[
            { label: t('line.feed'), value: aYear(derived.feed.annual), detail: perLsu(derived.feed.perLsuAnnual) },
            { label: t('line.lick'), value: aYear(derived.lick.annual), detail: perLsu(derived.lick.perLsuAnnual) },
            { label: t('line.vet'), value: aYear(derived.vet.annual), detail: perLsu(derived.vet.perLsuAnnual) },
            { label: t('costs.workers'), value: aYear(derived.labourAnnualTotal), detail: t('costs.workersFixed') },
          ]}
          note={derived.lsu > 0
            ? t('costs.spreadOverLsu', { n: formatNumber(Math.round(derived.lsu * 10) / 10) })
            : t('costs.enterAnimals')}
        />
      </div>
    </div>
  );
}

// ── Step: Other costs ────────────────────────────────────────────────────────

function MoreCostsStep({
  values, onChange, derived, species, currency,
}: {
  values: Record<string, string>;
  onChange: (k: string, v: string) => void;
  derived: DerivedValues;
  species: Record<Species, boolean>;
  currency: Currency;
}) {
  const t = useT();
  const money = (v: number) => formatCurrency(v, currency);
  const aYear = (v: number) => t('costs.aYear', { amount: money(v) });
  const sellingPct = +values.selling_cost_pct || 0;
  const costInflation = +values.cost_inflation_pct || 0;
  const priceInflation = +values.price_inflation_pct || 0;
  const in5Years = (v: number, pct: number) => v * Math.pow(1 + pct / 100, 5);
  const showCattle = species.cattle || !species.sheep;
  const showSheep = species.sheep || !species.cattle;

  return (
    <div>
      <StepHeader title={t('wizard.step.more')} description={t('more.description')} />
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-6">
        <div className="space-y-6">
          <section>
            <h3 className="text-lg text-amber-300 font-semibold mb-1">{t('more.sectionRunning')}</h3>
            {YEARLY_COST_KEYS.map((k) => (
              <Question key={k} paramKey={`${k}_cost_annual`} values={values} onChange={onChange} currency={currency} />
            ))}
          </section>
          <section>
            <h3 className="text-lg text-amber-300 font-semibold mb-1">{t('more.sectionSelling')}</h3>
            <Question paramKey="selling_cost_pct" values={values} onChange={onChange} currency={currency} />
            {showCattle && <Question paramKey="cattle_transport_per_head" values={values} onChange={onChange} currency={currency} />}
            {showSheep && <Question paramKey="sheep_transport_per_head" values={values} onChange={onChange} currency={currency} />}
          </section>
          <section>
            <h3 className="text-lg text-amber-300 font-semibold mb-1">{t('more.sectionInflation')}</h3>
            <Question paramKey="price_inflation_pct" values={values} onChange={onChange} currency={currency} />
            <Question paramKey="cost_inflation_pct" values={values} onChange={onChange} currency={currency} />
          </section>
        </div>

        <CalculatedPanel
          items={[
            { label: t('more.runningTotal'), value: aYear(derived.yearlyTotal) },
            { label: t('costs.allCosts'), value: aYear(derived.totalAnnualCosts), detail: t('more.allCostsDetail') },
            {
              label: t('more.sellingExample', { amount: money(100000) }),
              value: money(100000 * sellingPct / 100),
              detail: t('more.sellingExampleDetail', { pct: formatNumber(sellingPct) }),
            },
            {
              label: t('more.inflationExample'),
              value: money(in5Years(derived.totalAnnualCosts, costInflation)),
              detail: t('more.inflationExampleDetail', {
                now: money(derived.totalAnnualCosts),
                base: money(100),
                price: money(in5Years(100, priceInflation)),
              }),
            },
          ]}
        />
      </div>
    </div>
  );
}

// ── Step: Check & finish ─────────────────────────────────────────────────────

function ReviewStep({
  values, derived, calves, lambs, headCount, herdCounts, species, currency, onEdit,
}: {
  values: Record<string, string>;
  derived: DerivedValues;
  calves: HerdFlowResult;
  lambs: HerdFlowResult;
  headCount: number;
  herdCounts: Record<string, string>;
  species: Record<Species, boolean>;
  currency: Currency;
  onEdit: (s: StepId) => void;
}) {
  const t = useT();
  const money = (v: number, d = 0) => formatCurrency(v, currency, d);
  const perLsu = (v: number | null) => (v == null ? '—' : money(v, 2));
  const perPeriod = (r: PeriodCostResult) =>
    t(r.period === 'quarter' ? 'review.perQuarter' : 'review.perMonth', { amount: money(r.amount) });

  const herdRows: [string, string][] = (['cattle', 'sheep'] as Species[])
    .filter((s) => species[s])
    .flatMap((s) => SPECIES_CATEGORIES[s]
      .map((c) => [categoryLabel(t, c.value), parseInt(herdCounts[herdKey(s, c.value)] || '0', 10)] as const)
      .filter(([, n]) => n > 0)
      .map(([label, n]) => [label, formatNumber(n)] as [string, string]));

  type Row = [string, string, boolean?];
  const sections: { title: string; step: StepId; rows: Row[] }[] = [
    {
      title: t('wizard.step.herd'), step: 'herd', rows: [
        ...herdRows,
        [t('review.totalAnimals'), formatNumber(headCount), true],
        [t('review.lsu'), formatNumber(Math.round(derived.lsu * 10) / 10)],
      ],
    },
    ...(species.cattle || !species.sheep ? [{
      title: t('species.cattle'), step: 'cattle' as StepId, rows: [
        [paramLabel(t, 'cattle_calving_rate_pct'), `${values.cattle_calving_rate_pct}%`],
        [paramLabel(t, 'cattle_calf_mortality_pct'), `${values.cattle_calf_mortality_pct}%`],
        [t('review.calvesSold'), `${values.cattle_calves_sold_pct}%`],
        [t('review.tollyWeight'), `${values.cattle_tolly_sale_weight_kg} kg`],
        [t('review.pricePerKg'), money(+values.cattle_tolly_price_per_kg || 0, 2)],
        [paramLabel(t, 'cattle_cow_mortality_pct'), `${values.cattle_cow_mortality_pct}%`],
        [paramLabel(t, 'cattle_cow_cull_pct'), `${values.cattle_cow_cull_pct}%`],
        [t('review.cullPrice'), money(calves.cullPrice)],
        [paramLabel(t, 'cattle_bull_price'), money(+values.cattle_bull_price || 0)],
        [t('cattle.perYoung'), money(calves.youngPrice, 2), true],
      ] as Row[],
    }] : []),
    ...(species.sheep || !species.cattle ? [{
      title: t('species.sheep'), step: 'sheep' as StepId, rows: [
        [paramLabel(t, 'sheep_lambing_rate_pct'), `${values.sheep_lambing_rate_pct}%`],
        [paramLabel(t, 'sheep_lamb_mortality_pct'), `${values.sheep_lamb_mortality_pct}%`],
        [t('review.lambsSold'), `${values.sheep_lambs_sold_pct}%`],
        [t('review.lambWeight'), `${values.sheep_lamb_sale_weight_kg} kg`],
        [t('review.pricePerKg'), money(+values.sheep_lamb_price_per_kg || 0, 2)],
        [paramLabel(t, 'sheep_ewe_mortality_pct'), `${values.sheep_ewe_mortality_pct}%`],
        [paramLabel(t, 'sheep_ewe_cull_pct'), `${values.sheep_ewe_cull_pct}%`],
        [t('review.cullPrice'), money(lambs.cullPrice)],
        [paramLabel(t, 'sheep_ram_price'), money(+values.sheep_ram_price || 0)],
        [t('sheep.perYoung'), money(lambs.youngPrice, 2), true],
      ] as Row[],
    }] : []),
    {
      title: t('more.sectionSelling'), step: 'more', rows: [
        [paramLabel(t, 'selling_cost_pct'), `${values.selling_cost_pct}%`],
        ...(species.cattle || !species.sheep ? [[paramLabel(t, 'cattle_transport_per_head'), money(+values.cattle_transport_per_head || 0)] as Row] : []),
        ...(species.sheep || !species.cattle ? [[paramLabel(t, 'sheep_transport_per_head'), money(+values.sheep_transport_per_head || 0)] as Row] : []),
        [paramLabel(t, 'price_inflation_pct'), `${values.price_inflation_pct}%`],
        [paramLabel(t, 'cost_inflation_pct'), `${values.cost_inflation_pct}%`],
      ],
    },
  ];

  const costRows: { label: string; input: string; annual: number; perLsu: number | null; step: StepId }[] = [
    { label: t('line.feed'), input: perPeriod(derived.feed), annual: derived.feed.annual, perLsu: derived.feed.perLsuAnnual, step: 'costs' },
    { label: t('line.lick'), input: perPeriod(derived.lick), annual: derived.lick.annual, perLsu: derived.lick.perLsuAnnual, step: 'costs' },
    { label: t('line.vet'), input: perPeriod(derived.vet), annual: derived.vet.annual, perLsu: derived.vet.perLsuAnnual, step: 'costs' },
    {
      label: t('costs.workers'),
      input: t('review.workersInput', { n: formatNumber(derived.workers), amount: money(derived.labourMonthly), ration: money(derived.rationMonthly) }),
      annual: derived.labourAnnualTotal,
      perLsu: derived.lsu > 0 ? derived.labourAnnualTotal / derived.lsu : null,
      step: 'costs',
    },
    ...YEARLY_COST_KEYS.map((k) => ({
      label: paramLabel(t, `${k}_cost_annual`),
      input: t('costs.aYear', { amount: money(derived.yearly[k]) }),
      annual: derived.yearly[k],
      perLsu: derived.lsu > 0 ? derived.yearly[k] / derived.lsu : null,
      step: 'more' as StepId,
    })),
  ];

  const EditLink = ({ step }: { step: StepId }) => (
    <button onClick={() => onEdit(step)} className="text-sm text-amber-400 hover:text-amber-300 underline underline-offset-2">
      {t('common.change')}
    </button>
  );

  return (
    <div>
      <StepHeader title={t('wizard.step.review')} description={t('review.description')} />

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        {sections.map((s) => (
          <div key={s.title} className="bg-stone-900 border border-stone-800 rounded-xl p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-semibold text-white">{s.title}</h3>
              <EditLink step={s.step} />
            </div>
            <dl className="space-y-1.5 text-base">
              {s.rows.map(([k, v, highlight]) => (
                <div key={k} className={cn('flex justify-between gap-3', highlight && 'pt-1.5 border-t border-stone-800')}>
                  <dt className={highlight ? 'text-amber-300' : 'text-stone-300'}>{k}</dt>
                  <dd className={cn('text-right', highlight ? 'text-amber-300 font-semibold' : 'text-white')}>{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>

      <div className="bg-stone-900 border border-stone-800 rounded-xl p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-base font-semibold text-white">{t('review.costsTitle')}</h3>
          <EditLink step="costs" />
        </div>
        {/* Phone: stacked cards. Wider screens: a table. */}
        <div className="sm:hidden space-y-3">
          {costRows.map((r) => (
            <div key={r.label} className="border-b border-stone-800 pb-3">
              <p className="text-white font-medium">{r.label}</p>
              <p className="text-sm text-stone-400">{t('review.youEntered', { input: r.input })}</p>
              <p className="text-sm text-stone-200">{t('costs.aYear', { amount: money(r.annual) })} · <span className="text-amber-300">{t('review.perLsu', { amount: perLsu(r.perLsu) })}</span></p>
            </div>
          ))}
          <p className="text-white font-semibold">{t('review.allCostsYear', { amount: money(derived.totalAnnualCosts) })}</p>
        </div>
        <table className="hidden sm:table w-full text-base">
          <thead>
            <tr className="text-sm text-stone-400 text-left">
              <th className="font-normal pb-2">{t('review.colCost')}</th>
              <th className="font-normal pb-2">{t('review.colEntered')}</th>
              <th className="font-normal pb-2 text-right">{t('review.colYear')}</th>
              <th className="font-normal pb-2 text-right">{t('review.colPerLsu')}</th>
            </tr>
          </thead>
          <tbody>
            {costRows.map((r) => (
              <tr key={r.label} className="border-t border-stone-800">
                <td className="py-2 text-white">{r.label}</td>
                <td className="py-2 text-stone-300">{r.input}</td>
                <td className="py-2 text-right text-white">{money(r.annual)}</td>
                <td className="py-2 text-right text-amber-300">{perLsu(r.perLsu)}</td>
              </tr>
            ))}
            <tr className="border-t border-stone-600 font-semibold">
              <td className="py-2 text-white" colSpan={2}>{t('costs.allCosts')}</td>
              <td className="py-2 text-right text-white">{money(derived.totalAnnualCosts)}</td>
              <td className="py-2 text-right text-amber-300">{perLsu(derived.totalPerLsuAnnual)}</td>
            </tr>
          </tbody>
        </table>
        <p className="text-sm text-stone-400 mt-3">
          {t('review.note')}
        </p>
      </div>
    </div>
  );
}
