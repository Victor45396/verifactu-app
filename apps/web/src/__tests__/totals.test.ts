import { describe, expect, it } from 'vitest';
import { computeTotals, lineBase } from '../lib/totals';

describe('càlcul previ de totals', () => {
  it('aplica descomptes i arrodoneix a cèntims', () => {
    expect(lineBase({ quantity: 3, unitPrice: 33.333, discountPct: 10, taxRate: 21 })).toBe(90);
  });
  it('agrupa per tipus d\'IVA i calcula la quota sobre la base agrupada', () => {
    const t = computeTotals([
      { quantity: 1, unitPrice: 100, discountPct: 0, taxRate: 21 },
      { quantity: 2, unitPrice: 10.05, discountPct: 0, taxRate: 21 },
      { quantity: 1, unitPrice: 50, discountPct: 0, taxRate: 10 },
    ]);
    expect(t.buckets).toEqual([
      { rate: 21, surchargeRate: 0, base: 120.1, tax: 25.22, surcharge: 0 },
      { rate: 10, surchargeRate: 0, base: 50, tax: 5, surcharge: 0 },
    ]);
    expect(t).toMatchObject({ base: 170.1, tax: 30.22, total: 200.32 });
  });
  it('resta la retenció d\'IRPF', () => {
    const t = computeTotals([{ quantity: 1, unitPrice: 1000, discountPct: 0, taxRate: 21 }], 15);
    expect(t).toMatchObject({ base: 1000, tax: 210, withholding: 150, total: 1060 });
  });
  it('admet línies negatives (rectificatives per diferències)', () => {
    expect(computeTotals([{ quantity: -1, unitPrice: 100, discountPct: 0, taxRate: 21 }]).total).toBe(-121);
  });
});
