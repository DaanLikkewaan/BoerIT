/**
 * Mistake checks for the setup wizard, in plain words: numbers that are not
 * possible, or far from what the NAU budgets and the market say. They never
 * stop the farmer: the Review step lists them with a button to the step to fix.
 */

import type { MessageKey } from '@/lib/i18n';
import type { Currency } from '@/types/farm';
import type { ForecastPreview, Loan } from '@/types/forecast';
import type { DerivedValues } from './calculations';

export type CheckStep = 'herd' | 'land' | 'cattle' | 'sheep' | 'costs' | 'more' | 'money';

export interface Check {
  step: CheckStep;
  key: MessageKey;
  vars?: Record<string, string | number>;
}

/** Feed and lick a year per LSU in the NAU 2025 budgets (N$ 536 to 660 across the three) */
export const NAU_FEED_PER_LSU = 600;
/** Medicine and vet a year per LSU in the NAU 2025 budgets (N$ 161 to 189) */
export const NAU_VET_PER_LSU = 175;
/** Namibia's agricultural minimum wage from 1 January 2027: N$ 18 an hour, about N$ 3 500 a month */
export const NAMIBIA_MIN_WAGE_MONTHLY = 3500;

interface CheckInput {
  values: Record<string, string>;
  /** Head per herd key, 0 for species the farm does not keep */
  herd: Record<string, number>;
  derived: DerivedValues;
  preview: ForecastPreview | undefined;
  loans: Loan[];
  landHectares: number;
  currency: Currency;
}

const num = (v: string | undefined) => {
  const n = parseFloat(v ?? '');
  return Number.isFinite(n) ? n : 0;
};
const one = (n: number) => Math.round(n * 10) / 10;

export function findMistakes({ values, herd, derived, preview, loans, landHectares, currency }: CheckInput): Check[] {
  const checks: Check[] = [];
  const cows = herd.cattle_cow ?? 0;
  const bulls = herd.cattle_bull ?? 0;
  const ewes = herd.sheep_ewe ?? 0;
  const rams = herd.sheep_ram ?? 0;
  const hasCattle = Object.entries(herd).some(([k, n]) => k.startsWith('cattle_') && n > 0);
  const hasSheep = Object.entries(herd).some(([k, n]) => k.startsWith('sheep_') && n > 0);

  // ── The herd ──────────────────────────────────────────────────────────────
  if (cows > 0 && bulls === 0) checks.push({ step: 'herd', key: 'check.noBulls' });
  if (bulls > 0 && cows === 0) checks.push({ step: 'herd', key: 'check.noCows' });
  if (cows > 0 && bulls > 0 && cows / bulls > 50) checks.push({ step: 'herd', key: 'check.fewBulls', vars: { n: Math.round(cows / bulls) } });
  if (ewes > 0 && rams === 0) checks.push({ step: 'herd', key: 'check.noRams' });
  if (ewes > 0 && rams > 0 && ewes / rams > 60) checks.push({ step: 'herd', key: 'check.fewRams', vars: { n: Math.round(ewes / rams) } });

  // ── Births, deaths and culls ──────────────────────────────────────────────
  if (hasCattle) {
    const calving = num(values.cattle_calving_rate_pct);
    if (calving > 100) checks.push({ step: 'cattle', key: 'check.calvingOver100', vars: { pct: calving } });
    else if (calving > 0 && calving < 40) checks.push({ step: 'cattle', key: 'check.birthsLow', vars: { pct: calving } });
  }
  if (hasSheep) {
    const lambing = num(values.sheep_lambing_rate_pct);
    if (lambing > 200) checks.push({ step: 'sheep', key: 'check.lambingHigh', vars: { pct: lambing } });
    else if (lambing > 0 && lambing < 40) checks.push({ step: 'sheep', key: 'check.birthsLow', vars: { pct: lambing } });
  }
  const rates: [CheckStep, string, boolean][] = [
    ['cattle', 'cattle_calf_mortality_pct', hasCattle],
    ['cattle', 'cattle_cow_mortality_pct', hasCattle],
    ['sheep', 'sheep_lamb_mortality_pct', hasSheep],
    ['sheep', 'sheep_ewe_mortality_pct', hasSheep],
  ];
  for (const [step, key, applies] of rates) {
    const pct = num(values[key]);
    if (applies && pct > 20) checks.push({ step, key: 'check.deathsHigh', vars: { what: key, pct } });
  }
  for (const [step, key, applies] of [['cattle', 'cattle_cow_cull_pct', hasCattle], ['sheep', 'sheep_ewe_cull_pct', hasSheep]] as const) {
    const pct = num(values[key]);
    if (applies && pct > 40) checks.push({ step, key: 'check.cullHigh', vars: { what: key, pct } });
  }

  // ── Prices far from the market ────────────────────────────────────────────
  for (const species of ['cattle', 'sheep'] as const) {
    if (species === 'cattle' ? !hasCattle : !hasSheep) continue;
    for (const terms of preview?.[species].sales ?? []) {
      if (!terms.ownPrice || !terms.marketPricePerKg) continue;
      const ratio = terms.pricePerKg / terms.marketPricePerKg;
      if (ratio >= 1.5 || ratio <= 0.6) {
        checks.push({
          step: species,
          key: 'check.priceFar',
          vars: { what: `${species}.${terms.saleClass}`, price: terms.pricePerKg, market: terms.marketPricePerKg },
        });
      }
    }
  }

  // ── Costs against the NAU budgets ─────────────────────────────────────────
  if (derived.lsu > 0) {
    const feedPerLsu = (derived.feed.annual + derived.lick.annual) / derived.lsu;
    if (feedPerLsu >= 3 * NAU_FEED_PER_LSU) {
      checks.push({ step: 'costs', key: 'check.feedHigh', vars: { times: one(feedPerLsu / NAU_FEED_PER_LSU), nau: NAU_FEED_PER_LSU } });
    }
    const vetPerLsu = derived.vet.annual / derived.lsu;
    if (vetPerLsu >= 3 * NAU_VET_PER_LSU) {
      checks.push({ step: 'costs', key: 'check.vetHigh', vars: { times: one(vetPerLsu / NAU_VET_PER_LSU), nau: NAU_VET_PER_LSU } });
    }
    if (derived.workers === 0 && derived.lsu >= 50) checks.push({ step: 'costs', key: 'check.noWorkers' });
  }
  if (currency === 'NAD' && derived.workers > 0 && derived.labourMonthly > 0 && derived.labourMonthly < NAMIBIA_MIN_WAGE_MONTHLY) {
    checks.push({ step: 'costs', key: 'check.wageLow', vars: { amount: derived.labourMonthly, min: NAMIBIA_MIN_WAGE_MONTHLY } });
  }

  // ── The veld ──────────────────────────────────────────────────────────────
  const grazing = num(values.grazing_ha);
  if (grazing > 0 && landHectares > 0 && grazing > landHectares * 1.05) {
    checks.push({ step: 'land', key: 'check.grazingOverFarm', vars: { ha: grazing, land: landHectares } });
  }
  const capacity = preview?.land.capacityLsu;
  if (capacity && derived.lsu > capacity * 1.5) {
    checks.push({ step: 'land', key: 'check.overstock', vars: { pct: Math.round((derived.lsu / capacity) * 100) } });
  }

  // ── Loans ─────────────────────────────────────────────────────────────────
  loans.forEach((loan, i) => {
    if (loan.interestRatePct > 25) {
      checks.push({ step: 'money', key: 'check.loanRate', vars: { name: loan.name || String(i + 1), pct: loan.interestRatePct } });
    }
  });

  return checks;
}
