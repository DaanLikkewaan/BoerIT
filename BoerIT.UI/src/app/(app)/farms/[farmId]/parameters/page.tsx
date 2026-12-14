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
 *  - Loans are kept as a list and saved as a whole, also automatically.
 *  - Calculated values are shown live beside the inputs. Cost totals are
 *    added up here; the herd flow and sales come from the server's forecast
 *    engine (POST /forecasts/preview), so they match the forecast exactly.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import useSWR from 'swr';
import { toast } from 'sonner';
import { Loader2, Check, ArrowLeft, ArrowRight, Calculator, CloudCheck, Info, Plus, Trash2, Sparkles, AlertTriangle, CheckCircle2 } from 'lucide-react';

import { parametersApi } from '@/lib/api/parameters';
import { forecastsApi } from '@/lib/api/forecasts';
import {
  DEFAULT_PARAMETERS, PARAMETER_DEFS, CATTLE_CATEGORIES, SHEEP_CATEGORIES, YEARLY_COST_KEYS, LABOUR_ON_COST_PCT,
  SALE_CLASSES, SALE_MONTHS, OX_WEIGHTS, DEFAULT_WEIGHTS_KG, KG_PER_LSU, optionalParameter, type SaleChannel,
} from '@/constants/livestock';
import { usePreferences, useT, type TFunction } from '@/components/PreferencesProvider';
import type { MessageKey } from '@/lib/i18n';
import { ApiError } from '@/lib/api/client';
import { PageLoader } from '@/components/ui/Feedback';
import { NumberInput } from '@/components/ui/NumberInput';
import { useFarmCurrency, useFarmStore } from '@/store/farmStore';
import { deriveValues, herdLsu, type DerivedValues, type PeriodCostResult } from '@/lib/calculations';
import { buildTemplate, FARM_SYSTEMS, REGION_HA_PER_LSU, REGIONS, type FarmSystem, type Region, type TemplateResult } from '@/lib/templates';
import { findMistakes, type Check as MistakeCheck } from '@/lib/checks';
import { cn, currencySymbol, formatCurrency, formatDate, formatNumber } from '@/lib/utils';
import type { Currency } from '@/types/farm';
import type { ForecastPreview, Loan, SaleTerms, SpeciesPreview } from '@/types/forecast';
import type { FarmParameter, LivestockCategory, LivestockGroup } from '@/types/parameters';

type Species = 'cattle' | 'sheep';
type StepId = 'herd' | 'land' | 'cattle' | 'sheep' | 'costs' | 'more' | 'money' | 'review';

const stepLabel = (t: TFunction, id: StepId) => t(`wizard.step.${id}` as MessageKey);
const paramLabel = (t: TFunction, key: string) => t(`param.${key}.label` as MessageKey);
const paramHint = (t: TFunction, key: string) => t(`param.${key}.hint` as MessageKey);
const categoryLabel = (t: TFunction, category: string) => t(`cat.${category}` as MessageKey);
const speciesLabel = (t: TFunction, species: Species) => t(`species.${species}`);
/** January … December; 0 is "spread over the year" */
const monthName = (t: TFunction, month: number) => t(`month.${month}` as MessageKey);

const SPECIES_CATEGORIES = { cattle: CATTLE_CATEGORIES, sheep: SHEEP_CATEGORIES } as const;
const herdKey = (species: Species, category: string) => `${species}_${category}`;

const AUTOSAVE_DELAY_MS = 800;
const PREVIEW_DELAY_MS = 400;

/**
 * Edit value meaning "remove this saved setting". Used for a farmer's own sale
 * price: removing it brings back the NAU market price.
 */
const CLEARED = '\u0000cleared';

const DEFAULT_KEYS = new Set<string>(DEFAULT_PARAMETERS.map((d) => d.parameterKey));

/** A loan as typed: the boxes hold text until it is saved */
interface LoanDraft { key: string; name: string; balance: string; interestRatePct: string; yearsLeft: string; paymentMonth: number }

let loanKeySeq = 0;
const newLoanKey = () => `loan-${++loanKeySeq}`;

const toDraft = (l: Loan): LoanDraft => ({
  key: newLoanKey(),
  name: l.name,
  balance: String(l.balance),
  interestRatePct: String(l.interestRatePct),
  yearsLeft: String(l.yearsLeft),
  paymentMonth: l.paymentMonth,
});

/** A loan as saved, kept within the limits the server accepts */
const toLoan = (d: LoanDraft): Loan => ({
  name: d.name.trim().slice(0, 100),
  balance: Math.min(Math.max(+d.balance || 0, 0), 10_000_000_000),
  interestRatePct: Math.min(Math.max(+d.interestRatePct || 0, 0), 50),
  yearsLeft: Math.min(Math.max(Math.round(+d.yearsLeft || 1), 1), 50),
  paymentMonth: d.paymentMonth,
});

/** Whole numbers as they are, fractions (bulls bought over their working life) to 2 decimals */
/** A typed number, or 0 when the box is empty or not a number */
const num = (v: string | undefined) => {
  const n = parseFloat(v ?? '');
  return Number.isFinite(n) ? n : 0;
};

const qty = (n: number) => (Number.isInteger(n) ? formatNumber(n) : n.toLocaleString('en-ZA', { maximumFractionDigits: 2 }));

/** The value after it has stopped changing for `delay` ms */
function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export default function FarmSetupPage() {
  const { farmId } = useParams<{ farmId: string }>();
  const router = useRouter();
  const currency = useFarmCurrency();
  const t = useT();

  const { data: parameters = [], isLoading: paramsLoading, mutate: mutateParams } =
    useSWR<FarmParameter[]>(`params-${farmId}`, () => parametersApi.list(farmId));
  const { data: livestock = [], isLoading: livestockLoading, mutate: mutateLivestock } =
    useSWR<LivestockGroup[]>(`livestock-${farmId}`, () => parametersApi.listLivestock(farmId));
  const { data: savedLoans, isLoading: loansLoading } =
    useSWR<Loan[]>(`loans-${farmId}`, () => parametersApi.listLoans(farmId));
  const landHectares = useFarmStore((s) => s.activeFarm?.landHectares ?? 0);

  // ── Local state ────────────────────────────────────────────────────────────
  const [stepId, setStepId] = useState<StepId>('herd');
  const [paramEdits, setParamEdits] = useState<Record<string, string>>({});
  const [herdCounts, setHerdCounts] = useState<Record<string, string>>({});
  const [species, setSpecies] = useState<Record<Species, boolean>>({ cattle: false, sheep: false });
  const [herdDirty, setHerdDirty] = useState(false);
  const [loans, setLoans] = useState<LoanDraft[]>([]);
  const [loansDirty, setLoansDirty] = useState(false);
  const loansReady = useRef(false);
  const loansVersion = useRef(0);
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

  // Seed the loans once from the saved ones
  useEffect(() => {
    if (loansReady.current || !savedLoans) return;
    loansReady.current = true;
    setLoans(savedLoans.map(toDraft));
  }, [savedLoans]);

  const values = useMemo(() => {
    const merged: Record<string, string> = {};
    for (const def of DEFAULT_PARAMETERS) merged[def.parameterKey] = def.parameterValue;
    for (const p of parameters) merged[p.parameterKey] = p.parameterValue;
    for (const [k, v] of Object.entries(paramEdits)) {
      if (v === CLEARED) delete merged[k];
      else merged[k] = v;
    }
    return merged;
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

  // ── Preview: the server's forecast engine on the values as typed ───────────
  const previewRequest = useMemo(() => JSON.stringify({
    years: 5,
    parameters: Object.fromEntries(Object.entries(paramEdits).map(([k, v]) => [k, v === CLEARED ? null : v])),
    herd: Object.fromEntries((['cattle', 'sheep'] as Species[]).flatMap((s) =>
      SPECIES_CATEGORIES[s].map((c) => [herdKey(s, c.value), species[s] ? parseInt(herdCounts[herdKey(s, c.value)] || '0', 10) : 0]))),
    // Until the saved loans have loaded, the server uses them itself
    loans: loansReady.current ? loans.map(toLoan) : undefined,
  }), [paramEdits, herdCounts, species, loans]);
  const debouncedRequest = useDebounced(previewRequest, PREVIEW_DELAY_MS);
  const wantsPreview = stepId !== 'herd' && stepId !== 'costs' && stepId !== 'more';
  const { data: preview, error: previewError, isValidating: previewLoading } = useSWR<ForecastPreview>(
    wantsPreview && !livestockLoading && initialised.current ? ['preview', farmId, debouncedRequest] : null,
    () => forecastsApi.preview(farmId, JSON.parse(debouncedRequest)),
    { keepPreviousData: true, revalidateOnFocus: false },
  );
  const previewBusy = previewLoading || previewRequest !== debouncedRequest;

  // Only show the steps that apply to this farm
  const steps: StepId[] = [
    'herd',
    'land',
    ...(species.cattle || !species.sheep ? (['cattle'] as const) : []),
    ...(species.sheep || !species.cattle ? (['sheep'] as const) : []),
    'costs',
    'more',
    'money',
    'review',
  ];
  const stepIndex = Math.max(0, steps.indexOf(stepId));

  // ── Saving ─────────────────────────────────────────────────────────────────
  const saveParams = useCallback(async (edits: Record<string, string>) => {
    if (Object.keys(edits).length === 0) return;
    const payload: FarmParameter[] = DEFAULT_PARAMETERS.map((def) => ({
      parameterKey: def.parameterKey,
      parameterValue: (edits[def.parameterKey] ?? values[def.parameterKey]) || '0',
      unit: def.unit.replace('{cur}', currency),
      category: def.category,
    }));
    // Settings only stored when the farmer enters them: their own sale prices, the grazing hectares
    const optional = Object.entries(edits).filter(([k, v]) => !DEFAULT_KEYS.has(k) && v !== CLEARED && v !== '');
    for (const [key, value] of optional) {
      const def = optionalParameter(key);
      payload.push({ parameterKey: key, parameterValue: value, unit: def.unit.replace('{cur}', currency), category: def.category });
    }
    const cleared = Object.entries(edits).filter(([k, v]) => !DEFAULT_KEYS.has(k) && (v === CLEARED || v === '')).map(([k]) => k);
    await Promise.all([
      parametersApi.upsert(farmId, { parameters: payload }),
      ...cleared.map((key) => parametersApi.delete(farmId, key).catch((err) => {
        if (!(err instanceof ApiError && err.status === 404)) throw err; // was never saved
      })),
    ]);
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

  const saveLoans = useCallback(async () => {
    const version = loansVersion.current;
    await parametersApi.replaceLoans(farmId, loans.map(toLoan));
    if (loansVersion.current === version) setLoansDirty(false);
  }, [farmId, loans]);

  // Always read the newest state, even from a save that waited for an earlier one
  const latest = useRef({ saveParams, saveHerd, saveLoans, paramEdits, herdDirty, loansDirty, saveFailedText: '' });
  latest.current = { saveParams, saveHerd, saveLoans, paramEdits, herdDirty, loansDirty, saveFailedText: t('wizard.saveFailed') };

  const saveAll = useCallback(async (): Promise<boolean> => {
    if (inFlight.current) await inFlight.current;
    const run = (async () => {
      const { saveParams: sp, saveHerd: sh, saveLoans: sl, paramEdits: edits, herdDirty: dirty, loansDirty: loansChanged } = latest.current;
      setSaveState('saving');
      try {
        await Promise.all([sp(edits), dirty ? sh() : Promise.resolve(), loansChanged ? sl() : Promise.resolve()]);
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
  const hasUnsaved = Object.keys(paramEdits).length > 0 || herdDirty || loansDirty;
  useEffect(() => {
    if (!hasUnsaved) return;
    const timer = setTimeout(saveAll, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
    // saveState is a dependency so that edits made during a save get their own save afterwards
  }, [hasUnsaved, paramEdits, herdCounts, species, loans, saveState, saveAll]);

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
  /** Fills the herd and settings from an example farm; the farmer then changes what they know */
  function applyTemplate(result: TemplateResult) {
    const counts: Record<string, string> = {};
    for (const s of ['cattle', 'sheep'] as Species[]) {
      for (const c of SPECIES_CATEGORIES[s]) {
        const n = result.herd[herdKey(s, c.value)] ?? 0;
        counts[herdKey(s, c.value)] = n > 0 ? String(n) : '';
      }
    }
    setHerdCounts(counts);
    setSpecies({
      cattle: Object.keys(result.herd).some((k) => k.startsWith('cattle_')),
      sheep: Object.keys(result.herd).some((k) => k.startsWith('sheep_')),
    });
    herdVersion.current++;
    setHerdDirty(true);
    setParamEdits((prev) => ({ ...prev, ...result.params }));
    toast.success(t('template.applied'));
  }

  function changeLoans(next: LoanDraft[]) {
    setLoans(next);
    loansVersion.current++;
    setLoansDirty(true);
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

  if (paramsLoading || livestockLoading || loansLoading) return <PageLoader />;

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
            grazingHa={num(values.grazing_ha) || landHectares}
            onTemplate={applyTemplate}
          />
        )}

        {stepId === 'land' && (
          <LandStep
            values={values}
            onChange={setValue}
            currency={currency}
            landHectares={landHectares}
            preview={preview}
            busy={previewBusy}
            failed={!!previewError && !preview}
            herdCounts={herdCounts}
            species={species}
          />
        )}

        {(stepId === 'cattle' || stepId === 'sheep') && (
          <SpeciesStep
            key={stepId}
            kind={stepId}
            values={values}
            onChange={setValue}
            currency={currency}
            preview={preview?.[stepId]}
            busy={previewBusy}
            failed={!!previewError && !preview}
          />
        )}

        {stepId === 'costs' && (
          <CostsStep values={values} onChange={setValue} derived={derived} currency={currency} />
        )}

        {stepId === 'more' && (
          <MoreCostsStep values={values} onChange={setValue} derived={derived} species={species} currency={currency} />
        )}

        {stepId === 'money' && (
          <MoneyStep
            values={values}
            onChange={setValue}
            currency={currency}
            loans={loans}
            onLoansChange={changeLoans}
            preview={preview}
            busy={previewBusy}
            failed={!!previewError && !preview}
          />
        )}

        {stepId === 'review' && (
          <ReviewStep
            values={values}
            derived={derived}
            preview={preview}
            headCount={headCount}
            herdCounts={herdCounts}
            species={species}
            currency={currency}
            loans={loans.map(toLoan)}
            landHectares={landHectares}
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
    case 'ha per LSU': return t('unit.haPerLsu');
    case 'ha': return t('unit.ha');
    default: return key === 'grazing_ha' ? t('unit.ha') : unit;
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

interface CalculatedItem { label: string; value: string; detail?: string; warning?: string }

function CalculatedPanel({ items, note, sticky }: { items: CalculatedItem[]; note?: string; sticky?: boolean }) {
  const t = useT();
  return (
    <div className={cn('bg-amber-500/5 border border-amber-500/20 rounded-xl p-4 h-fit', sticky && 'lg:sticky lg:top-4 lg:self-start')}>
      <p className="flex items-center gap-2 text-sm font-medium text-amber-400 mb-3">
        <Calculator className="w-4 h-4" /> {t('wizard.workedOut')}
      </p>
      <dl className="space-y-3">
        {items.map((item) => (
          <div key={item.label}>
            <dt className="text-sm text-stone-300">{item.label}</dt>
            <dd className="text-white text-lg font-semibold">{item.value}</dd>
            {item.detail && <dd className="text-sm text-stone-400 whitespace-pre-line">{item.detail}</dd>}
            {item.warning && <dd className="text-sm text-amber-300 mt-1">{item.warning}</dd>}
          </div>
        ))}
      </dl>
      {note && <p className="text-sm text-stone-400 mt-3 pt-3 border-t border-amber-500/10">{note}</p>}
    </div>
  );
}

/** A row of buttons where exactly one is chosen */
function Segmented<V extends string>({
  label, options, value, onChange,
}: { label: string; options: { value: V; label: string }[]; value: V; onChange: (v: V) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap rounded-lg border border-stone-600 overflow-hidden">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'px-3 py-2.5 text-sm font-medium transition-colors',
            value === o.value ? 'bg-amber-500 text-ink' : 'text-stone-300 hover:bg-stone-800',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A month picker; with `withSpread`, 0 means "spread over the year" */
function MonthSelect({
  value, onChange, withSpread, id,
}: { value: number; onChange: (m: number) => void; withSpread?: boolean; id?: string }) {
  const t = useT();
  const months = withSpread ? SALE_MONTHS : SALE_MONTHS.filter((m) => m > 0);
  return (
    <select
      id={id}
      value={String(value)}
      onChange={(e) => onChange(+e.target.value)}
      className="bg-stone-900 border border-stone-600 text-white text-base rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500"
    >
      {months.map((m) => <option key={m} value={String(m)}>{monthName(t, m)}</option>)}
    </select>
  );
}

// ── Step: Your animals ───────────────────────────────────────────────────────

function HerdStep({
  species, onToggleSpecies, counts, onCount, headCount, grazingHa, onTemplate,
}: {
  species: Record<Species, boolean>;
  onToggleSpecies: (s: Species) => void;
  counts: Record<string, string>;
  onCount: (key: string, value: string) => void;
  headCount: number;
  grazingHa: number;
  onTemplate: (result: TemplateResult) => void;
}) {
  const none = !species.cattle && !species.sheep;
  const t = useT();

  return (
    <div>
      <StepHeader title={t('wizard.step.herd')} description={t('herd.description')} />

      <TemplatePanel hasAnimals={headCount > 0} grazingHa={grazingHa} onApply={onTemplate} />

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

/**
 * "Start from a farm like mine": region, what the farm keeps and its hectares
 * fill in the herd and costs from the NAU example budgets. Open by itself on a
 * new farm; on a farm with animals it is a link, and asks before replacing them.
 */
function TemplatePanel({ hasAnimals, grazingHa, onApply }: {
  hasAnimals: boolean;
  grazingHa: number;
  onApply: (result: TemplateResult) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(!hasAnimals);
  const [region, setRegion] = useState<Region | null>(null);
  const [systems, setSystems] = useState<FarmSystem[]>([]);
  const [hectares, setHectares] = useState(grazingHa > 0 ? String(Math.round(grazingHa)) : '');
  const [confirming, setConfirming] = useState(false);

  const result = region ? buildTemplate(region, systems, num(hectares)) : null;

  function toggle(system: FarmSystem) {
    setConfirming(false);
    setSystems((prev) => {
      if (prev.includes(system)) return prev.filter((s) => s !== system);
      // One way of farming cattle at a time
      const others = system === 'lamb' ? prev : prev.filter((s) => s === 'lamb');
      return [...others, system];
    });
  }

  function apply() {
    if (!result) return;
    if (hasAnimals && !confirming) { setConfirming(true); return; }
    onApply(result);
    setConfirming(false);
    setOpen(false);
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-2 mb-6 text-amber-400 hover:text-amber-300 text-base font-medium underline underline-offset-2"
      >
        <Sparkles className="w-4 h-4" /> {t(hasAnimals ? 'template.startAgain' : 'template.open')}
      </button>
    );
  }

  const choice = (selected: boolean) => cn(
    'rounded-xl border-2 px-4 py-3 text-left transition-colors',
    selected ? 'border-amber-500 bg-amber-500/10' : 'border-stone-700 hover:border-stone-500',
  );
  const herdText = result
    ? [
        result.herd.cattle_cow ? t('template.cows', { n: formatNumber(result.herd.cattle_cow) }) : null,
        result.herd.sheep_ewe ? t('template.ewes', { n: formatNumber(result.herd.sheep_ewe) }) : null,
      ].filter(Boolean).join(t('template.and'))
    : '';

  return (
    <div className="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-lg text-white font-semibold">
            <Sparkles className="w-5 h-5 text-amber-400" /> {t('template.title')}
          </h3>
          <p className="text-stone-300 text-base mt-1">{t('template.intro')}</p>
        </div>
        {hasAnimals && (
          <button type="button" onClick={() => setOpen(false)} className="text-stone-300 hover:text-white text-sm px-2 py-1 rounded-lg hover:bg-stone-800">
            {t('template.close')}
          </button>
        )}
      </div>

      <p className="text-base text-white font-medium mt-5 mb-2">{t('template.where')}</p>
      <div className="grid sm:grid-cols-3 gap-2">
        {REGIONS.map((r) => (
          <button key={r} type="button" role="radio" aria-checked={region === r} onClick={() => { setRegion(r); setConfirming(false); }} className={choice(region === r)}>
            <span className="block text-base text-white font-semibold">{t(`template.region.${r}` as MessageKey)}</span>
            <span className="block text-sm text-stone-400">{t('template.regionHint', { n: REGION_HA_PER_LSU[r] })}</span>
          </button>
        ))}
      </div>

      <p className="text-base text-white font-medium mt-5 mb-2">{t('template.what')}</p>
      <div className="grid sm:grid-cols-3 gap-2">
        {FARM_SYSTEMS.map((s) => (
          <button key={s} type="button" role="checkbox" aria-checked={systems.includes(s)} onClick={() => toggle(s)} className={choice(systems.includes(s))}>
            <span className="block text-base text-white font-semibold">{t(`template.system.${s}` as MessageKey)}</span>
            <span className="block text-sm text-stone-400">{t(`template.system.${s}.hint` as MessageKey)}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 mt-5">
        <label htmlFor="template-ha" className="text-base text-white font-medium">{t('param.grazing_ha.label')}</label>
        <NumberInput id="template-ha" integer value={hectares} onChange={(v) => { setHectares(v); setConfirming(false); }} className="w-32" />
        <span className="text-stone-300">{t('unit.ha')}</span>
      </div>

      {result && (
        <p className="text-base text-stone-200 mt-5">
          {t('template.result', { herd: herdText, lsu: formatNumber(Math.round(result.lsu)), cap: formatNumber(Math.round(result.capacityLsu)) })}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3 mt-4">
        <button
          type="button"
          onClick={apply}
          disabled={!result}
          className={cn(
            'inline-flex items-center gap-2 font-semibold px-5 py-3 rounded-lg text-base transition-colors disabled:opacity-40 disabled:cursor-not-allowed',
            confirming ? 'bg-red-500 hover:bg-red-600 text-paper' : 'bg-amber-500 hover:bg-amber-600 text-ink',
          )}
        >
          {confirming ? t('template.yesReplace') : t('template.fill')}
        </button>
        {confirming && (
          <>
            <span className="text-sm text-red-200">{t('template.replaceWarning')}</span>
            <button type="button" onClick={() => setConfirming(false)} className="text-sm text-stone-200 px-3 py-2 rounded-lg hover:bg-stone-800">
              {t('common.cancel')}
            </button>
          </>
        )}
        {!result && <span className="text-sm text-stone-400">{t('template.chooseFirst')}</span>}
      </div>
      <p className="text-sm text-stone-400 mt-3">{t('template.source')}</p>
    </div>
  );
}

// ── Steps: Cattle / Sheep ────────────────────────────────────────────────────

function SpeciesStep({
  kind, values, onChange, currency, preview, busy, failed,
}: {
  kind: Species;
  values: Record<string, string>;
  onChange: (k: string, v: string) => void;
  currency: Currency;
  preview: SpeciesPreview | undefined;
  busy: boolean;
  failed: boolean;
}) {
  const t = useT();
  const cattle = kind === 'cattle';
  const first = preview?.years[0];
  const q = (key: string) => <Question key={key} paramKey={key} values={values} onChange={onChange} currency={currency} />;

  // Head sold per class in the first year, for the "About n a year" on each card
  const headFor = (cls: string) => first?.sales.find((x) => x.saleClass === cls)?.head ?? 0;

  return (
    <div>
      <StepHeader title={t(`species.${kind}`)} description={t(`${kind}.description` as MessageKey)} />
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-6">
        <div className="space-y-6">
          <section>
            <h3 className="text-lg text-amber-300 font-semibold mb-1">{t(cattle ? 'cattle.sectionCalves' : 'sheep.sectionLambs')}</h3>
            {cattle
              ? ['cattle_calving_rate_pct', 'cattle_calf_mortality_pct'].map(q)
              : ['sheep_lambing_rate_pct', 'sheep_lamb_mortality_pct'].map(q)}
          </section>

          <section>
            <h3 className="text-lg text-amber-300 font-semibold mb-1">{t(cattle ? 'cattle.sectionCows' : 'sheep.sectionEwes')}</h3>
            {cattle
              ? ['cattle_cow_mortality_pct', 'cattle_cow_cull_pct', 'cattle_bull_price', 'cattle_bull_years'].map(q)
              : ['sheep_ewe_mortality_pct', 'sheep_ewe_cull_pct', 'sheep_ram_price', 'sheep_ram_years'].map(q)}
          </section>

          <section>
            <h3 className="text-lg text-amber-300 font-semibold mb-1">{t(`${kind}.sectionHerd` as MessageKey)}</h3>
            <HerdPlanQuestion kind={kind} values={values} onChange={onChange} />
          </section>

          <section>
            <h3 className="text-lg text-amber-300 font-semibold mb-1">{t(`${kind}.sectionSales` as MessageKey)}</h3>
            {q(cattle ? 'cattle_calves_sold_pct' : 'sheep_lambs_sold_pct')}
            {cattle && <OxAgeQuestion values={values} onChange={onChange} />}
            <div className="space-y-3 mt-3">
              {SALE_CLASSES.filter((c) => c.species === kind).map((c) => (
                <SaleCard
                  key={c.key}
                  species={kind}
                  saleClass={c.key}
                  channels={c.channels}
                  values={values}
                  onChange={onChange}
                  currency={currency}
                  terms={preview?.sales.find((x) => x.saleClass === c.key)}
                  head={headFor(c.key)}
                />
              ))}
            </div>
          </section>
        </div>
        <CalculatedPanel sticky items={speciesPanel(t, currency, kind, preview, busy, failed, values[`${kind}_herd_plan`] ?? 'hold')} />
      </div>
    </div>
  );
}

/** Grow, keep or shrink the breeding herd, and by how much a year */
function HerdPlanQuestion({
  kind, values, onChange,
}: { kind: Species; values: Record<string, string>; onChange: (k: string, v: string) => void }) {
  const t = useT();
  const planKey = `${kind}_herd_plan`;
  const pctKey = `${kind}_herd_change_pct`;
  const plan = (values[planKey] ?? 'hold') as 'grow' | 'hold' | 'reduce';
  return (
    <div className="py-3">
      <p className="text-base text-white font-medium">{t(`plan.${kind}.label` as MessageKey)}</p>
      <p className="text-sm text-stone-400 mt-0.5 mb-3">{t(`plan.${kind}.hint` as MessageKey)}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label={t(`plan.${kind}.label` as MessageKey)}
          value={plan}
          onChange={(v) => onChange(planKey, v)}
          options={(['grow', 'hold', 'reduce'] as const).map((v) => ({ value: v, label: t(`plan.${v}`) }))}
        />
        {plan !== 'hold' && (
          <label className="flex items-center gap-2 text-sm text-stone-300">
            {t('plan.by')}
            <NumberInput id={pctKey} value={values[pctKey] ?? ''} onChange={(v) => onChange(pctKey, v)} className="w-20" />
            {t('unit.pctYear')}
          </label>
        )}
      </div>
    </div>
  );
}

/** Sell oxen at about 1½ or 2½ years. Moves the ox weights along if they were still the defaults. */
function OxAgeQuestion({ values, onChange }: { values: Record<string, string>; onChange: (k: string, v: string) => void }) {
  const t = useT();
  const years = values.cattle_ox_years === '2' ? 2 : 1;
  function choose(next: 1 | 2) {
    if (next === years) return;
    onChange('cattle_ox_years', String(next));
    for (const part of ['live', 'carcass'] as const) {
      const key = `cattle_ox_${part}_kg`;
      if (+values[key] === OX_WEIGHTS[years][part]) onChange(key, String(OX_WEIGHTS[next][part]));
    }
  }
  return (
    <div className="py-3 border-b border-stone-800">
      <p className="text-base text-white font-medium">{t('ox.label')}</p>
      <p className="text-sm text-stone-400 mt-0.5 mb-3">{t('ox.hint')}</p>
      <Segmented
        label={t('ox.label')}
        value={String(years) as '1' | '2'}
        onChange={(v) => choose(v === '2' ? 2 : 1)}
        options={[{ value: '1', label: t('ox.age1') }, { value: '2', label: t('ox.age2') }]}
      />
    </div>
  );
}

/** One class of animal sold: where, at what weight and at what price */
function SaleCard({
  species, saleClass, channels, values, onChange, currency, terms, head,
}: {
  species: Species;
  saleClass: string;
  channels: readonly SaleChannel[];
  values: Record<string, string>;
  onChange: (k: string, v: string) => void;
  currency: Currency;
  terms: SaleTerms | undefined;
  head: number;
}) {
  const t = useT();
  const { locale } = usePreferences();
  const money = (v: number, d = 0) => formatCurrency(v, currency, d);
  const prefix = `${species}_${saleClass}`;
  const channel: SaleChannel = channels.includes(values[`${prefix}_channel`] as SaleChannel)
    ? values[`${prefix}_channel`] as SaleChannel
    : channels[channels.length - 1];
  const live = channel === 'auction';
  const kgKey = `${prefix}_${live ? 'live' : 'carcass'}_kg`;
  const priceKey = `${prefix}_price_${channel}`;
  // The server tells us the market price; until it has caught up with a channel switch, show nothing
  const market = terms && terms.channel === channel ? terms.marketPricePerKg : null;
  const ownPrice = values[priceKey];
  const price = ownPrice ?? (market != null ? String(market) : '');
  const perAnimal = (+values[kgKey] || 0) * (+price || 0);
  const name = t(`sale.${species}.${saleClass}` as MessageKey);

  return (
    <div className="bg-stone-900 border border-stone-800 rounded-xl p-4">
      <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
        <div>
          <h4 className="text-base text-white font-semibold">{name}</h4>
          <p className="text-sm text-stone-400">{t(`sale.${species}.${saleClass}.hint` as MessageKey)}</p>
        </div>
        {head > 0 && <span className="text-sm text-amber-300 font-medium">{t('sale.perYear', { n: qty(head) })}</span>}
      </div>

      {channels.length > 1 && (
        <div className="flex flex-wrap items-center gap-3 mb-3">
          <span className="text-sm text-stone-300">{t('sale.where')}</span>
          <Segmented
            label={`${name}: ${t('sale.where')}`}
            value={channel}
            onChange={(v) => onChange(`${prefix}_channel`, v)}
            options={channels.map((c) => ({ value: c, label: t(`sale.${c}`) }))}
          />
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block">
          <span className="block text-sm text-white font-medium">{t(live ? 'sale.liveKg' : 'sale.carcassKg')}</span>
          <span className="block text-xs text-stone-400 mb-1">{t(live ? 'sale.liveKgHint' : 'sale.carcassKgHint')}</span>
          <span className="flex items-center gap-2">
            <NumberInput value={values[kgKey] ?? ''} onChange={(v) => onChange(kgKey, v)} className="w-28" />
            <span className="text-sm text-stone-300">kg</span>
          </span>
        </label>
        <label className="block">
          <span className="block text-sm text-white font-medium">{t(live ? 'sale.pricePerKgLive' : 'sale.pricePerKgCarcass')}</span>
          <span className="block text-xs text-stone-400 mb-1">
            {ownPrice == null && terms?.asOf && market != null
              ? (terms.grade
                ? t('sale.marketGrade', { grade: terms.grade, date: formatDate(terms.asOf, locale) })
                : t('sale.market', { date: formatDate(terms.asOf, locale) }))
              : '\u00a0'}
          </span>
          <span className="flex items-center gap-2">
            <span className="text-sm text-stone-300">{currencySymbol(currency)}</span>
            <NumberInput
              value={price}
              placeholder="…"
              onChange={(v) => onChange(priceKey, v === '' ? CLEARED : v)}
              className={cn('w-28', ownPrice != null && 'border-amber-500/70')}
            />
            <span className="text-sm text-stone-300 whitespace-nowrap">{t('unit.perKg', { cur: '' }).trim()}</span>
          </span>
        </label>
      </div>

      <label className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-3">
        <span className="text-sm text-white font-medium">{t('sale.month')}</span>
        <MonthSelect
          value={+(values[`${prefix}_month`] ?? 0)}
          onChange={(m) => onChange(`${prefix}_month`, String(m))}
          withSpread
        />
      </label>

      <div className="flex flex-wrap items-center justify-between gap-2 mt-3 text-sm">
        {ownPrice != null ? (
          <span className="text-stone-300">
            {market != null && t('sale.ownPrice', { price: money(market, 2) })}{' '}
            <button
              type="button"
              onClick={() => onChange(priceKey, CLEARED)}
              className="text-amber-400 hover:text-amber-300 underline underline-offset-2"
            >
              {t('sale.useMarket')}
            </button>
          </span>
        ) : <span />}
        {perAnimal > 0 && <span className="text-white font-medium">{t('sale.perAnimal', { amount: money(perAnimal) })}</span>}
      </div>
    </div>
  );
}

/** The "Worked out for you" panel on the Cattle and Sheep steps, from the server preview */
function speciesPanel(
  t: TFunction, currency: Currency, kind: Species, preview: SpeciesPreview | undefined, busy: boolean, failed: boolean,
  plan: string,
): CalculatedItem[] {
  const money = (v: number) => formatCurrency(v, currency);
  if (failed) return [{ label: t('wizard.workedOut'), value: '—', detail: t('flow.failed') }];
  const first = preview?.years[0];
  if (!first) return [{ label: t('forecast.working'), value: '…' }];
  if (first.breeders === 0) {
    return [{ label: t(`flow.${kind}.born` as MessageKey), value: '—', detail: t(`${kind}.noBreeders` as MessageKey) }];
  }

  const years = preview.years;
  const lost = first.deaths + first.culled;
  const dip = years.length > 1 && years[1].breeders < first.breeders && first.replacements < lost;
  const bump = plan !== 'grow' && years.length > 1 && years[1].breeders > first.breeders && first.replacements > lost;
  const items: CalculatedItem[] = [
    {
      label: t(`flow.${kind}.born` as MessageKey),
      value: formatNumber(first.born),
      detail: t(`flow.${kind}.bornDetail` as MessageKey, {
        breeders: formatNumber(first.breeders),
        kept: formatNumber(first.kept),
        weaners: formatNumber(first.weanersMaleSold + first.weanersFemaleSold),
        carried: formatNumber(first.carried),
      }),
    },
    {
      label: t(`flow.${kind}.lost` as MessageKey),
      value: formatNumber(lost),
      detail: t('flow.lostDetail', { deaths: formatNumber(first.deaths), culled: formatNumber(first.culled) }),
    },
    {
      label: t(`flow.${kind}.trend` as MessageKey),
      value: years.map((y) => formatNumber(y.breeders)).join(' → '),
      warning: dip ? t(`flow.${kind}.dip` as MessageKey, { n: formatNumber(first.replacements) })
        : bump ? t(`flow.${kind}.bump` as MessageKey, { n: formatNumber(first.replacements) })
        : undefined,
    },
  ];
  if (first.sires > 0) {
    items.push({
      label: t(`flow.${kind}.sires` as MessageKey),
      value: qty(first.siresBought),
      detail: t(`flow.${kind}.siresDetail` as MessageKey, { ratio: formatNumber(Math.round(first.breeders / first.sires)) }),
    });
  }
  items.push({
    label: t('calc.firstYearIncome'),
    value: busy ? `${money(first.income)} …` : money(first.income),
    detail: first.sales
      .map((x) => t('flow.salesLine', {
        n: qty(x.head),
        name: t(`sale.${kind}.${x.saleClass}` as MessageKey).toLowerCase(),
        amount: money(x.amount),
      }))
      .join('\n'),
  });
  return items;
}

// ── Step: Your veld ──────────────────────────────────────────────────────────

function LandStep({
  values, onChange, currency, landHectares, preview, busy, failed, herdCounts, species,
}: {
  values: Record<string, string>;
  onChange: (k: string, v: string) => void;
  currency: Currency;
  landHectares: number;
  preview: ForecastPreview | undefined;
  busy: boolean;
  failed: boolean;
  herdCounts: Record<string, string>;
  species: Record<Species, boolean>;
}) {
  const t = useT();
  // Until the farmer enters the grazing, the farm's size is used
  const shown = { ...values, grazing_ha: values.grazing_ha ?? (landHectares > 0 ? String(landHectares) : '') };
  const has = (s: Species, c: string) => species[s] && parseInt(herdCounts[herdKey(s, c)] || '0', 10) > 0;

  return (
    <div>
      <StepHeader title={t('wizard.step.land')} description={t('land.description')} />
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-6">
        <div>
          <Question paramKey="grazing_ha" values={shown} onChange={onChange} currency={currency} />
          <Question paramKey="ha_per_lsu" values={values} onChange={onChange} currency={currency} />
          <div className="mt-4 rounded-xl bg-stone-800/60 px-4 py-3 text-base text-stone-300">
            <p className="flex items-center gap-2 text-white font-medium mb-2">
              <Info className="w-5 h-5 text-amber-400 flex-shrink-0" /> {t('land.guideTitle')}
            </p>
            <ul className="space-y-1 text-sm">
              <li>{t('land.guideNorthEast')}</li>
              <li>{t('land.guideCentre')}</li>
              <li>{t('land.guideEastSouth')}</li>
            </ul>
            <p className="text-sm text-stone-400 mt-2">{t('land.guideNote')}</p>
          </div>
        </div>
        <CalculatedPanel sticky items={landPanel(t, preview, busy, failed, has('cattle', 'cow'), has('sheep', 'ewe'))} />
      </div>
    </div>
  );
}

/** The "Worked out for you" panel on the veld step: what the veld carries against the LSU each year */
function landPanel(
  t: TFunction, preview: ForecastPreview | undefined, busy: boolean, failed: boolean, hasCows: boolean, hasEwes: boolean,
): CalculatedItem[] {
  if (failed) return [{ label: t('wizard.workedOut'), value: '—', detail: t('flow.failed') }];
  if (!preview) return [{ label: t('forecast.working'), value: '…' }];
  const { land, years } = preview;
  const cap = land.capacityLsu;
  const lsu = years.map((y) => y.lsu ?? 0);
  const whole = (n: number) => formatNumber(Math.round(n));
  const items: CalculatedItem[] = [{
    label: t('land.canCarry'),
    value: cap != null ? t('land.lsu', { n: whole(cap) }) : '—',
    detail: cap != null
      ? t('land.canCarryDetail', { ha: formatNumber(land.grazingHa), per: formatNumber(land.haPerLsu) })
      : t('land.noHectares'),
  }];
  if (years.length === 0 || lsu[0] === 0) return items;

  // The first year the animals need more veld than there is, and what to sell to fit
  const over = cap != null ? years.findIndex((y) => Math.round(y.lsu ?? 0) > Math.round(cap)) : -1;
  let warning: string | undefined;
  if (over >= 0 && cap != null) {
    const excess = lsu[over] - cap;
    const cows = Math.ceil(excess * KG_PER_LSU / DEFAULT_WEIGHTS_KG.cattle_cow);
    const ewes = Math.ceil(excess * KG_PER_LSU / DEFAULT_WEIGHTS_KG.sheep_ewe);
    const pct = Math.round(lsu[over] / cap * 100);
    const first = over === 0
      ? t('land.overNow', { pct })
      : t('land.overLater', { year: years[over].year, lsu: whole(lsu[over]), cap: whole(cap) });
    const suggestion = hasCows && hasEwes ? t('land.suggestBoth', { cows: formatNumber(cows), ewes: formatNumber(ewes) })
      : hasEwes ? t('land.suggestEwes', { ewes: formatNumber(ewes) })
      : t('land.suggestCows', { cows: formatNumber(cows) });
    warning = `${first} ${suggestion}`;
  }
  items.push({
    label: t('land.onVeld'),
    value: `${lsu.map(whole).join(' → ')}${busy ? ' …' : ''}`,
    detail: cap != null && cap > 0 ? t('land.usePct', { pct: Math.round(lsu[0] / cap * 100), year: years[0].year }) : undefined,
    warning,
  });
  if (years[0].kgPerHa != null) {
    items.push({
      label: t('land.kgPerHa'),
      value: t('land.kgPerHaValue', { n: formatNumber(Math.round(years[0].kgPerHa * 10) / 10) }),
      detail: t('land.kgPerHaDetail', { year: years[0].year }),
    });
  }
  return items;
}

// ── Step: Loans & cash ───────────────────────────────────────────────────────

function MoneyStep({
  values, onChange, currency, loans, onLoansChange, preview, busy, failed,
}: {
  values: Record<string, string>;
  onChange: (k: string, v: string) => void;
  currency: Currency;
  loans: LoanDraft[];
  onLoansChange: (loans: LoanDraft[]) => void;
  preview: ForecastPreview | undefined;
  busy: boolean;
  failed: boolean;
}) {
  const t = useT();
  const raw = values.opening_bank_balance ?? '0';
  const [overdraft, setOverdraft] = useState((+raw || 0) < 0);
  const amount = raw.replace('-', '');
  const update = (i: number, patch: Partial<LoanDraft>) => onLoansChange(loans.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const add = () => onLoansChange([...loans, { key: newLoanKey(), name: '', balance: '', interestRatePct: '11', yearsLeft: '10', paymentMonth: 0 }]);

  function setBalance(nextAmount: string, nextOverdraft: boolean) {
    onChange('opening_bank_balance', nextOverdraft && nextAmount !== '' && +nextAmount !== 0 ? `-${nextAmount}` : nextAmount);
  }

  return (
    <div>
      <StepHeader title={t('wizard.step.money')} description={t('money.description')} />
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-6">
        <div className="space-y-6">
          <section>
            <h3 className="text-lg text-amber-300 font-semibold mb-1">{t('money.sectionLoans')}</h3>
            <p className="text-sm text-stone-400 mb-3">{t('money.loansHint')}</p>
            {loans.length === 0 && (
              <p className="text-base text-stone-300 bg-stone-800/60 rounded-lg px-4 py-3 mb-3">{t('money.noLoans')}</p>
            )}
            <div className="space-y-3">
              {loans.map((loan, i) => (
                <LoanCard
                  key={loan.key}
                  loan={loan}
                  onChange={(patch) => update(i, patch)}
                  onRemove={() => onLoansChange(loans.filter((_, j) => j !== i))}
                  currency={currency}
                  year={preview?.loans?.[i]?.[0]}
                  busy={busy}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={add}
              className="mt-3 inline-flex items-center gap-2 border border-amber-500/60 text-amber-300 hover:bg-amber-500/10 px-4 py-2.5 rounded-lg text-base font-medium transition-colors"
            >
              <Plus className="w-5 h-5" /> {t(loans.length === 0 ? 'money.addLoan' : 'money.addAnotherLoan')}
            </button>
          </section>

          <section>
            <h3 className="text-lg text-amber-300 font-semibold mb-1">{t('money.sectionFamily')}</h3>
            <Question paramKey="owner_living_monthly" values={values} onChange={onChange} currency={currency} />
          </section>

          <section>
            <h3 className="text-lg text-amber-300 font-semibold mb-1">{t('money.sectionBank')}</h3>
            <div className="py-3 border-b border-stone-800">
              <label htmlFor="opening_bank_balance" className="block text-base text-white font-medium">{paramLabel(t, 'opening_bank_balance')}</label>
              <p className="text-sm text-stone-400 mt-0.5 mb-3">{paramHint(t, 'opening_bank_balance')}</p>
              <div className="flex flex-wrap items-center gap-3">
                <Segmented
                  label={paramLabel(t, 'opening_bank_balance')}
                  value={overdraft ? 'overdraft' : 'credit'}
                  onChange={(v) => { setOverdraft(v === 'overdraft'); setBalance(amount, v === 'overdraft'); }}
                  options={[{ value: 'credit', label: t('money.inCredit') }, { value: 'overdraft', label: t('money.inOverdraft') }]}
                />
                <span className="flex items-center gap-2">
                  <span className="text-sm text-stone-300">{currencySymbol(currency)}</span>
                  <NumberInput id="opening_bank_balance" value={amount} onChange={(v) => setBalance(v, overdraft)} className="w-36" />
                </span>
              </div>
            </div>
            <div className="py-3">
              <p className="text-base text-white font-medium">{paramLabel(t, 'sale_payment_delay_months')}</p>
              <p className="text-sm text-stone-400 mt-0.5 mb-3">{paramHint(t, 'sale_payment_delay_months')}</p>
              <Segmented
                label={paramLabel(t, 'sale_payment_delay_months')}
                value={values.sale_payment_delay_months === '0' ? '0' : '1'}
                onChange={(v) => onChange('sale_payment_delay_months', v)}
                options={[{ value: '0', label: t('money.paidSameMonth') }, { value: '1', label: t('money.paidNextMonth') }]}
              />
            </div>
          </section>
        </div>
        <CalculatedPanel sticky items={moneyPanel(t, currency, preview, busy, failed, loans.length)} />
      </div>
    </div>
  );
}

/** One loan: what it is for, what is owed, the interest rate, years left and when it is paid */
function LoanCard({
  loan, onChange, onRemove, currency, year, busy,
}: {
  loan: LoanDraft;
  onChange: (patch: Partial<LoanDraft>) => void;
  onRemove: () => void;
  currency: Currency;
  year: { interest: number; capital: number } | undefined;
  busy: boolean;
}) {
  const t = useT();
  const money = (v: number) => formatCurrency(v, currency);
  const id = loan.key;
  const payment = year ? year.interest + year.capital : 0;
  return (
    <div className="bg-stone-900 border border-stone-800 rounded-xl p-4">
      <div className="flex flex-wrap sm:flex-nowrap items-end justify-between gap-3 mb-3">
        <label htmlFor={`${id}-name`} className="flex-1 min-w-0">
          <span className="block text-sm text-white font-medium">{t('loan.name')}</span>
          <input
            id={`${id}-name`}
            type="text"
            value={loan.name}
            maxLength={100}
            placeholder={t('loan.namePlaceholder')}
            onChange={(e) => onChange({ name: e.target.value })}
            className="mt-1 w-full bg-stone-900 border border-stone-600 text-white text-base placeholder-stone-500 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500"
          />
        </label>
        <button
          type="button"
          onClick={onRemove}
          className="inline-flex items-center gap-1.5 px-3 py-2.5 text-sm text-stone-300 hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-colors"
        >
          <Trash2 className="w-4 h-4" /> {t('loan.remove')}
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <label htmlFor={`${id}-balance`} className="block">
          <span className="block text-sm text-white font-medium">{t('loan.balance')}</span>
          <span className="block text-xs text-stone-400 mb-1">{t('loan.balanceHint')}</span>
          <span className="flex items-center gap-2">
            <span className="text-sm text-stone-300">{currencySymbol(currency)}</span>
            <NumberInput id={`${id}-balance`} value={loan.balance} onChange={(v) => onChange({ balance: v })} className="w-36" />
          </span>
        </label>
        <label htmlFor={`${id}-rate`} className="block">
          <span className="block text-sm text-white font-medium">{t('loan.rate')}</span>
          <span className="block text-xs text-stone-400 mb-1">{t('loan.rateHint')}</span>
          <span className="flex items-center gap-2">
            <NumberInput id={`${id}-rate`} value={loan.interestRatePct} onChange={(v) => onChange({ interestRatePct: v })} className="w-20" />
            <span className="text-sm text-stone-300">{t('unit.pctYear')}</span>
          </span>
        </label>
        <label htmlFor={`${id}-years`} className="block">
          <span className="block text-sm text-white font-medium">{t('loan.years')}</span>
          <span className="block text-xs text-stone-400 mb-1">{t('loan.yearsHint')}</span>
          <span className="flex items-center gap-2">
            <NumberInput id={`${id}-years`} integer value={loan.yearsLeft} onChange={(v) => onChange({ yearsLeft: v })} className="w-20" />
            <span className="text-sm text-stone-300">{t('unit.years')}</span>
          </span>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-3 mt-3">
        <span className="text-sm text-stone-300">{t('loan.howPaid')}</span>
        <Segmented
          label={t('loan.howPaid')}
          value={loan.paymentMonth === 0 ? 'monthly' : 'yearly'}
          onChange={(v) => onChange({ paymentMonth: v === 'monthly' ? 0 : (loan.paymentMonth || 7) })}
          options={[{ value: 'monthly', label: t('loan.monthly') }, { value: 'yearly', label: t('loan.yearly') }]}
        />
        {loan.paymentMonth > 0 && (
          <label className="flex items-center gap-2 text-sm text-stone-300">
            {t('loan.inMonth')}
            <MonthSelect value={loan.paymentMonth} onChange={(m) => onChange({ paymentMonth: m })} />
          </label>
        )}
      </div>

      {payment > 0 && (
        <p className="text-sm text-stone-300 mt-3">
          {t('loan.thisYear', { total: money(payment), interest: money(year!.interest), capital: money(year!.capital) })}
          {busy && ' …'}
        </p>
      )}
    </div>
  );
}

/** The kind of a forecast line ("interest", "capital", …) from its stored details */
function lineKind(description: string): string | undefined {
  try {
    return JSON.parse(description)?.k;
  } catch {
    return undefined;
  }
}

/** The "Worked out for you" panel on the money step: the first year's loans, profit and money left, and the lowest bank balance */
function moneyPanel(
  t: TFunction, currency: Currency, preview: ForecastPreview | undefined, busy: boolean, failed: boolean, loanCount: number,
): CalculatedItem[] {
  const money = (v: number) => formatCurrency(v, currency);
  if (failed) return [{ label: t('wizard.workedOut'), value: '—', detail: t('flow.failed') }];
  const first = preview?.years[0];
  if (!preview || !first) return [{ label: t('forecast.working'), value: '…' }];
  const dots = busy ? ' …' : '';
  const sum = (kind: string) => first.lineItems.filter((l) => lineKind(l.description) === kind).reduce((s, l) => s + l.amount, 0);
  const interest = sum('interest');
  const capital = sum('capital');
  const living = sum('living');
  const left = first.cashLeft ?? first.netProfit - capital - living;

  const items: CalculatedItem[] = [];
  if (loanCount > 0) {
    items.push({
      label: t('money.loanPayments', { year: first.year }),
      value: money(interest + capital) + dots,
      detail: t('money.loanPaymentsDetail', { interest: money(interest), capital: money(capital) }),
    });
  }
  items.push({
    label: t('money.left', { year: first.year }),
    value: money(left) + dots,
    detail: t('money.leftDetail', { profit: money(first.netProfit), loans: money(capital), family: money(living) }),
    warning: left < 0 ? t('money.leftShort') : undefined,
  });

  // The lowest bank balance over the years shown
  let low: { balance: number; month: number; year: number } | null = null;
  for (const y of preview.years) {
    y.cashFlow?.months.forEach((m, i) => {
      if (!low || m.balance < low.balance) low = { balance: m.balance, month: i + 1, year: y.year };
    });
  }
  if (low) {
    const { balance, month, year } = low as { balance: number; month: number; year: number };
    items.push({
      label: t('money.lowest', { n: preview.years.length }),
      value: money(balance) + dots,
      detail: t('money.lowestWhen', { month: monthName(t, month), year }),
      warning: balance < 0 ? t('money.overdraftNeeded', { amount: money(-balance) }) : undefined,
    });
  }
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

      {prefix === 'lick' && (
        <div className="flex flex-wrap items-center gap-3 mt-3">
          <span className="text-sm text-stone-300">{t('costs.lickWhen')}</span>
          <Segmented
            label={t('costs.lickWhen')}
            value={values.lick_months === 'winter' ? 'winter' : 'all'}
            onChange={(v) => onChange('lick_months', v)}
            options={[{ value: 'all', label: t('costs.lickAllYear') }, { value: 'winter', label: t('costs.lickWinter') }]}
          />
        </div>
      )}

      <p className="text-sm text-stone-400 mt-3">
        {formatCurrency(result.amount, currency)} ×{' '}
        {result.period === 'quarter'
          ? (result.months === 12 ? t('costs.fourQuarters') : t('costs.quarters', { n: formatNumber(result.months / 3) }))
          : (result.months === 12 ? t('costs.twelveMonths') : t('costs.months', { n: result.months }))} ={' '}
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
  const commissionPct = +values.auction_commission_pct || 0;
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
            <Question paramKey="equipment_reserve_annual" values={values} onChange={onChange} currency={currency} />
          </section>
          <section>
            <h3 className="text-lg text-amber-300 font-semibold mb-1">{t('more.sectionSelling')}</h3>
            <Question paramKey="auction_commission_pct" values={values} onChange={onChange} currency={currency} />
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
            { label: t('more.runningTotal'), value: aYear(derived.yearlyTotal + derived.equipmentReserve) },
            { label: t('costs.allCosts'), value: aYear(derived.totalAnnualCosts), detail: t('more.allCostsDetail') },
            {
              label: t('more.sellingExample', { amount: money(100000) }),
              value: money(100000 * (commissionPct + sellingPct) / 100),
              detail: t('more.sellingExampleDetail', { commission: formatNumber(commissionPct), pct: formatNumber(sellingPct) }),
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
  values, derived, preview, headCount, herdCounts, species, currency, loans, landHectares, onEdit,
}: {
  values: Record<string, string>;
  derived: DerivedValues;
  preview: ForecastPreview | undefined;
  headCount: number;
  herdCounts: Record<string, string>;
  species: Record<Species, boolean>;
  currency: Currency;
  loans: Loan[];
  landHectares: number;
  onEdit: (s: StepId) => void;
}) {
  const t = useT();
  const money = (v: number, d = 0) => formatCurrency(v, currency, d);
  const first = preview?.years[0];
  const perLsu = (v: number | null) => (v == null ? '—' : money(v, 2));
  const perPeriod = (r: PeriodCostResult) =>
    t(r.period === 'quarter' ? 'review.perQuarter' : 'review.perMonth', { amount: money(r.amount) })
    + (r.months < 12 ? ` · ${t('costs.lickWinter').toLowerCase()}` : '');

  const herdRows: [string, string][] = (['cattle', 'sheep'] as Species[])
    .filter((s) => species[s])
    .flatMap((s) => SPECIES_CATEGORIES[s]
      .map((c) => [categoryLabel(t, c.value), parseInt(herdCounts[herdKey(s, c.value)] || '0', 10)] as const)
      .filter(([, n]) => n > 0)
      .map(([label, n]) => [label, formatNumber(n)] as [string, string]));

  type Row = [string, string, boolean?];

  const planText = (s: Species) => {
    const plan = values[`${s}_herd_plan`];
    const pct = formatNumber(+values[`${s}_herd_change_pct`] || 0);
    return plan === 'grow' ? t('review.planGrow', { pct }) : plan === 'reduce' ? t('review.planReduce', { pct }) : t('plan.hold');
  };

  const speciesRows = (s: Species): Row[] => {
    const cattle = s === 'cattle';
    const pct = (key: string) => [paramLabel(t, key), `${values[key]}%`] as Row;
    const sales = preview?.[s];
    const saleRows = SALE_CLASSES.filter((c) => c.species === s).map((c) => {
      const terms = sales?.sales.find((x) => x.saleClass === c.key);
      return [
        t(`sale.${s}.${c.key}` as MessageKey),
        terms
          ? t('review.saleTerms', {
              channel: t(`sale.${terms.channel}`),
              kg: formatNumber(terms.kg),
              basis: t(`sale.basis.${terms.basis}`),
              price: money(terms.pricePerKg, 2),
            }) + ` · ${monthName(t, terms.month)}`
          : '…',
      ] as Row;
    });
    const income = sales?.years[0]?.income;
    return [
      pct(cattle ? 'cattle_calving_rate_pct' : 'sheep_lambing_rate_pct'),
      pct(cattle ? 'cattle_calf_mortality_pct' : 'sheep_lamb_mortality_pct'),
      pct(cattle ? 'cattle_cow_mortality_pct' : 'sheep_ewe_mortality_pct'),
      pct(cattle ? 'cattle_cow_cull_pct' : 'sheep_ewe_cull_pct'),
      [t(`plan.${s}.label` as MessageKey), planText(s)],
      [paramLabel(t, cattle ? 'cattle_bull_price' : 'sheep_ram_price'), money(+values[cattle ? 'cattle_bull_price' : 'sheep_ram_price'] || 0)],
      [t(cattle ? 'review.calvesSold' : 'review.lambsSold'), `${values[cattle ? 'cattle_calves_sold_pct' : 'sheep_lambs_sold_pct']}%`],
      ...(cattle ? [[t('ox.label'), t(values.cattle_ox_years === '2' ? 'ox.age2' : 'ox.age1')] as Row] : []),
      ...saleRows,
      [t('calc.firstYearIncome'), income != null ? money(income) : '…', true],
    ];
  };
  const sections: { title: string; step: StepId; rows: Row[] }[] = [
    {
      title: t('wizard.step.herd'), step: 'herd', rows: [
        ...herdRows,
        [t('review.totalAnimals'), formatNumber(headCount), true],
        [t('review.lsu'), formatNumber(Math.round(derived.lsu * 10) / 10)],
      ],
    },
    {
      title: t('wizard.step.land'), step: 'land', rows: [
        [t('review.grazing'), `${formatNumber(+(values.grazing_ha ?? landHectares) || 0)} ha`],
        [t('review.haPerLsu'), `${formatNumber(+values.ha_per_lsu || 0)} ha`],
        [t('land.canCarry'), preview?.land.capacityLsu != null ? t('land.lsu', { n: formatNumber(Math.round(preview.land.capacityLsu)) }) : '—'],
        [t('review.lsuNow'), first?.lsu != null && preview?.land.capacityLsu
          ? `${formatNumber(Math.round(first.lsu))} (${Math.round(first.lsu / preview.land.capacityLsu * 100)}%)`
          : '…', true],
      ],
    },
    ...(['cattle', 'sheep'] as Species[])
      .filter((s) => species[s] || !(species.cattle || species.sheep))
      .map((s) => ({ title: t(`species.${s}`), step: s as StepId, rows: speciesRows(s) })),
    {
      title: t('more.sectionSelling'), step: 'more', rows: [
        [paramLabel(t, 'auction_commission_pct'), `${values.auction_commission_pct}%`],
        [paramLabel(t, 'selling_cost_pct'), `${values.selling_cost_pct}%`],
        ...(species.cattle || !species.sheep ? [[paramLabel(t, 'cattle_transport_per_head'), money(+values.cattle_transport_per_head || 0)] as Row] : []),
        ...(species.sheep || !species.cattle ? [[paramLabel(t, 'sheep_transport_per_head'), money(+values.sheep_transport_per_head || 0)] as Row] : []),
        [paramLabel(t, 'price_inflation_pct'), `${values.price_inflation_pct}%`],
        [paramLabel(t, 'cost_inflation_pct'), `${values.cost_inflation_pct}%`],
      ],
    },
    {
      title: t('wizard.step.money'), step: 'money', rows: [
        ...(loans.length === 0
          ? [[t('money.sectionLoans'), t('review.noLoans')] as Row]
          : loans.map((l, i) => [
              l.name || t('review.loanN', { n: i + 1 }),
              t('review.loanTerms', { amount: money(l.balance), pct: formatNumber(l.interestRatePct), n: l.yearsLeft }),
            ] as Row)),
        [t('review.family'), t('review.perMonth', { amount: money(+values.owner_living_monthly || 0) })],
        [t('review.bank'), (+values.opening_bank_balance || 0) < 0
          ? t('review.overdraft', { amount: money(-(+values.opening_bank_balance)) })
          : money(+values.opening_bank_balance || 0)],
        [paramLabel(t, 'sale_payment_delay_months'), t(values.sale_payment_delay_months === '0' ? 'money.paidSameMonth' : 'money.paidNextMonth')],
        [t('money.left', { year: first?.year ?? '' }), first?.cashLeft != null ? money(first.cashLeft) : '…', true],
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
    {
      label: paramLabel(t, 'equipment_reserve_annual'),
      input: t('costs.aYear', { amount: money(derived.equipmentReserve) }),
      annual: derived.equipmentReserve,
      perLsu: derived.lsu > 0 ? derived.equipmentReserve / derived.lsu : null,
      step: 'more' as StepId,
    },
  ];

  const EditLink = ({ step }: { step: StepId }) => (
    <button onClick={() => onEdit(step)} className="text-sm text-amber-400 hover:text-amber-300 underline underline-offset-2">
      {t('common.change')}
    </button>
  );

  const herdNumbers = Object.fromEntries((['cattle', 'sheep'] as Species[]).flatMap((s) =>
    SPECIES_CATEGORIES[s].map((c) => [herdKey(s, c.value), species[s] ? parseInt(herdCounts[herdKey(s, c.value)] || '0', 10) : 0])));
  const mistakes = findMistakes({ values, herd: herdNumbers, derived, preview, loans, landHectares, currency });

  return (
    <div>
      <StepHeader title={t('wizard.step.review')} description={t('review.description')} />

      {mistakes.length > 0 ? (
        <div className="mb-5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
          <h3 className="flex items-center gap-2 text-base font-semibold text-amber-200 mb-2">
            <AlertTriangle className="w-5 h-5" /> {t('check.title', { n: mistakes.length })}
          </h3>
          <ul className="space-y-2">
            {mistakes.map((m, i) => (
              <li key={i} className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1 sm:gap-4 text-base text-stone-100">
                <span>{checkText(m, t, money)}</span>
                <button onClick={() => onEdit(m.step)} className="self-start flex-shrink-0 text-sm text-amber-400 hover:text-amber-300 underline underline-offset-2">
                  {t('check.fix', { step: stepLabel(t, m.step) })}
                </button>
              </li>
            ))}
          </ul>
          <p className="text-sm text-stone-300 mt-3">{t('check.note')}</p>
        </div>
      ) : (
        <p className="mb-5 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-base text-emerald-200">
          <CheckCircle2 className="w-5 h-5 flex-shrink-0" /> {t('check.none')}
        </p>
      )}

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

/** A mistake check in words, with its numbers formatted for the farmer */
function checkText(check: MistakeCheck, t: TFunction, money: (v: number, d?: number) => string): string {
  const v = check.vars ?? {};
  const n = (x: unknown) => Number(x) || 0;
  const what = String(v.what ?? '');
  // A setting (e.g. cattle_cow_mortality_pct) or a sale class (e.g. cattle.ox)
  const whatText = what.includes('.') ? t(`sale.${what}` as MessageKey) : what ? paramLabel(t, what) : '';
  return t(check.key, {
    ...v,
    what: whatText,
    pct: n(v.pct).toLocaleString('en-ZA'),
    price: money(n(v.price), 2),
    market: money(n(v.market), 2),
    amount: money(n(v.amount)),
    min: money(n(v.min)),
    nau: money(n(v.nau)),
    times: n(v.times).toLocaleString('en-ZA'),
    ha: formatNumber(n(v.ha)),
    land: formatNumber(n(v.land)),
    n: formatNumber(n(v.n)),
  });
}
