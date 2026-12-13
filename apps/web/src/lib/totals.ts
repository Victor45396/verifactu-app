/**
 * Càlcul previ de totals per a la vista d'edició.
 * El càlcul definitiu el fa el motor de facturació al servidor (fase 5);
 * aquesta funció només serveix per mostrar els imports mentre s'edita.
 */
export interface LineInput {
  quantity: number;
  unitPrice: number;
  discountPct: number;
  taxRate: number;
  surchargeRate?: number;
}

export interface TaxBucket {
  rate: number;
  surchargeRate: number;
  base: number;
  tax: number;
  surcharge: number;
}

export interface Totals {
  base: number;
  tax: number;
  surcharge: number;
  withholding: number;
  total: number;
  buckets: TaxBucket[];
}

export const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

export function lineBase(l: LineInput): number {
  return round2(l.quantity * l.unitPrice * (1 - l.discountPct / 100));
}

export function computeTotals(lines: LineInput[], withholdingPct = 0): Totals {
  const map = new Map<string, TaxBucket>();
  for (const l of lines) {
    const key = `${l.taxRate}|${l.surchargeRate ?? 0}`;
    const b = map.get(key) ?? { rate: l.taxRate, surchargeRate: l.surchargeRate ?? 0, base: 0, tax: 0, surcharge: 0 };
    b.base = round2(b.base + lineBase(l));
    map.set(key, b);
  }
  const buckets = [...map.values()]
    .map((b) => ({ ...b, tax: round2((b.base * b.rate) / 100), surcharge: round2((b.base * b.surchargeRate) / 100) }))
    .sort((a, b) => b.rate - a.rate);
  const base = round2(buckets.reduce((s, b) => s + b.base, 0));
  const tax = round2(buckets.reduce((s, b) => s + b.tax, 0));
  const surcharge = round2(buckets.reduce((s, b) => s + b.surcharge, 0));
  const withholding = round2((base * withholdingPct) / 100);
  return { base, tax, surcharge, withholding, total: round2(base + tax + surcharge - withholding), buckets };
}
