import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cents, computeLine, computeTotals, d, fmt2 } from '../src/index.js';

describe('arrodoniment', () => {
  it('arrodoneix la meitat cap amunt i de manera simètrica', () => {
    expect(fmt2('0.005')).toBe('0.01');
    expect(fmt2('0.004999')).toBe('0.00');
    expect(fmt2('-0.005')).toBe('-0.01');
    expect(fmt2('2.675')).toBe('2.68'); // en coma flotant 2.675 dona 2.67
    expect(fmt2('-0')).toBe('0.00');
  });
  it('evita errors de coma flotant', () => {
    expect(fmt2(d('0.1').plus('0.2'))).toBe('0.30');
    expect(cents(1.005).toFixed(2)).toBe('1.01');
  });
  it('rebutja valors no numèrics', () => {
    expect(() => d('abc')).toThrow();
    expect(() => d(Number.NaN)).toThrow();
    expect(d('12,5').toString()).toBe('12.5');
  });
});

describe('línies', () => {
  it('aplica quantitat, preu i descompte', () => {
    const l = computeLine({ description: 'x', quantity: '3', unitPrice: '19.99', discountPct: '10', taxRate: '21' });
    expect(l.lineBase).toBe('53.97'); // 59.97 × 0.9 = 53.973
    expect(l.lineTax).toBe('11.33');
    expect(l.operationQualification).toBe('S1');
  });
  it('les línies exemptes o no subjectes no tenen quota', () => {
    expect(computeLine({ description: 'x', quantity: 1, unitPrice: 100, taxRate: 0, exemptionCause: 'E1' }).lineTax).toBe('0.00');
    const s2 = computeLine({ description: 'x', quantity: 1, unitPrice: 100, taxRate: 21, operationQualification: 'S2' });
    expect(s2.lineTax).toBe('0.00');
    expect(s2.taxRate).toBe('0.00');
    const e = computeLine({ description: 'x', quantity: 1, unitPrice: 100, taxRate: 0, exemptionCause: 'E2', operationQualification: 'S1' });
    expect(e.operationQualification).toBeNull();
  });
});

describe('totals', () => {
  it('calcula la quota per tipus i no per línia', () => {
    // 3 línies de 0.10 € al 21 %: per línia serien 3 × 0.02 = 0.06; per grup 0.30 × 21 % = 0.063 → 0.06
    // 3 línies de 0.05 € al 21 %: per línia 3 × 0.01 = 0.03; per grup 0.15 × 21 % = 0.0315 → 0.03
    // 7 línies de 0.03 €: per línia 7 × 0.01 = 0.07; per grup 0.21 × 21 % = 0.0441 → 0.04
    const lines = Array.from({ length: 7 }, () => ({ description: 'x', quantity: 1, unitPrice: '0.03', taxRate: 21 }));
    const t = computeTotals(lines);
    expect(t.base).toBe('0.21');
    expect(t.tax).toBe('0.04');
    expect(t.breakdown).toHaveLength(1);
  });

  it('desglossa per tipus, recàrrec i exempció i calcula la retenció', () => {
    const t = computeTotals([
      { description: 'Servei', quantity: 10, unitPrice: 50, taxRate: 21 },
      { description: 'Llibre', quantity: 2, unitPrice: '20.00', taxRate: 4 },
      { description: 'Producte amb RE', quantity: 1, unitPrice: 100, taxRate: 21, surchargeRate: '5.2' },
      { description: 'Formació', quantity: 1, unitPrice: 200, taxRate: 0, exemptionCause: 'E1' },
    ], 15);
    expect(t.breakdown.map((b) => [b.taxRate, b.surchargeRate, b.exemptionCause, b.base, b.tax, b.surcharge])).toEqual([
      ['21.00', '0.00', null, '500.00', '105.00', '0.00'],
      ['21.00', '5.20', null, '100.00', '21.00', '5.20'],
      ['4.00', '0.00', null, '40.00', '1.60', '0.00'],
      ['0.00', '0.00', 'E1', '200.00', '0.00', '0.00'],
    ]);
    expect(t.base).toBe('840.00');
    expect(t.tax).toBe('127.60');
    expect(t.surcharge).toBe('5.20');
    expect(t.taxAndSurcharge).toBe('132.80');
    expect(t.invoiceTotal).toBe('972.80');
    expect(t.withholding).toBe('126.00');
    expect(t.payable).toBe('846.80');
  });

  it('separa grups amb la mateixa taxa però diferent impost o règim', () => {
    const t = computeTotals([
      { description: 'a', quantity: 1, unitPrice: 10, taxRate: 7, taxType: '03' },
      { description: 'b', quantity: 1, unitPrice: 10, taxRate: 7, taxType: '01', regimeKey: '01' },
      { description: 'c', quantity: 1, unitPrice: 10, taxRate: 7, taxType: '01', regimeKey: '02' },
    ]);
    expect(t.breakdown).toHaveLength(3);
  });

  it('propietats: la base és la suma de línies i el total quadra', () => {
    const line = fc.record({
      description: fc.constant('x'),
      quantity: fc.integer({ min: -1000, max: 100000 }).map((n) => (n / 100).toString()),
      unitPrice: fc.integer({ min: 0, max: 10_000_000 }).map((n) => (n / 100).toString()),
      discountPct: fc.integer({ min: 0, max: 100 }),
      taxRate: fc.constantFrom(0, 4, 10, 21),
      surchargeRate: fc.constantFrom(0, 0.5, 1.4, 5.2),
    });
    fc.assert(fc.property(fc.array(line, { minLength: 1, maxLength: 30 }), fc.constantFrom(0, 1, 7, 15, 19), (lines, w) => {
      const t = computeTotals(lines, w);
      const sumLines = t.lines.reduce((s, l) => s.plus(l.lineBase), d(0));
      expect(t.base).toBe(fmt2(sumLines));
      expect(t.invoiceTotal).toBe(fmt2(d(t.base).plus(t.tax).plus(t.surcharge)));
      expect(t.payable).toBe(fmt2(d(t.invoiceTotal).minus(t.withholding)));
      // La quota de cada grup no difereix de la suma de quotes per línia en més de mig cèntim per línia.
      for (const b of t.breakdown) {
        const ls = t.lines.filter((l) => l.taxRate === b.taxRate && l.surchargeRate === b.surchargeRate);
        const lineTax = ls.reduce((s, l) => s.plus(l.lineTax), d(0));
        expect(d(b.tax).minus(lineTax).abs().lte(d(ls.length).times('0.005').plus('0.005'))).toBe(true);
      }
      for (const v of [t.base, t.tax, t.surcharge, t.invoiceTotal, t.payable, t.withholding]) expect(v).toMatch(/^-?\d+\.\d{2}$/);
    }), { numRuns: 500 });
  });

  it('propietat: negar totes les quantitats nega tots els totals', () => {
    const line = fc.record({
      description: fc.constant('x'),
      quantity: fc.integer({ min: 1, max: 1000 }),
      unitPrice: fc.integer({ min: 0, max: 1_000_000 }).map((n) => (n / 100).toString()),
      taxRate: fc.constantFrom(0, 4, 10, 21),
    });
    fc.assert(fc.property(fc.array(line, { minLength: 1, maxLength: 10 }), (lines) => {
      const a = computeTotals(lines);
      const b = computeTotals(lines.map((l) => ({ ...l, quantity: -l.quantity })));
      expect(fmt2(d(a.invoiceTotal).neg())).toBe(b.invoiceTotal);
      expect(fmt2(d(a.tax).neg())).toBe(b.tax);
    }), { numRuns: 300 });
  });
});
