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
