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
  /** LSU the grazing can carry (null on forecasts made before phase 3) */
  capacityLsu?: number | null;
  /** Kg of live animal produced per hectare of grazing */
  kgPerHa?: number | null;
  /** Profit less loan capital repaid and the family's living costs */
  cashLeft?: number | null;
  /** Bank balance at the start of the year and at the end of each month */
  cashFlow?: CashFlow | null;
  lineItems: ForecastLineItem[];
}

export interface MonthCash {
  in: number;
  out: number;
  balance: number;
}

export interface CashFlow {
  opening: number;
  /** January to December */
  months: MonthCash[];
}

export interface ForecastLineItem {
  id: string;
  category: string;
  enterprise?: 'cattle' | 'sheep' | 'farm' | null;
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
  /** cash: money paid out that is not a cost of farming (loan capital, family living costs) */
  type: 'income' | 'expense' | 'cash';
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
  /** Live weight, whatever the channel */
  liveKg: number;
  /** Month usually sold, 1–12; 0 = spread over the year */
  month: number;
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
  month: number;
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
  liveKgSold: number;
}

export interface SpeciesPreview {
  years: SpeciesYear[];
  sales: SaleTerms[];
}

/** The veld: hectares grazed, hectares one LSU needs, and how many LSU that carries */
export interface LandSummary {
  grazingHa: number;
  haPerLsu: number;
  capacityLsu: number | null;
}

/** What one loan costs in one forecast year */
export interface LoanYear {
  start: number;
  interest: number;
  capital: number;
  end: number;
}

export interface ForecastPreview {
  years: ForecastYear[];
  land: LandSummary;
  /** Per loan, in the order sent: interest and capital paid each year */
  loans: LoanYear[][];
  cattle: SpeciesPreview;
  sheep: SpeciesPreview;
}

export interface PreviewPayload {
  years?: number;
  /** Unsaved values; null clears a saved one (e.g. back to the market price) */
  parameters?: Record<string, string | null>;
  /** Herd counts keyed "species_category"; replaces the saved herd */
  herd?: Record<string, number>;
  /** Replaces the saved loans */
  loans?: Loan[];
}

/** A loan the farm is paying off. paymentMonth 0 = every month, 1–12 = once a year in that month */
export interface Loan {
  name: string;
  balance: number;
  interestRatePct: number;
  yearsLeft: number;
  paymentMonth: number;
}

// ── "What if?" scenarios ────────────────────────────────────────────────────

/** A drought in one calendar year; percentages are left at the server's defaults when not sent */
export interface DroughtSettings {
  year: number;
  weaningDropPct: number;
  feedIncreasePct: number;
  extraCullPct: number;
  priceDropPct: number;
}

/** A foot-and-mouth standstill: no sales for some months from a month in a calendar year */
export interface StandstillSettings {
  year: number;
  startMonth: number;
  months: number;
  priceDropPct: number;
  feedIncreasePct: number;
}

export interface ScenarioRequest {
  key: string;
  priceChangePct?: number;
  drought?: DroughtSettings;
  standstill?: StandstillSettings;
  cattleSystem?: 'weaners' | 'oxen';
}

export interface ComparePayload {
  years: number;
  scenarios: ScenarioRequest[];
}

/** One year of a scenario in short. Months are 1–12. */
export interface ScenarioYear {
  year: number;
  income: number;
  expenses: number;
  profit: number;
  cashLeft: number | null;
  lsu: number | null;
  closingBalance: number | null;
  lowestBalance: number | null;
  lowestMonth: number | null;
  headSold: number;
}

export interface CompareResult {
  baseYear: number;
  scenarios: { key: string; years: ScenarioYear[] }[];
}
