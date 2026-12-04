/**
 * constants/livestock.ts
 *
 * Single source of truth for all livestock and parameter metadata.
 * Centralising these means the forms and labels update everywhere
 * when you add a new category — no hunting through components.
 */

export const CATTLE_CATEGORIES = [
  { value: 'cow' },
  { value: 'bull' },
  { value: 'tolly' },
  { value: 'heifer' },
] as const;

export const SHEEP_CATEGORIES = [
  { value: 'ewe' },
  { value: 'ram' },
  { value: 'lamb' },
  { value: 'hogget' },
] as const;

export const ALL_CATEGORIES = [...CATTLE_CATEGORIES, ...SHEEP_CATEGORIES];

/**
 * Farm parameters captured by the parameter wizard. Defaults mirror the
 * fallbacks in BoerIT.Server/BoerIT.Service/Services/ForecastService.cs.
 *
 * Labels and hints for each key are in lib/i18n (`param.<key>.label` / `.hint`).
 * `unit` is stored with the value; `{cur}` is replaced with the currency code.
 * Feed, lick and vet are farm-wide totals per month or quarter (`*_cost_period`);
 * the forecast converts them to an annual cost per animal.
 */
export const DEFAULT_PARAMETERS = [
  // Cattle production
  { parameterKey: 'cattle_calving_rate_pct',        parameterValue: '85',      unit: '%',           category: 'Cattle Production' },
  { parameterKey: 'cattle_calf_mortality_pct',      parameterValue: '3',       unit: '%',           category: 'Cattle Production' },
  { parameterKey: 'cattle_calves_sold_pct',         parameterValue: '80',      unit: '%',           category: 'Cattle Production' },
  { parameterKey: 'cattle_tolly_sale_weight_kg',    parameterValue: '230',     unit: 'kg',          category: 'Cattle Production' },
  { parameterKey: 'cattle_tolly_price_per_kg',      parameterValue: '37',      unit: '{cur} per kg', category: 'Cattle Production' },

  // Sheep production
  { parameterKey: 'sheep_lambing_rate_pct',         parameterValue: '90',      unit: '%',           category: 'Sheep Production' },
  { parameterKey: 'sheep_lamb_mortality_pct',       parameterValue: '5',       unit: '%',           category: 'Sheep Production' },
  { parameterKey: 'sheep_lambs_sold_pct',           parameterValue: '70',      unit: '%',           category: 'Sheep Production' },
  { parameterKey: 'sheep_lamb_sale_weight_kg',      parameterValue: '40',      unit: 'kg',          category: 'Sheep Production' },
  { parameterKey: 'sheep_lamb_price_per_kg',        parameterValue: '30',      unit: '{cur} per kg', category: 'Sheep Production' },

  // Operating costs
  { parameterKey: 'feed_cost_amount',               parameterValue: '5000',    unit: '{cur}',       category: 'Operating Costs' },
  { parameterKey: 'feed_cost_period',               parameterValue: 'month',   unit: '',            category: 'Operating Costs' },
  { parameterKey: 'lick_cost_amount',               parameterValue: '3000',    unit: '{cur}',       category: 'Operating Costs' },
  { parameterKey: 'lick_cost_period',               parameterValue: 'month',   unit: '',            category: 'Operating Costs' },
  { parameterKey: 'vet_cost_amount',                parameterValue: '4000',    unit: '{cur}',       category: 'Operating Costs' },
  { parameterKey: 'vet_cost_period',                parameterValue: 'quarter', unit: '',            category: 'Operating Costs' },
  { parameterKey: 'labour_cost_per_worker_monthly', parameterValue: '6000',    unit: '{cur} per month', category: 'Operating Costs' },
  { parameterKey: 'worker_count',                   parameterValue: '2',       unit: 'workers',     category: 'Operating Costs' },
] as const;

export type DefaultParameter = typeof DEFAULT_PARAMETERS[number];
export type ParameterKey = DefaultParameter['parameterKey'];

export const PARAMETER_DEFS: Record<string, DefaultParameter> = Object.fromEntries(
  DEFAULT_PARAMETERS.map((p) => [p.parameterKey, p]),
);
