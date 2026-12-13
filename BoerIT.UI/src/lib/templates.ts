/**
 * "Start from a farm like mine": example farms built from the NAU livestock
 * enterprise budgets (2025 prices), scaled to the farmer's veld.
 *
 *  - The herd is the NAU herd, made bigger or smaller so the farm carries what
 *    its veld can (grazing hectares ÷ hectares per LSU for the region).
 *  - Lick and vet are the NAU amounts per LSU, times the new herd's LSU.
 *  - Fuel, repairs, insurance, electricity, admin and workers grow with the
 *    farm's size against the NAU farm (7 500 ha for cattle, 11 000 ha for sheep).
 *
 * Sale prices are not set: the market prices stay in use.
 */

import { herdLsu } from './calculations';

export type Region = 'northEast' | 'centre' | 'southEast';
export type FarmSystem = 'cowWeaner' | 'cowOx' | 'lamb';

/** Hectares one LSU needs in a normal year, roughly the middle of each region's range on the "Your veld" step */
export const REGION_HA_PER_LSU: Record<Region, number> = { northEast: 9, centre: 12, southEast: 18 };

export const REGIONS: Region[] = ['northEast', 'centre', 'southEast'];
export const FARM_SYSTEMS: FarmSystem[] = ['cowWeaner', 'cowOx', 'lamb'];

interface NauBudget {
  species: 'cattle' | 'sheep';
  hectares: number;
  workers: number;
  herd: Record<string, number>;
  /** Yearly amounts, N$ */
  lick: number;
  vet: number;
  fuel: number;
  repairs: number;
  insurance: number;
  electricity: number;
  admin: number;
  params: Record<string, string>;
}

/** The three NAU 2025 enterprise budgets, in BoerIT's terms */
const NAU: Record<FarmSystem, NauBudget> = {
  // 270 cows, 80% weaned; all calves not kept are sold at weaning
  cowWeaner: {
    species: 'cattle', hectares: 7500, workers: 3,
    herd: { cattle_cow: 270, cattle_bull: 11, cattle_heifer: 72 },
    lick: 224957, vet: 54909, fuel: 164757, repairs: 93556, insurance: 37585, electricity: 32050, admin: 98831,
    params: {
      cattle_calving_rate_pct: '83', cattle_calf_mortality_pct: '3', cattle_cow_mortality_pct: '2', cattle_cow_cull_pct: '17',
      cattle_calves_sold_pct: '100', cattle_ox_years: '1', cattle_bull_years: '5', cattle_herd_plan: 'hold',
    },
  },
  // 185 cows, 80% weaned; calves raised and sold to the abattoir as oxen and heifers at about 2½ years
  cowOx: {
    species: 'cattle', hectares: 7500, workers: 3,
    herd: { cattle_cow: 185, cattle_bull: 7, cattle_heifer: 37, cattle_tolly: 111, cattle_ox: 111 },
    lick: 183036, vet: 75876, fuel: 165195, repairs: 91904, insurance: 37585, electricity: 32050, admin: 98831,
    params: {
      cattle_calving_rate_pct: '83', cattle_calf_mortality_pct: '3', cattle_cow_mortality_pct: '2', cattle_cow_cull_pct: '17',
      cattle_calves_sold_pct: '0', cattle_ox_years: '2', cattle_ox_channel: 'abattoir', cattle_ox_carcass_kg: '240',
      cattle_cull_cow_carcass_kg: '240', cattle_bull_years: '5', cattle_herd_plan: 'hold',
    },
  },
  // 2 500 ewes, 90% weaned; lambs not kept sold to the abattoir
  lamb: {
    species: 'sheep', hectares: 11000, workers: 3,
    herd: { sheep_ewe: 2500, sheep_ram: 83, sheep_hogget: 500 },
    lick: 241207, vet: 62965, fuel: 171515, repairs: 156020, insurance: 37585, electricity: 32050, admin: 75013,
    params: {
      sheep_lambing_rate_pct: '95', sheep_lamb_mortality_pct: '5', sheep_ewe_mortality_pct: '5', sheep_ewe_cull_pct: '11',
      sheep_lambs_sold_pct: '100', sheep_lamb_channel: 'abattoir', sheep_herd_plan: 'hold',
    },
  },
};

export interface TemplateResult {
  herd: Record<string, number>;
  params: Record<string, string>;
  lsu: number;
  capacityLsu: number;
}

const roundTo = (v: number, step: number) => Math.round(v / step) * step;

/**
 * A farm like the farmer's: one cattle system and/or sheep, on grazingHa of
 * veld in the given region. With both cattle and sheep the veld is shared half and half.
 */
export function buildTemplate(region: Region, systems: FarmSystem[], grazingHa: number): TemplateResult | null {
  const chosen = systems.filter((s, i) => systems.indexOf(s) === i);
  if (chosen.length === 0 || grazingHa <= 0) return null;

  const haPerLsu = REGION_HA_PER_LSU[region];
  const capacityLsu = grazingHa / haPerLsu;
  const share = 1 / chosen.length;

  const herd: Record<string, number> = {};
  const params: Record<string, string> = {};
  let lick = 0, vet = 0, lsu = 0;
  const fixed = { fuel: 0, repairs: 0, insurance: 0, electricity: 0, admin: 0, workers: 0 };

  for (const system of chosen) {
    const nau = NAU[system];
    const nauLsu = herdLsu(nau.herd);
    const scale = (capacityLsu * share) / nauLsu;
    const scaled = Object.fromEntries(Object.entries(nau.herd).map(([k, n]) => [k, Math.round(n * scale)]));
    Object.assign(herd, scaled);
    Object.assign(params, nau.params);

    const speciesLsu = herdLsu(scaled);
    lsu += speciesLsu;
    lick += (nau.lick / nauLsu) * speciesLsu;
    vet += (nau.vet / nauLsu) * speciesLsu;

    // Fixed costs grow with the farm, but less than in proportion at the extremes
    const size = Math.min(3, Math.max(0.3, grazingHa / nau.hectares));
    fixed.fuel += nau.fuel * size * share;
    fixed.repairs += nau.repairs * size * share;
    fixed.insurance += nau.insurance * size * share;
    fixed.electricity += nau.electricity * size * share;
    fixed.admin += nau.admin * size * share;
    fixed.workers = Math.max(fixed.workers, nau.workers * size);
  }

  // Every bull and ram counts: at least one when there are breeding females
  if (herd.cattle_cow > 0 && !herd.cattle_bull) herd.cattle_bull = 1;
  if (herd.sheep_ewe > 0 && !herd.sheep_ram) herd.sheep_ram = 1;

  Object.assign(params, {
    ha_per_lsu: String(haPerLsu),
    grazing_ha: String(Math.round(grazingHa)),
    feed_cost_amount: '0',
    feed_cost_period: 'month',
    lick_cost_amount: String(roundTo(lick / 12, 100)),
    lick_cost_period: 'month',
    lick_months: 'all',
    vet_cost_amount: String(roundTo(vet / 4, 100)),
    vet_cost_period: 'quarter',
    fuel_cost_annual: String(roundTo(fixed.fuel, 1000)),
    repairs_cost_annual: String(roundTo(fixed.repairs, 1000)),
    insurance_cost_annual: String(roundTo(fixed.insurance, 1000)),
    electricity_cost_annual: String(roundTo(fixed.electricity, 1000)),
    admin_cost_annual: String(roundTo(fixed.admin, 1000)),
    worker_count: String(Math.max(1, Math.round(fixed.workers))),
  });

  return { herd, params, lsu, capacityLsu };
}
