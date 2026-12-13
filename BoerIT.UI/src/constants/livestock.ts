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
  { value: 'ox' },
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
  cattle_cow: 450, cattle_bull: 750, cattle_tolly: 300, cattle_heifer: 330, cattle_ox: 420,
  sheep_ewe: 55, sheep_ram: 80, sheep_lamb: 30, sheep_hogget: 45,
};
export const KG_PER_LSU = 450;

/** Employer's social security (0.9%) plus ECA (2%) on pay and rations, as in the NAU budgets */
export const LABOUR_ON_COST_PCT = 2.9;

/**
 * Classes of animal sold, in the order they are shown. Mirrors SaleClassDef in
 * ForecastEngine.cs. Each has `<species>_<key>_channel`, `_live_kg` and
 * `_carcass_kg` settings; a farmer's own price is `_price_<channel>` and is only
 * stored when they type one (otherwise the NAU market price applies).
 */
export const SALE_CLASSES = [
  { species: 'cattle', key: 'weaner_m',   channels: ['auction'] },
  { species: 'cattle', key: 'weaner_f',   channels: ['auction'] },
  { species: 'cattle', key: 'ox',         channels: ['auction', 'abattoir'] },
  { species: 'cattle', key: 'cull_cow',   channels: ['auction', 'abattoir'] },
  { species: 'cattle', key: 'old_bull',   channels: ['auction', 'abattoir'] },
  { species: 'sheep',  key: 'lamb',       channels: ['auction', 'abattoir'] },
  { species: 'sheep',  key: 'older_lamb', channels: ['auction', 'abattoir'] },
  { species: 'sheep',  key: 'cull_ewe',   channels: ['auction', 'abattoir'] },
  { species: 'sheep',  key: 'old_ram',    channels: ['auction', 'abattoir'] },
] as const;
export type SaleClass = typeof SALE_CLASSES[number];
export type SaleChannel = 'auction' | 'abattoir';

/** Months a class can be sold in: 1–12, or 0 for spread over the year */
export const SALE_MONTHS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

/** Lick fed only in winter is fed in these months (May to October) */
export const WINTER_MONTHS = [5, 6, 7, 8, 9, 10];

/** Hectares one LSU needs when the farmer has not said. Mirrors ForecastEngine.DefaultHaPerLsu. */
export const DEFAULT_HA_PER_LSU = 15;

/** Typical ox weights (live, carcass) when sold at about 1½ or 2½ years */
export const OX_WEIGHTS = { 1: { live: 400, carcass: 215 }, 2: { live: 480, carcass: 260 } } as const;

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
  { parameterKey: 'cattle_ox_years',                parameterValue: '1',       unit: 'years',       category: 'Cattle Production' },
  // Cattle: cows and bulls
  { parameterKey: 'cattle_cow_mortality_pct',       parameterValue: '2',       unit: '%',           category: 'Cattle Production' },
  { parameterKey: 'cattle_cow_cull_pct',            parameterValue: '15',      unit: '%',           category: 'Cattle Production' },
  { parameterKey: 'cattle_bull_price',              parameterValue: '50000',   unit: '{cur}',       category: 'Cattle Production' },
  { parameterKey: 'cattle_bull_years',              parameterValue: '4',       unit: 'years',       category: 'Cattle Production' },
  { parameterKey: 'cattle_herd_plan',               parameterValue: 'hold',    unit: '',            category: 'Cattle Production' },
  { parameterKey: 'cattle_herd_change_pct',         parameterValue: '5',       unit: '% a year',    category: 'Cattle Production' },
  // Cattle: how each class is sold
  { parameterKey: 'cattle_weaner_m_live_kg',        parameterValue: '230',     unit: 'kg',          category: 'Cattle Sales' },
  { parameterKey: 'cattle_weaner_m_month',          parameterValue: '5',       unit: 'month',       category: 'Cattle Sales' },
  { parameterKey: 'cattle_weaner_f_live_kg',        parameterValue: '210',     unit: 'kg',          category: 'Cattle Sales' },
  { parameterKey: 'cattle_weaner_f_month',          parameterValue: '5',       unit: 'month',       category: 'Cattle Sales' },
  { parameterKey: 'cattle_ox_channel',              parameterValue: 'abattoir', unit: '',           category: 'Cattle Sales' },
  { parameterKey: 'cattle_ox_live_kg',              parameterValue: '400',     unit: 'kg',          category: 'Cattle Sales' },
  { parameterKey: 'cattle_ox_month',                parameterValue: '9',       unit: 'month',       category: 'Cattle Sales' },
  { parameterKey: 'cattle_ox_carcass_kg',           parameterValue: '215',     unit: 'kg',          category: 'Cattle Sales' },
  { parameterKey: 'cattle_cull_cow_channel',        parameterValue: 'abattoir', unit: '',           category: 'Cattle Sales' },
  { parameterKey: 'cattle_cull_cow_live_kg',        parameterValue: '450',     unit: 'kg',          category: 'Cattle Sales' },
  { parameterKey: 'cattle_cull_cow_month',          parameterValue: '6',       unit: 'month',       category: 'Cattle Sales' },
  { parameterKey: 'cattle_cull_cow_carcass_kg',     parameterValue: '225',     unit: 'kg',          category: 'Cattle Sales' },
  { parameterKey: 'cattle_old_bull_channel',        parameterValue: 'abattoir', unit: '',           category: 'Cattle Sales' },
  { parameterKey: 'cattle_old_bull_live_kg',        parameterValue: '750',     unit: 'kg',          category: 'Cattle Sales' },
  { parameterKey: 'cattle_old_bull_month',          parameterValue: '6',       unit: 'month',       category: 'Cattle Sales' },
  { parameterKey: 'cattle_old_bull_carcass_kg',     parameterValue: '400',     unit: 'kg',          category: 'Cattle Sales' },

  // Sheep: lambs
  { parameterKey: 'sheep_lambing_rate_pct',         parameterValue: '90',      unit: '%',           category: 'Sheep Production' },
  { parameterKey: 'sheep_lamb_mortality_pct',       parameterValue: '5',       unit: '%',           category: 'Sheep Production' },
  { parameterKey: 'sheep_lambs_sold_pct',           parameterValue: '70',      unit: '%',           category: 'Sheep Production' },
  // Sheep: ewes and rams
  { parameterKey: 'sheep_ewe_mortality_pct',        parameterValue: '4',       unit: '%',           category: 'Sheep Production' },
  { parameterKey: 'sheep_ewe_cull_pct',             parameterValue: '20',      unit: '%',           category: 'Sheep Production' },
  { parameterKey: 'sheep_ram_price',                parameterValue: '10000',   unit: '{cur}',       category: 'Sheep Production' },
  { parameterKey: 'sheep_ram_years',                parameterValue: '4',       unit: 'years',       category: 'Sheep Production' },
  { parameterKey: 'sheep_herd_plan',                parameterValue: 'hold',    unit: '',            category: 'Sheep Production' },
  { parameterKey: 'sheep_herd_change_pct',          parameterValue: '5',       unit: '% a year',    category: 'Sheep Production' },
  // Sheep: how each class is sold
  { parameterKey: 'sheep_lamb_channel',             parameterValue: 'abattoir', unit: '',           category: 'Sheep Sales' },
  { parameterKey: 'sheep_lamb_live_kg',             parameterValue: '40',      unit: 'kg',          category: 'Sheep Sales' },
  { parameterKey: 'sheep_lamb_carcass_kg',          parameterValue: '18',      unit: 'kg',          category: 'Sheep Sales' },
  { parameterKey: 'sheep_lamb_month',               parameterValue: '0',       unit: 'month',       category: 'Sheep Sales' },
  { parameterKey: 'sheep_older_lamb_channel',       parameterValue: 'abattoir', unit: '',           category: 'Sheep Sales' },
  { parameterKey: 'sheep_older_lamb_live_kg',       parameterValue: '50',      unit: 'kg',          category: 'Sheep Sales' },
  { parameterKey: 'sheep_older_lamb_carcass_kg',    parameterValue: '23',      unit: 'kg',          category: 'Sheep Sales' },
  { parameterKey: 'sheep_older_lamb_month',         parameterValue: '0',       unit: 'month',       category: 'Sheep Sales' },
  { parameterKey: 'sheep_cull_ewe_channel',         parameterValue: 'abattoir', unit: '',           category: 'Sheep Sales' },
  { parameterKey: 'sheep_cull_ewe_live_kg',         parameterValue: '55',      unit: 'kg',          category: 'Sheep Sales' },
  { parameterKey: 'sheep_cull_ewe_carcass_kg',      parameterValue: '25',      unit: 'kg',          category: 'Sheep Sales' },
  { parameterKey: 'sheep_cull_ewe_month',           parameterValue: '0',       unit: 'month',       category: 'Sheep Sales' },
  { parameterKey: 'sheep_old_ram_channel',          parameterValue: 'abattoir', unit: '',           category: 'Sheep Sales' },
  { parameterKey: 'sheep_old_ram_live_kg',          parameterValue: '80',      unit: 'kg',          category: 'Sheep Sales' },
  { parameterKey: 'sheep_old_ram_carcass_kg',       parameterValue: '36',      unit: 'kg',          category: 'Sheep Sales' },
  { parameterKey: 'sheep_old_ram_month',            parameterValue: '0',       unit: 'month',       category: 'Sheep Sales' },

  // Operating costs
  { parameterKey: 'feed_cost_amount',               parameterValue: '5000',    unit: '{cur}',       category: 'Operating Costs' },
  { parameterKey: 'feed_cost_period',               parameterValue: 'month',   unit: '',            category: 'Operating Costs' },
  { parameterKey: 'lick_cost_amount',               parameterValue: '3000',    unit: '{cur}',       category: 'Operating Costs' },
  { parameterKey: 'lick_cost_period',               parameterValue: 'month',   unit: '',            category: 'Operating Costs' },
  { parameterKey: 'vet_cost_amount',                parameterValue: '4000',    unit: '{cur}',       category: 'Operating Costs' },
  { parameterKey: 'vet_cost_period',                parameterValue: 'quarter', unit: '',            category: 'Operating Costs' },
  { parameterKey: 'lick_months',                    parameterValue: 'all',     unit: '',            category: 'Operating Costs' },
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
  { parameterKey: 'auction_commission_pct',         parameterValue: '6',       unit: '%',           category: 'Selling Costs' },
  { parameterKey: 'selling_cost_pct',               parameterValue: '1',       unit: '%',           category: 'Selling Costs' },
  { parameterKey: 'cattle_transport_per_head',      parameterValue: '400',     unit: '{cur} per head', category: 'Selling Costs' },
  { parameterKey: 'sheep_transport_per_head',       parameterValue: '20',      unit: '{cur} per head', category: 'Selling Costs' },

  // Saving for vehicles and equipment
  { parameterKey: 'equipment_reserve_annual',       parameterValue: '30000',   unit: '{cur} per year', category: 'Running Costs' },

  // The veld (grazing hectares is optional: the farm's size is used until the farmer enters it)
  { parameterKey: 'ha_per_lsu',                     parameterValue: '15',      unit: 'ha per LSU',  category: 'Land' },

  // Money: the family, the bank and when sales are paid
  { parameterKey: 'owner_living_monthly',           parameterValue: '0',       unit: '{cur} per month', category: 'Money' },
  { parameterKey: 'opening_bank_balance',           parameterValue: '0',       unit: '{cur}',       category: 'Money' },
  { parameterKey: 'sale_payment_delay_months',      parameterValue: '1',       unit: 'months',      category: 'Money' },

  // Prices and costs going up
  { parameterKey: 'price_inflation_pct',            parameterValue: '4',       unit: '% a year',    category: 'Inflation' },
  { parameterKey: 'cost_inflation_pct',             parameterValue: '5',       unit: '% a year',    category: 'Inflation' },
] as const;

export type DefaultParameter = typeof DEFAULT_PARAMETERS[number];
export type ParameterKey = DefaultParameter['parameterKey'];

export const PARAMETER_DEFS: Record<string, DefaultParameter> = Object.fromEntries(
  DEFAULT_PARAMETERS.map((p) => [p.parameterKey, p]),
);

/**
 * Settings only stored once the farmer enters them. Without one the forecast
 * uses something else: the NAU market price for a sale class, the farm's size
 * for the grazing hectares.
 */
export function optionalParameter(key: string): { unit: string; category: string } {
  if (key === 'grazing_ha') return { unit: 'ha', category: 'Land' };
  return { unit: '{cur} per kg', category: key.startsWith('cattle_') ? 'Cattle Sales' : 'Sheep Sales' };
}
