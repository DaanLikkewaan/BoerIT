/**
 * lib/calculations.ts
 *
 * Values derived from the farm parameters, shown live while the user fills in
 * the parameter wizard. Mirrors OperatingCostModel and the sale-price maths in
 * BoerIT.Server/BoerIT.Service/Services/ForecastService.cs — keep them in sync.
 */

export type CostPeriod = 'month' | 'quarter';

export const periodsPerYear = (period: CostPeriod) => (period === 'quarter' ? 4 : 12);

function num(raw: string | undefined): number {
  const n = parseFloat(raw ?? '');
  return Number.isFinite(n) ? n : 0;
}

export interface PeriodCostResult {
  amount: number;
  period: CostPeriod;
  annual: number;
  /** Annual cost per animal; null when there are no animals to spread it over */
  perAnimalAnnual: number | null;
}

function periodCost(values: Record<string, string>, prefix: string, headCount: number): PeriodCostResult {
  const amount = num(values[`${prefix}_cost_amount`]);
  const period: CostPeriod = values[`${prefix}_cost_period`] === 'quarter' ? 'quarter' : 'month';
  const annual = amount * periodsPerYear(period);
  return { amount, period, annual, perAnimalAnnual: headCount > 0 ? annual / headCount : null };
}

export function deriveValues(values: Record<string, string>, headCount: number) {
  const tollyWeight = num(values.cattle_tolly_sale_weight_kg);
  const tollyPerKg = num(values.cattle_tolly_price_per_kg);
  const lambWeight = num(values.sheep_lamb_sale_weight_kg);
  const lambPerKg = num(values.sheep_lamb_price_per_kg);

  const feed = periodCost(values, 'feed', headCount);
  const lick = periodCost(values, 'lick', headCount);
  const vet = periodCost(values, 'vet', headCount);

  const workers = num(values.worker_count);
  const labourMonthly = num(values.labour_cost_per_worker_monthly);
  const labourAnnualPerWorker = labourMonthly * 12;
  const labourAnnualTotal = labourAnnualPerWorker * workers;

  const totalAnnualCosts = feed.annual + lick.annual + vet.annual + labourAnnualTotal;

  return {
    tollyPricePerHead: tollyWeight * tollyPerKg,
    lambPricePerHead: lambWeight * lambPerKg,
    feed,
    lick,
    vet,
    workers,
    labourMonthly,
    labourAnnualPerWorker,
    labourAnnualTotal,
    totalAnnualCosts,
    totalPerAnimalAnnual: headCount > 0 ? totalAnnualCosts / headCount : null,
  };
}

export type DerivedValues = ReturnType<typeof deriveValues>;

/** .NET's Math.Round default (round half to even), so the numbers match the forecast */
function roundHalfEven(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

export interface YoungStockSales {
  /** Young born this year that survive */
  alive: number;
  /** Of those, sold in the same year */
  sold: number;
  /** Kept and sold the following year */
  kept: number;
  /** Sold in the first forecast year: young on hand now + this year's sold */
  firstYearCount: number;
  firstYearIncome: number;
}

/**
 * Calves or lambs sold each year — mirrors the cattle / sheep sections of
 * ForecastService.ProjectYear: born = breeders × rate, minus deaths (rounded
 * down); the sold share is sold the same year, the rest the next year.
 */
export function youngStockSales(
  values: Record<string, string>,
  kind: 'cattle' | 'sheep',
  breeders: number,
  onHand: number,
  pricePerHead: number,
): YoungStockSales {
  const [rateKey, deathKey, soldKey, soldDefault] = kind === 'cattle'
    ? ['cattle_calving_rate_pct', 'cattle_calf_mortality_pct', 'cattle_calves_sold_pct', 80]
    : ['sheep_lambing_rate_pct', 'sheep_lamb_mortality_pct', 'sheep_lambs_sold_pct', 70];
  const rate = num(values[rateKey]) / 100;
  const deaths = num(values[deathKey]) / 100;
  const soldShare = Math.min(Math.max(values[soldKey] === undefined ? soldDefault : num(values[soldKey]), 0), 100) / 100;

  const alive = Math.max(0, Math.floor(breeders * rate * (1 - deaths) + 1e-9));
  const sold = roundHalfEven(alive * soldShare);
  const firstYearCount = onHand + sold;
  return {
    alive,
    sold,
    kept: alive - sold,
    firstYearCount,
    firstYearIncome: firstYearCount * Math.round(pricePerHead * 100) / 100,
  };
}
