import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays, buildRectification, deriveInvoiceType, dueDateFor, formatDocumentNumber, isIsoDate, netEffect,
  parseDocumentNumber, toAeatDate, todayMadrid,
} from '../src/index.js';

describe('tipus de factura', () => {
  it('deriva F1, F2, F3 i R1–R5', () => {
    expect(deriveInvoiceType({ kind: 'invoice' })).toBe('F1');
    expect(deriveInvoiceType({ kind: 'invoice', replacesSimplified: true })).toBe('F3');
    expect(deriveInvoiceType({ kind: 'simplified' })).toBe('F2');
    expect(deriveInvoiceType({ kind: 'rectifying' })).toBe('R4');
    expect(deriveInvoiceType({ kind: 'rectifying', rectificationReason: 'R1' })).toBe('R1');
    expect(deriveInvoiceType({ kind: 'rectifying', rectificationReason: 'R3', rectifiedKind: 'simplified' })).toBe('R5');
    expect(deriveInvoiceType({ kind: 'quote' })).toBeNull();
    expect(deriveInvoiceType({ kind: 'delivery_note' })).toBeNull();
  });
});

describe('dates', () => {
  it('valida i converteix dates', () => {
    expect(isIsoDate('2024-02-29')).toBe(true);
    expect(isIsoDate('2023-02-29')).toBe(false);
    expect(isIsoDate('2024-1-01')).toBe(false);
    expect(toAeatDate('2024-01-01')).toBe('01-01-2024');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(dueDateFor('2026-01-31', 30)).toBe('2026-03-02');
    expect(() => dueDateFor('2026-01-31', -1)).toThrow();
  });
  it('la data d’avui és la de Madrid', () => {
    // 23:30 UTC del 31-12 ja és 1-1 a Madrid (UTC+1 a l'hivern)
    expect(todayMadrid(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01');
    // 22:30 UTC del 30-06 és 00:30 de l'1-7 a Madrid (UTC+2 a l'estiu)
    expect(todayMadrid(new Date('2026-06-30T22:30:00Z'))).toBe('2026-07-01');
  });
});

describe('numeració', () => {
  it('coincideix amb el format de app.next_document_number', () => {
    expect(formatDocumentNumber({ code: 'F', padding: 5, resetYearly: true }, 2026, 1)).toBe('F-2026-00001');
    expect(formatDocumentNumber({ code: 'R', padding: 3, resetYearly: false }, 2026, 1234)).toBe('R-1234');
    expect(() => formatDocumentNumber({ code: 'f', padding: 5, resetYearly: true }, 2026, 1)).toThrow();
  });
  it('analitza i reconstrueix el número', () => {
    fc.assert(fc.property(
      fc.stringMatching(/^[A-Z0-9]{1,10}$/), fc.integer({ min: 2000, max: 2100 }), fc.integer({ min: 1, max: 9_999_999 }),
      fc.integer({ min: 1, max: 10 }), fc.boolean(),
      (code, year, n, padding, resetYearly) => {
        const s = formatDocumentNumber({ code, padding, resetYearly }, year, n);
        expect(s.length).toBeLessThanOrEqual(60);
        const p = parseDocumentNumber(s);
        expect(p?.n).toBe(n);
        expect(p?.code).toBe(code);
      }));
  });
});

describe('rectificació', () => {
  const original = { lines: [
    { description: 'Servei', quantity: 2, unitPrice: 100, taxRate: 21 },
    { description: 'Llibre', quantity: 1, unitPrice: 30, taxRate: 4 },
  ] };
  it('per diferències: anul·lació total amb línies negatives', () => {
    const r = buildRectification({ type: 'I', original });
    expect(r.totals.invoiceTotal).toBe('-273.20');
    expect(r.rectifiedAmounts).toBeNull();
    expect(netEffect(r)).toEqual({ base: '-230.00', tax: '-43.20', surcharge: '0.00' });
  });
  it('per substitució: informa dels imports originals', () => {
    const r = buildRectification({ type: 'S', original, lines: [{ description: 'Servei', quantity: 1, unitPrice: 100, taxRate: 21 }] });
    expect(r.rectifiedAmounts).toEqual({ base: '230.00', tax: '43.20', surcharge: '0.00' });
    expect(r.totals.invoiceTotal).toBe('121.00');
    expect(netEffect(r)).toEqual({ base: '-130.00', tax: '-22.20', surcharge: '0.00' });
  });
  it('per substitució sense línies parteix d’una còpia de l’original', () => {
    const r = buildRectification({ type: 'S', original });
    expect(r.totals.invoiceTotal).toBe('273.20');
    expect(netEffect(r).base).toBe('0.00');
  });
});
