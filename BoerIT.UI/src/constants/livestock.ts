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
 * Typical live mass per animal class (kg). Used to work out large stock units
 * (LSU = live mass ÷ 450 kg), so that a cow carries more of the feed, lick and
 * vet costs than a lamb. Mirrors ForecastEngine.DefaultWeightsKg on the server.
 */
export const DEFAULT_WEIGHTS_KG: Record<string, number> = {
  cattle_cow: 450, cattle_bull: 750, cattle_tolly: 200, cattle_heifer: 330,
  sheep_ewe: 55, sheep_ram: 80, sheep_lamb: 25, sheep_hogget: 45,
};
export const KG_PER_LSU = 450;

/** Employer's social security (0.9%) plus ECA (2%) on pay and rations, as in the NAU budgets */
export const LABOUR_ON_COST_PCT = 2.9;

/** Running costs entered as one amount a year (`<key>_cost_annual`) */
export const YEARLY_COST_KEYS = ['fuel', 'repairs', 'insurance', 'electricity', 'admin'] as const;

/**
 * Farm parameters captured by the parameter wizard. Defaults mirror the
 * fallbacks in BoerIT.Server/BoerIT.Service/Forecasting/ForecastEngine.cs.
 *
 * Labels and hints for each key are in lib/i18n (`param.<key>.label` / `.hint`).
 * `unit` is stored with the value; `{cur}` is replaced with the currency code.
 * Feed, lick and vet are farm-wide totals per month or quarter (`*_cost_period`);
 * the forecast shares them out per large stock unit (LSU).
 */
export const DEFAULT_PARAMETERS = [
  // Cattle: calves
  { parameterKey: 'cattle_calving_rate_pct',        parameterValue: '85',      unit: '%',           category: 'Cattle Production' },
  { parameterKey: 'cattle_calf_mortality_pct',      parameterValue: '3',       unit: '%',           category: 'Cattle Production' },
  { parameterKey: 'cattle_calves_sold_pct',         parameterValue: '80',      unit: '%',           category: 'Cattle Production' },
  { parameterKey: 'cattle_tolly_sale_weight_kg',    parameterValue: '230',     unit: 'kg',          category: 'Cattle Production' },
  { parameterKey: 'cattle_tolly_price_per_kg',      parameterValue: '37',      unit: '{cur} per kg', category: 'Cattle Production' },
  // Cattle: cows and bulls
  { parameterKey: 'cattle_cow_mortality_pct',       parameterValue: '2',       unit: '%',           category: 'Cattle Production' },
  { parameterKey: 'cattle_cow_cull_pct',            parameterValue: '15',      unit: '%',           category: 'Cattle Production' },
  { parameterKey: 'cattle_cull_cow_weight_kg',      parameterValue: '450',     unit: 'kg',          category: 'Cattle Production' },
  { parameterKey: 'cattle_cull_cow_price_per_kg',   parameterValue: '28',      unit: '{cur} per kg', category: 'Cattle Production' },
  { parameterKey: 'cattle_bull_price',              parameterValue: '50000',   unit: '{cur}',       category: 'Cattle Production' },
  { parameterKey: 'cattle_bull_years',              parameterValue: '4',       unit: 'years',       category: 'Cattle Production' },

  // Sheep: lambs
  { parameterKey: 'sheep_lambing_rate_pct',         parameterValue: '90',      unit: '%',           category: 'Sheep Production' },
  { parameterKey: 'sheep_lamb_mortality_pct',       parameterValue: '5',       unit: '%',           category: 'Sheep Production' },
  { parameterKey: 'sheep_lambs_sold_pct',           parameterValue: '70',      unit: '%',           category: 'Sheep Production' },
  { parameterKey: 'sheep_lamb_sale_weight_kg',      parameterValue: '40',      unit: 'kg',          category: 'Sheep Production' },
  { parameterKey: 'sheep_lamb_price_per_kg',        parameterValue: '30',      unit: '{cur} per kg', category: 'Sheep Production' },
  // Sheep: ewes and rams
  { parameterKey: 'sheep_ewe_mortality_pct',        parameterValue: '4',       unit: '%',           category: 'Sheep Production' },
  { parameterKey: 'sheep_ewe_cull_pct',             parameterValue: '20',      unit: '%',           category: 'Sheep Production' },
  { parameterKey: 'sheep_cull_ewe_weight_kg',       parameterValue: '55',      unit: 'kg',          category: 'Sheep Production' },
  { parameterKey: 'sheep_cull_ewe_price_per_kg',    parameterValue: '26',      unit: '{cur} per kg', category: 'Sheep Production' },
  { parameterKey: 'sheep_ram_price',                parameterValue: '10000',   unit: '{cur}',       category: 'Sheep Production' },
  { parameterKey: 'sheep_ram_years',                parameterValue: '4',       unit: 'years',       category: 'Sheep Production' },

  // Operating costs
  { parameterKey: 'feed_cost_amount',               parameterValue: '5000',    unit: '{cur}',       category: 'Operating Costs' },
  { parameterKey: 'feed_cost_period',               parameterValue: 'month',   unit: '',            category: 'Operating Costs' },
  { parameterKey: 'lick_cost_amount',               parameterValue: '3000',    unit: '{cur}',       category: 'Operating Costs' },
  { parameterKey: 'lick_cost_period',               parameterValue: 'month',   unit: '',            category: 'Operating Costs' },
  { parameterKey: 'vet_cost_amount',                parameterValue: '4000',    unit: '{cur}',       category: 'Operating Costs' },
  { parameterKey: 'vet_cost_period',                parameterValue: 'quarter', unit: '',            category: 'Operating Costs' },
  { parameterKey: 'labour_cost_per_worker_monthly', parameterValue: '3500',    unit: '{cur} per month', category: 'Operating Costs' },
  { parameterKey: 'ration_per_worker_monthly',      parameterValue: '650',     unit: '{cur} per month', category: 'Operating Costs' },
  { parameterKey: 'worker_count',                   parameterValue: '2',       unit: 'workers',     category: 'Operating Costs' },

  // Other running costs, a year
  { parameterKey: 'fuel_cost_annual',               parameterValue: '60000',   unit: '{cur} per year', category: 'Running Costs' },
  { parameterKey: 'repairs_cost_annual',            parameterValue: '40000',   unit: '{cur} per year', category: 'Running Costs' },
  { parameterKey: 'insurance_cost_annual',          parameterValue: '20000',   unit: '{cur} per year', category: 'Running Costs' },
  { parameterKey: 'electricity_cost_annual',        parameterValue: '15000',   unit: '{cur} per year', category: 'Running Costs' },
  { parameterKey: 'admin_cost_annual',              parameterValue: '40000',   unit: '{cur} per year', category: 'Running Costs' },

  // Selling costs
  { parameterKey: 'selling_cost_pct',               parameterValue: '7',       unit: '%',           category: 'Selling Costs' },
  { parameterKey: 'cattle_transport_per_head',      parameterValue: '400',     unit: '{cur} per head', category: 'Selling Costs' },
  { parameterKey: 'sheep_transport_per_head',       parameterValue: '20',      unit: '{cur} per head', category: 'Selling Costs' },

  // Prices and costs going up
  { parameterKey: 'price_inflation_pct',            parameterValue: '4',       unit: '% a year',    category: 'Inflation' },
  { parameterKey: 'cost_inflation_pct',             parameterValue: '5',       unit: '% a year',    category: 'Inflation' },
] as const;

export type DefaultParameter = typeof DEFAULT_PARAMETERS[number];
export type ParameterKey = DefaultParameter['parameterKey'];

export const PARAMETER_DEFS: Record<string, DefaultParameter> = Object.fromEntries(
  DEFAULT_PARAMETERS.map((p) => [p.parameterKey, p]),
);
