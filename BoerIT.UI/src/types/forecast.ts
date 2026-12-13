export interface ForecastSummary {
  id: string;
  farmId: string;
  generatedAt: string;
  baseYear: number;
  forecastYears: number;
  status: 'pending' | 'completed' | 'failed';
}

export interface Forecast extends ForecastSummary {
  years: ForecastYear[];
}

export interface ForecastYear {
  id: string;
  year: number;
  totalIncome: number;
  totalExpenses: number;
  netProfit: number;
  /** Large stock units at the start of the year (null on forecasts made before these were added) */
  lsu?: number | null;
  /** Sales income needed to cover all costs */
  breakEvenIncome?: number | null;
  /** How far sales can fall, in percent, before the year makes a loss */
  marginOfSafetyPct?: number | null;
  /** Animals that must be sold to cover all costs (only when one kind of animal is sold) */
  breakEvenHead?: number | null;
  profitPerHa?: number | null;
  /** Animals per class at the start of the year, e.g. { cattle_cow: 120 } */
  herd?: Record<string, number> | null;
  lineItems: ForecastLineItem[];
}

export interface ForecastLineItem {
  id: string;
  category: string;
  enterprise?: 'cattle' | 'sheep' | 'farm' | null;
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
  type: 'income' | 'expense';
}

export interface GenerateForecastPayload {
  forecastYears: number;
}

// ── Preview (setup wizard) ──────────────────────────────────────────────────

/** How one class of animal is sold, and where its price comes from */
export interface SaleTerms {
  saleClass: string;
  channel: 'auction' | 'abattoir';
  basis: 'live' | 'carcass';
  kg: number;
  pricePerKg: number;
  /** True when the farmer typed their own price; otherwise the market price is used */
  ownPrice: boolean;
  marketPricePerKg: number | null;
  grade: string | null;
  source: string | null;
  asOf: string | null;
  pricePerHead: number;
}

export interface SaleLine {
  saleClass: string;
  head: number;
  channel: 'auction' | 'abattoir';
  basis: 'live' | 'carcass';
  kg: number;
  pricePerKg: number;
  pricePerHead: number;
  amount: number;
}

/** What happened to one species in a forecast year */
export interface SpeciesYear {
  species: 'cattle' | 'sheep';
  breeders: number;
  replacements: number;
  young: number;
  older: number;
  sires: number;
  born: number;
  deaths: number;
  culled: number;
  kept: number;
  weanersMaleSold: number;
  weanersFemaleSold: number;
  carried: number;
  grownSold: number;
  siresBought: number;
  siresSold: number;
  breedersNext: number;
  sales: SaleLine[];
  income: number;
  auctionSales: number;
  headSold: number;
}

export interface SpeciesPreview {
  years: SpeciesYear[];
  sales: SaleTerms[];
}

export interface ForecastPreview {
  years: ForecastYear[];
  cattle: SpeciesPreview;
  sheep: SpeciesPreview;
}

export interface PreviewPayload {
  years?: number;
  /** Unsaved values; null clears a saved one (e.g. back to the market price) */
  parameters?: Record<string, string | null>;
  /** Herd counts keyed "species_category"; replaces the saved herd */
  herd?: Record<string, number>;
}
