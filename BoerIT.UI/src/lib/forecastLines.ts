/**
 * How forecast lines are shown: their order, their words (from the JSON details
 * the engine stores) and the "how many × what price" under them. Shared by the
 * forecast page and the printable budget.
 */

import { formatCurrency as formatAmount, formatNumber } from '@/lib/utils';
import { useFarmStore } from '@/store/farmStore';
import type { TFunction } from '@/components/PreferencesProvider';
import { SALE_CLASSES } from '@/constants/livestock';
import type { MessageKey } from '@/lib/i18n';
import type { Currency } from '@/types/farm';
import type { CashFlow, ForecastLineItem } from '@/types/forecast';

/** The order lines are listed in, whatever order the server returns them */
export const CATEGORY_ORDER = [
  'Cattle Sales', 'Sheep Sales', 'Feed', 'Lick', 'Veterinary', 'Labour', 'Running Costs', 'Animal Purchases', 'Selling Costs',
  'Finance', 'Household',
];
const KEY_ORDER = [
  'sale',
  'tolliesOnHand', 'calvesSold', 'cullCows', 'oldBulls', 'lambsOnHand', 'lambsSold', 'cullEwes', 'oldRams',
  'labour', 'rations', 'labourOnCost', 'yearlyCost', 'equipment', 'bullsBought', 'ramsBought', 'transport', 'commission', 'levies', 'sellingPct',
  'interest', 'capital', 'living',
];
const YEARLY_ORDER = ['fuel', 'repairs', 'insurance', 'electricity', 'admin'];
const SALE_ORDER = SALE_CLASSES.map((c) => c.key as string);

/** The JSON details stored in a line's description, or null for old plain-text lines */
export function lineDetails(item: ForecastLineItem): Record<string, unknown> | null {
  try {
    const d = JSON.parse(item.description);
    return d && typeof d === 'object' ? d : null;
  } catch {
    return null;
  }
}

function lineSortKey(item: ForecastLineItem): number {
  const d = lineDetails(item);
  const cat = CATEGORY_ORDER.indexOf(item.category);
  const key = d ? KEY_ORDER.indexOf(String(d.k)) : -1;
  const sub = d?.k === 'yearlyCost' ? YEARLY_ORDER.indexOf(String(d.c))
    : d?.k === 'sale' ? SALE_ORDER.indexOf(String(d.c))
    : d?.sp === 'sheep' ? 1 : 0;
  return (cat < 0 ? 99 : cat) * 10000 + (key < 0 ? 99 : key) * 100 + Math.max(sub, 0);
}

export const byLineOrder = (a: ForecastLineItem, b: ForecastLineItem) => lineSortKey(a) - lineSortKey(b);

/** Whole numbers as they are, fractions (bulls replaced over their working life) to 2 decimals */
export const qty = (n: number) => (Number.isInteger(n) ? formatNumber(n) : n.toLocaleString('en-ZA', { maximumFractionDigits: 2 }));

/** January … December (1–12) */
export const monthName = (t: TFunction, month: number) => t(`month.${month}` as MessageKey);

/** The lowest bank balance in a year's cash flow, and the month (1–12) it falls in */
export function lowestBalance(flow: CashFlow): { balance: number; month: number } {
  return flow.months.reduce(
    (low, m, i) => (m.balance < low.balance ? { balance: m.balance, month: i + 1 } : low),
    { balance: Infinity, month: 0 },
  );
}

export function useMoney() {
  const currency: Currency = useFarmStore((s) => s.activeFarm?.currency ?? 'ZAR');
  return (v: number, decimals = 0) => formatAmount(v, currency, decimals);
}

export type Money = ReturnType<typeof useMoney>;

/**
 * Forecast lines carry their details as JSON (see ForecastService.Describe) so
 * they can be shown in the user's language. Forecasts made before that have
 * plain English text, which is shown as it is.
 */
export function describeLine(item: ForecastLineItem, t: TFunction, money: Money): string {
  const d = lineDetails(item);
  if (!d) return item.description;
  const n = (v: unknown) => Number(v) || 0;
  switch (d.k) {
    case 'tolliesOnHand':
    case 'calvesSold':
    case 'lambsOnHand':
    case 'lambsSold':
    case 'cullCows':
    case 'oldBulls':
    case 'cullEwes':
    case 'oldRams':
      return t(`line.${d.k}`, { kg: n(d.kg).toLocaleString('en-ZA'), ppk: money(n(d.ppk), 2) });
    case 'bullsBought':
    case 'ramsBought':
      return t(`line.${d.k}`, { price: money(n(d.price)) });
    case 'transport':
      return t(d.sp === 'sheep' ? 'line.transportSheep' : 'line.transportCattle', { per: money(n(d.per), 2) });
    case 'sale': {
      const text = t('line.sale', {
        name: t(`sale.${String(d.sp)}.${String(d.c)}` as MessageKey),
        channel: t(d.ch === 'abattoir' ? 'line.channel.abattoir' : 'line.channel.auction'),
        kg: n(d.kg).toLocaleString('en-ZA'),
        basis: t(d.b === 'carcass' ? 'sale.basis.carcass' : 'sale.basis.live'),
        ppk: money(n(d.ppk), 2),
      });
      return n(d.mo) >= 1 ? t('line.soldIn', { line: text, month: monthName(t, n(d.mo)) }) : text;
    }
    case 'interest':
      return t('line.interest', { name: String(d.name || t('line.loan')), pct: n(d.pct).toLocaleString('en-ZA'), bal: money(n(d.bal)) });
    case 'capital':
      return t('line.capital', { name: String(d.name || t('line.loan')), left: money(n(d.left)) });
    case 'living':
      return t('line.living');
    case 'equipment':
      return t('line.equipment');
    case 'commission':
    case 'levies':
      return t(`line.${d.k}`, { pct: n(d.pct).toLocaleString('en-ZA'), sales: money(n(d.sales)) });
    case 'sellingPct':
      return t('line.sellingPct', { pct: n(d.pct).toLocaleString('en-ZA'), sales: money(n(d.sales)) });
    case 'periodCost': {
      const name = d.c === 'feed' ? t('line.feed') : d.c === 'lick' ? t('line.lick') : t('line.vet');
      if (n(d.mo) > 0 && n(d.mo) < 12) {
        return t(d.p === 'quarter' ? 'line.costQuarterWinter' : 'line.costMonthWinter', { name, amount: money(n(d.amt)) });
      }
      return t(d.p === 'quarter' ? 'line.costQuarter' : 'line.costMonth', { name, amount: money(n(d.amt)) });
    }
    case 'yearlyCost':
      return t('line.yearlyCost', { name: t(`line.yearly.${String(d.c)}` as MessageKey) });
    case 'labour':
    case 'rations':
      return t(`line.${d.k}`, { n: n(d.n), amount: money(n(d.m)) });
    case 'labourOnCost':
      return t('line.labourOnCost', { pct: n(d.pct).toLocaleString('en-ZA') });
    default:
      return item.description;
  }
}

/** The small "how many × what price" line under a forecast line, or null when there is nothing to multiply */
export function quantityLine(item: ForecastLineItem, t: TFunction, money: Money): string | null {
  const d = lineDetails(item);
  const k = d?.k;
  if (k === 'yearlyCost' || k === 'labourOnCost' || k === 'sellingPct' || k === 'commission' || k === 'levies'
    || k === 'interest' || k === 'capital' || k === 'equipment') return null;
  if (k === 'living') return t('forecast.monthsTimes', { n: qty(item.quantity), price: money(item.unitPrice) });
  if (k === 'periodCost') {
    return d?.pl == null ? null : t('forecast.lsuTimes', { n: qty(item.quantity), price: money(item.unitPrice, 2) });
  }
  if (k === 'labour' || k === 'rations' || item.category === 'Labour') {
    return t('forecast.workersTimes', { n: qty(item.quantity), price: money(item.unitPrice, 2) });
  }
  return t('forecast.animalsTimes', { n: qty(item.quantity), price: money(item.unitPrice, 2) });
}
