/**
 * lib/calculations.ts
 *
 * Values derived from the farm parameters, shown live while the user fills in
 * the parameter wizard. Mirrors the first forecast year of ForecastEngine in
 * BoerIT.Server/BoerIT.Service/Forecasting/ForecastEngine.cs — keep them in sync.
 */

import { DEFAULT_WEIGHTS_KG, KG_PER_LSU, LABOUR_ON_COST_PCT, YEARLY_COST_KEYS } from '@/constants/livestock';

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
  /** Annual cost per large stock unit; null when there are no animals to spread it over */
  perLsuAnnual: number | null;
}

function periodCost(values: Record<string, string>, prefix: string, lsu: number): PeriodCostResult {
  const amount = num(values[`${prefix}_cost_amount`]);
  const period: CostPeriod = values[`${prefix}_cost_period`] === 'quarter' ? 'quarter' : 'month';
  const annual = amount * periodsPerYear(period);
  return { amount, period, annual, perLsuAnnual: lsu > 0 ? annual / lsu : null };
}

export function deriveValues(values: Record<string, string>, lsu: number) {
  const tollyWeight = num(values.cattle_tolly_sale_weight_kg);
  const tollyPerKg = num(values.cattle_tolly_price_per_kg);
  const lambWeight = num(values.sheep_lamb_sale_weight_kg);
  const lambPerKg = num(values.sheep_lamb_price_per_kg);

  const feed = periodCost(values, 'feed', lsu);
  const lick = periodCost(values, 'lick', lsu);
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
  const yearlyTotal = YEARLY_COST_KEYS.reduce((s, k) => s + yearly[k], 0);

  const herdCostsAnnual = feed.annual + lick.annual + vet.annual;
  const totalAnnualCosts = herdCostsAnnual + labourAnnualTotal + yearlyTotal;

  return {
    tollyPricePerHead: tollyWeight * tollyPerKg,
    lambPricePerHead: lambWeight * lambPerKg,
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
    lsu,
    totalAnnualCosts,
    totalPerLsuAnnual: lsu > 0 ? totalAnnualCosts / lsu : null,
  };
}

export type DerivedValues = ReturnType<typeof deriveValues>;

/** .NET's Math.Round default (round half to even), so the numbers match the forecast */
function roundHalfEven(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

export interface HerdFlowResult {
  /** Young born this year that survive */
  alive: number;
  /** Breeding females that die this year */
  deaths: number;
  /** Breeding females culled (sold) this year */
  culled: number;
  /** Female young kept to replace the ones that died or were culled */
  kept: number;
  /** Young sold in the same year */
  sold: number;
  /** Young kept and sold the following year */
  carried: number;
  /** Bulls or rams replaced this year (can be a fraction: the cost is spread over their working life) */
  siresReplaced: number;
  /** Price per young animal, per cull and per old sire */
  youngPrice: number;
  cullPrice: number;
  oldSirePrice: number;
  /** Sold in the first forecast year: young on hand now + this year's sold */
  firstYearYoung: number;
  /** All animal sales in the first year: young, culls and old sires */
  firstYearIncome: number;
}

/**
 * What happens to one breeding herd in the first forecast year — mirrors
 * HerdFlow.For and ForecastEngine.SimulateSpecies on the server.
 */
export function herdFlow(
  values: Record<string, string>,
  kind: 'cattle' | 'sheep',
  breeders: number,
  sires: number,
  youngOnHand: number,
): HerdFlowResult {
  const keys = kind === 'cattle'
    ? {
        rate: 'cattle_calving_rate_pct', young: 'cattle_calf_mortality_pct', sold: 'cattle_calves_sold_pct', soldDefault: 80,
        weight: 'cattle_tolly_sale_weight_kg', ppk: 'cattle_tolly_price_per_kg',
        mort: 'cattle_cow_mortality_pct', cull: 'cattle_cow_cull_pct', cullKg: 'cattle_cull_cow_weight_kg', cullPpk: 'cattle_cull_cow_price_per_kg',
        sireYears: 'cattle_bull_years', sireKey: 'cattle_bull',
      }
    : {
        rate: 'sheep_lambing_rate_pct', young: 'sheep_lamb_mortality_pct', sold: 'sheep_lambs_sold_pct', soldDefault: 70,
        weight: 'sheep_lamb_sale_weight_kg', ppk: 'sheep_lamb_price_per_kg',
        mort: 'sheep_ewe_mortality_pct', cull: 'sheep_ewe_cull_pct', cullKg: 'sheep_cull_ewe_weight_kg', cullPpk: 'sheep_cull_ewe_price_per_kg',
        sireYears: 'sheep_ram_years', sireKey: 'sheep_ram',
      };

  const soldShare = Math.min(Math.max(values[keys.sold] === undefined ? keys.soldDefault : num(values[keys.sold]), 0), 100) / 100;
  const alive = Math.max(0, Math.floor(breeders * (num(values[keys.rate]) / 100) * (1 - num(values[keys.young]) / 100) + 1e-9));
  const deaths = roundHalfEven(breeders * num(values[keys.mort]) / 100);
  const culled = Math.max(0, Math.min(roundHalfEven(breeders * num(values[keys.cull]) / 100), breeders - deaths));
  const kept = Math.min(Math.floor(alive / 2), deaths + culled);
  const forSale = alive - kept;
  const sold = roundHalfEven(forSale * soldShare);
  const sireYears = num(values[keys.sireYears]);
  const siresReplaced = sireYears > 0 ? Math.round((sires / sireYears) * 100) / 100 : 0;

  const round2 = (v: number) => Math.round(v * 100) / 100;
  const youngPrice = round2(num(values[keys.weight]) * round2(num(values[keys.ppk])));
  const cullPpk = round2(num(values[keys.cullPpk]));
  const cullPrice = round2(num(values[keys.cullKg]) * cullPpk);
  const oldSirePrice = round2((DEFAULT_WEIGHTS_KG[keys.sireKey] ?? 0) * cullPpk);

  const firstYearYoung = youngOnHand + sold;
  return {
    alive, deaths, culled, kept, sold, carried: forSale - sold, siresReplaced,
    youngPrice, cullPrice, oldSirePrice,
    firstYearYoung,
    firstYearIncome: round2(firstYearYoung * youngPrice + culled * cullPrice + siresReplaced * oldSirePrice),
  };
}
