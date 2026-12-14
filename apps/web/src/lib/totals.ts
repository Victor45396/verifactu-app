/**
 * Càlcul de totals a la interfície. Fa servir el mateix motor que el servidor
 * (@verifactu/billing, aritmètica decimal exacta), de manera que el que es veu en editar
 * coincideix al cèntim amb el que es desa en emetre. Aquí només es converteix a number
 * per mostrar-ho.
 */
import { computeTotals as engineTotals, computeLine, fmt2 } from '@verifactu/billing';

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
  /** Import total de la factura (base + quotes + recàrrec). És l'ImporteTotal del registre. */
  invoiceTotal: number;
  /** Import a cobrar: total de la factura menys la retenció. */
  payable: number;
  buckets: TaxBucket[];
}

export const round2 = (v: number) => Number(fmt2(String(Number.isFinite(v) ? v : 0)));

const toEngine = (l: LineInput) => ({
  description: '-',
  quantity: Number.isFinite(l.quantity) ? l.quantity : 0,
  unitPrice: Number.isFinite(l.unitPrice) ? l.unitPrice : 0,
  discountPct: Number.isFinite(l.discountPct) ? l.discountPct : 0,
  taxRate: Number.isFinite(l.taxRate) ? l.taxRate : 0,
  surchargeRate: l.surchargeRate ?? 0,
});

export function lineBase(l: LineInput): number {
  return Number(computeLine(toEngine(l)).lineBase);
}

export function computeTotals(lines: LineInput[], withholdingPct = 0): Totals {
  const t = engineTotals(lines.map(toEngine), Number.isFinite(withholdingPct) ? withholdingPct : 0);
  return {
    base: Number(t.base),
    tax: Number(t.tax),
    surcharge: Number(t.surcharge),
    withholding: Number(t.withholding),
    invoiceTotal: Number(t.invoiceTotal),
    payable: Number(t.payable),
    buckets: t.breakdown.map((b) => ({ rate: Number(b.taxRate), surchargeRate: Number(b.surchargeRate), base: Number(b.base), tax: Number(b.tax), surcharge: Number(b.surcharge) })),
  };
}

/** Import que ha de pagar el client d'un document ja calculat. */
export function payableOf(d: { grandTotal: number; withholdingTotal: number }): number {
  return round2(d.grandTotal - d.withholdingTotal);
}

/** Import pendent de cobrament. */
export function pendingOf(d: { grandTotal: number; withholdingTotal: number; paidAmount: number }): number {
  return round2(payableOf(d) - d.paidAmount);
}
