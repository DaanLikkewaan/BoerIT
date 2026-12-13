/**
 * lib/calculations.ts
 *
 * Cost totals worked out from the farm parameters, shown instantly while the
 * user types in the setup wizard. This is plain adding up of what they typed;
 * the herd flow and sales come from the server's forecast engine through the
 * preview endpoint (see usePreview in the wizard), so they can't drift apart.
 */

import { DEFAULT_WEIGHTS_KG, KG_PER_LSU, LABOUR_ON_COST_PCT, WINTER_MONTHS, YEARLY_COST_KEYS } from '@/constants/livestock';

export type CostPeriod = 'month' | 'quarter';
export type YearlyCostKey = typeof YEARLY_COST_KEYS[number];

export const periodsPerYear = (period: CostPeriod) => (period === 'quarter' ? 4 : 12);

function num(raw: string | undefined): number {
  const n = parseFloat(raw ?? '');
  return Number.isFinite(n) ? n : 0;
}

/** Large stock units for a herd keyed "species_category" (LSU = live mass ÷ 450 kg) */
export function herdLsu(counts: Record<string, number>): number {
  return Object.entries(counts).reduce((sum, [key, n]) => sum + n * (DEFAULT_WEIGHTS_KG[key] ?? 0), 0) / KG_PER_LSU;
}

export interface PeriodCostResult {
  amount: number;
  period: CostPeriod;
  annual: number;
  /** Months of the year it is paid for (lick fed only in winter: 6) */
  months: number;
  /** Annual cost per large stock unit; null when there are no animals to spread it over */
  perLsuAnnual: number | null;
}

function periodCost(values: Record<string, string>, prefix: string, lsu: number, months = 12): PeriodCostResult {
  const amount = num(values[`${prefix}_cost_amount`]);
  const period: CostPeriod = values[`${prefix}_cost_period`] === 'quarter' ? 'quarter' : 'month';
  // A quarter is 3 months: lick fed 6 months a year is paid for 2 quarters
  const annual = amount * (period === 'quarter' ? months / 3 : months);
  return { amount, period, annual, months, perLsuAnnual: lsu > 0 ? annual / lsu : null };
}

export function deriveValues(values: Record<string, string>, lsu: number) {
  const feed = periodCost(values, 'feed', lsu);
  const lick = periodCost(values, 'lick', lsu, values.lick_months === 'winter' ? WINTER_MONTHS.length : 12);
  const vet = periodCost(values, 'vet', lsu);

  const workers = num(values.worker_count);
  const labourMonthly = num(values.labour_cost_per_worker_monthly);
  const rationMonthly = num(values.ration_per_worker_monthly);
  const labourAnnualPerWorker = labourMonthly * 12;
  const wagesAnnual = labourAnnualPerWorker * workers;
  const rationsAnnual = rationMonthly * 12 * workers;
  const labourOnCost = Math.round((wagesAnnual + rationsAnnual) * LABOUR_ON_COST_PCT) / 100;
  const labourAnnualTotal = wagesAnnual + rationsAnnual + labourOnCost;

  const yearly = Object.fromEntries(
    YEARLY_COST_KEYS.map((k) => [k, num(values[`${k}_cost_annual`])]),
  ) as Record<YearlyCostKey, number>;
  const equipmentReserve = num(values.equipment_reserve_annual);
  const yearlyTotal = YEARLY_COST_KEYS.reduce((s, k) => s + yearly[k], 0);

  const herdCostsAnnual = feed.annual + lick.annual + vet.annual;
  const totalAnnualCosts = herdCostsAnnual + labourAnnualTotal + yearlyTotal + equipmentReserve;

  return {
    feed,
    lick,
    vet,
    workers,
    labourMonthly,
    rationMonthly,
    labourAnnualPerWorker,
    wagesAnnual,
    rationsAnnual,
    labourOnCost,
    labourAnnualTotal,
    yearly,
    yearlyTotal,
    equipmentReserve,
    lsu,
    totalAnnualCosts,
    totalPerLsuAnnual: lsu > 0 ? totalAnnualCosts / lsu : null,
  };
}

export type DerivedValues = ReturnType<typeof deriveValues>;
