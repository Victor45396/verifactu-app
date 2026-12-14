/**
 * Càlcul de línies, desglossament d'impostos i totals.
 *
 * Criteri d'arrodoniment:
 *  1. La base de cada línia = quantitat × preu × (1 − descompte), arrodonida al cèntim.
 *  2. Les línies s'agrupen per (impost, règim, qualificació o exempció, tipus, recàrrec):
 *     la base de cada grup és la suma de bases de línia.
 *  3. La quota de cada grup = base del grup × tipus, arrodonida al cèntim. Els totals del
 *     document són la suma dels grups. La quota per línia només és informativa.
 *  4. La retenció (IRPF) es calcula sobre la base total i no forma part de l'import de la
 *     factura: només redueix l'import a cobrar.
 *
 * El RD 1619/2012 (art. 6.1.g i 6.1.h) exigeix consignar la base, el tipus i la quota per cada
 * tipus impositiu diferent; el desglossament reprodueix aquesta agrupació.
 */
import { cents, d, Dec, fmt2, sum } from './money.js';
import type {
  ComputedLine, DocumentTotals, ExemptionCause, LineInput, OperationQualification, TaxBreakdown, TaxType,
} from './types.js';

const HUNDRED = new Dec(100);

/** Indica si la línia no meritja quota: exempta, no subjecta o amb inversió del subjecte passiu. */
export function lineHasNoTax(l: { exemptionCause?: ExemptionCause | null; operationQualification?: OperationQualification | null }): boolean {
  if (l.exemptionCause) return true;
  return l.operationQualification === 'N1' || l.operationQualification === 'N2' || l.operationQualification === 'S2';
}

export function computeLine(l: LineInput): ComputedLine {
  const quantity = d(l.quantity);
  const unitPrice = d(l.unitPrice);
  const discountPct = d(l.discountPct ?? 0);
  const taxRate = d(l.taxRate);
  const surchargeRate = d(l.surchargeRate ?? 0);
  const exemptionCause = l.exemptionCause ?? null;
  const operationQualification = exemptionCause ? null : (l.operationQualification ?? 'S1');
  const noTax = lineHasNoTax({ exemptionCause, operationQualification });

  const base = cents(quantity.times(unitPrice).times(HUNDRED.minus(discountPct)).div(HUNDRED));
  const tax = noTax ? new Dec(0) : cents(base.times(taxRate).div(HUNDRED));
  const surcharge = noTax ? new Dec(0) : cents(base.times(surchargeRate).div(HUNDRED));

  return {
    description: l.description,
    quantity: quantity.toString(),
    unitPrice: unitPrice.toString(),
    discountPct: discountPct.toFixed(2),
    taxType: l.taxType ?? '01',
    taxRate: noTax ? '0.00' : taxRate.toFixed(2),
    surchargeRate: noTax ? '0.00' : surchargeRate.toFixed(2),
    operationQualification,
    exemptionCause,
    regimeKey: l.regimeKey ?? '01',
    lineBase: fmt2(base),
    lineTax: fmt2(tax),
    lineSurcharge: fmt2(surcharge),
  };
}

function bucketKey(l: ComputedLine): string {
  return [l.taxType, l.regimeKey, l.operationQualification ?? '', l.exemptionCause ?? '', l.taxRate, l.surchargeRate].join('|');
}

export function computeBreakdown(lines: ComputedLine[]): TaxBreakdown[] {
  const groups = new Map<string, { first: ComputedLine; base: Dec }>();
  for (const l of lines) {
    const k = bucketKey(l);
    const g = groups.get(k);
    if (g) g.base = g.base.plus(d(l.lineBase));
    else groups.set(k, { first: l, base: d(l.lineBase) });
  }
  const result: TaxBreakdown[] = [];
  for (const { first, base } of groups.values()) {
    const noTax = lineHasNoTax(first);
    const rate = d(first.taxRate);
    const sRate = d(first.surchargeRate);
    result.push({
      taxType: first.taxType as TaxType,
      regimeKey: first.regimeKey,
      operationQualification: first.operationQualification,
      exemptionCause: first.exemptionCause,
      taxRate: first.taxRate,
      surchargeRate: first.surchargeRate,
      base: fmt2(base),
      tax: noTax ? '0.00' : fmt2(base.times(rate).div(HUNDRED)),
      surcharge: noTax ? '0.00' : fmt2(base.times(sRate).div(HUNDRED)),
    });
  }
  // Ordre estable: primer per impost, després tipus descendent.
  return result.sort((a, b) =>
    a.taxType.localeCompare(b.taxType) ||
    d(b.taxRate).comparedTo(d(a.taxRate)) ||
    d(a.surchargeRate).comparedTo(d(b.surchargeRate)) ||
    (a.exemptionCause ?? '').localeCompare(b.exemptionCause ?? '') ||
    (a.operationQualification ?? '').localeCompare(b.operationQualification ?? ''));
}

export function computeTotals(lines: LineInput[], withholdingPct: string | number = 0): DocumentTotals {
  const computed = lines.map(computeLine);
  const breakdown = computeBreakdown(computed);
  const base = sum(breakdown.map((b) => b.base));
  const tax = sum(breakdown.map((b) => b.tax));
  const surcharge = sum(breakdown.map((b) => b.surcharge));
  const wPct = d(withholdingPct);
  const withholding = cents(base.times(wPct).div(HUNDRED));
  const invoiceTotal = base.plus(tax).plus(surcharge);
  return {
    lines: computed,
    breakdown,
    base: fmt2(base),
    tax: fmt2(tax),
    surcharge: fmt2(surcharge),
    withholdingPct: wPct.toFixed(2),
    withholding: fmt2(withholding),
    invoiceTotal: fmt2(invoiceTotal),
    payable: fmt2(invoiceTotal.minus(withholding)),
    taxAndSurcharge: fmt2(tax.plus(surcharge)),
  };
}
