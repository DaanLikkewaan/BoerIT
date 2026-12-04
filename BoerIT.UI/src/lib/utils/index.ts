/**
 * lib/utils/index.ts
 *
 * Pure utility functions with no side effects.
 * `cn()` is the standard shadcn/ui class merging helper — it combines
 * clsx (conditional classes) and tailwind-merge (deduplicates conflicting
 * Tailwind classes like `p-2 p-4` → `p-4`).
 */

import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { CURRENCIES, type Currency } from '@/types/farm';

/** Merge Tailwind classes safely — use this everywhere instead of template literals */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Format an amount in the farm's currency (ZAR → "R", NAD → "N$").
 * NAD is pegged 1:1 to ZAR, so only the symbol changes — never the amount.
 */
export function formatCurrency(value: number, currency: Currency = 'ZAR', decimals = 0): string {
  const symbol = CURRENCIES.find((c) => c.value === currency)?.symbol ?? 'R';
  const number = new Intl.NumberFormat('en-ZA', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Math.abs(value));
  return `${value < 0 ? '-' : ''}${symbol} ${number}`;
}

/** Currency symbol for a farm currency code */
export function currencySymbol(currency: Currency = 'ZAR'): string {
  return CURRENCIES.find((c) => c.value === currency)?.symbol ?? 'R';
}

/** Format a large number with thousand separators */
export function formatNumber(value: number): string {
  return new Intl.NumberFormat('en-ZA').format(value);
}

/** Format an ISO date string to a readable format, e.g. "03 Dec 2026" / "03 Des. 2026" */
export function formatDate(iso: string, locale = 'en-ZA'): string {
  return new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(iso));
}

/** Get initials from a first and last name */
export function getInitials(firstName: string, lastName: string): string {
  return `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase();
}

/** Convert a camelCase or snake_case key to a human-readable label */
export function toLabel(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (s) => s.toUpperCase())
    .trim();
}
