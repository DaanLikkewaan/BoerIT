export type Currency = 'ZAR' | 'NAD';

export const CURRENCIES: { value: Currency; label: string; symbol: string }[] = [
  { value: 'ZAR', label: 'South African Rand (R)', symbol: 'R' },
  { value: 'NAD', label: 'Namibian Dollar (N$)', symbol: 'N$' },
];

export interface Farm {
  id: string;
  userId: string;
  name: string;
  description?: string;
  location?: string;
  landHectares: number;
  currency: Currency;
  createdAt: string;
  updatedAt?: string;
}

export interface CreateFarmPayload {
  name: string;
  description?: string;
  location?: string;
  landHectares: number;
  currency: Currency;
}

export interface UpdateFarmPayload extends CreateFarmPayload {}
