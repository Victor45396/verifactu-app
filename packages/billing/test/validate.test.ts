import { describe, expect, it } from 'vitest';
import { type DocumentInput, validateDocument } from '../src/index.js';

const issuer = { nif: 'B12345674', legalName: 'Estudi Demo SL', addressLine: 'C/ Major 1', postalCode: '08001', city: 'Barcelona' };
const customer = { nif: '12345678Z', legalName: 'Client SL', addressLine: 'Av. Diagonal 2' };
const TODAY = '2026-12-13';

function base(over: Partial<DocumentInput> = {}): DocumentInput {
  return {
    kind: 'invoice', issueDate: TODAY, issuer, customer, seriesKind: 'invoice',
    lines: [{ description: 'Consultoria', quantity: 1, unitPrice: 100, taxRate: 21 }],
    ...over,
  };
}
const codes = (doc: DocumentInput) => validateDocument(doc, { today: TODAY }).issues.map((i) => i.code);

describe('validateDocument', () => {
  it('accepta una factura correcta i en retorna els totals', () => {
    const r = validateDocument(base(), { today: TODAY });
    expect(r.ok).toBe(true);
    expect(r.issues).toEqual([]);
    expect(r.totals?.invoiceTotal).toBe('121.00');
  });

  it('exigeix data vàlida i no futura', () => {
    expect(codes(base({ issueDate: '2026-02-30' }))).toContain('B001');
    expect(codes(base({ issueDate: '2026-12-14' }))).toContain('B002');
    // Un pressupost pot tenir data futura
    expect(codes(base({ kind: 'quote', seriesKind: 'quote', issueDate: '2027-01-10' }))).not.toContain('B002');
  });

  it('valida el venciment', () => {
    expect(codes(base({ dueDate: '2026-12-01' }))).toContain('B005');
    const r = validateDocument(base({ dueDate: '2027-03-01' }), { today: TODAY });
    expect(r.ok).toBe(true);
    expect(r.issues.map((i) => i.code)).toEqual(['B006']);
  });

  it('valida l’emissor', () => {
    expect(codes(base({ issuer: { ...issuer, nif: 'B12345670' } }))).toContain('B010');
    expect(codes(base({ issuer: { ...issuer, legalName: ' ' } }))).toContain('B011');
    expect(codes(base({ issuer: { ...issuer, legalName: 'x'.repeat(121) } }))).toContain('B012');
    expect(codes(base({ issuer: { ...issuer, addressLine: '' } }))).toContain('B013');
  });

  it('una factura completa exigeix destinatari identificat', () => {
    expect(codes(base({ customer: null }))).toContain('B020');
    expect(codes(base({ customer: { legalName: 'X', addressLine: 'Y' } }))).toContain('B023');
    expect(codes(base({ customer: { ...customer, nif: '12345678A' } }))).toContain('B024');
    expect(validateDocument(base({ customer: { legalName: 'Foreign GmbH', idCountry: 'DE', idType: '02', idNumber: 'DE123456789', addressLine: 'Berlin' } }), { today: TODAY }).ok).toBe(true);
  });

  it('una simplificada no necessita destinatari però té límit d’import', () => {
    const simp = (price: number, raised = false) => base({ kind: 'simplified', seriesKind: 'simplified', customer: null, simplifiedRaisedLimit: raised, lines: [{ description: 'Venda', quantity: 1, unitPrice: price, taxRate: 21 }] });
    expect(validateDocument(simp(330.57), { today: TODAY }).ok).toBe(true); // 399.99 € amb IVA
    expect(codes(simp(330.58))).not.toContain('B060'); // 330.58 × 1.21 = 400.0018 → 400.00: "no excedeix" 400 €
    expect(codes(simp(331))).toContain('B060');
    expect(validateDocument(simp(2000, true), { today: TODAY }).ok).toBe(true);
    expect(codes(simp(2500, true))).toContain('B060');
  });

  it('valida les línies', () => {
    expect(codes(base({ lines: [] }))).toContain('B030');
    expect(codes(base({ lines: [{ description: '', quantity: 1, unitPrice: 1, taxRate: 21 }] }))).toContain('B031');
    expect(codes(base({ lines: [{ description: 'x', quantity: 'abc', unitPrice: 1, taxRate: 21 }] }))).toContain('B032');
    expect(codes(base({ lines: [{ description: 'x', quantity: 0, unitPrice: 1, taxRate: 21 }] }))).toContain('B033');
    expect(codes(base({ lines: [{ description: 'x', quantity: 1, unitPrice: 1, discountPct: 120, taxRate: 21 }] }))).toContain('B034');
    expect(codes(base({ lines: [{ description: 'x', quantity: 1, unitPrice: 1, taxRate: 21, exemptionCause: 'E1' }] }))).toContain('B036');
    expect(codes(base({ lines: [{ description: 'x', quantity: 1, unitPrice: 1, taxRate: 7, surchargeRate: 1, taxType: '03' }] }))).toContain('B037');
    expect(codes(base({ lines: [{ description: 'x', quantity: 1, unitPrice: 1, taxRate: 16 }] }))).toContain('B038');
    expect(codes(base({ lines: [{ description: 'x', quantity: 1, unitPrice: 1, taxRate: 21, regimeKey: '1' }] }))).toContain('B039');
  });

  it('una factura ordinària no pot ser negativa', () => {
    expect(codes(base({ lines: [{ description: 'Abonament', quantity: -1, unitPrice: 50, taxRate: 21 }] }))).toContain('B051');
    // però sí pot tenir una línia negativa si el total és positiu
    expect(validateDocument(base({ lines: [
      { description: 'Servei', quantity: 1, unitPrice: 100, taxRate: 21 },
      { description: 'Bestreta descomptada', quantity: -1, unitPrice: 20, taxRate: 21 },
    ] }), { today: TODAY }).ok).toBe(true);
  });

  it('la retenció ha d’estar entre 0 i 100', () => {
    expect(codes(base({ withholdingPct: 101 }))).toContain('B040');
    expect(validateDocument(base({ withholdingPct: 15 }), { today: TODAY }).totals?.payable).toBe('106.00');
  });

  it('la sèrie ha de correspondre al tipus de document', () => {
    expect(codes(base({ seriesKind: 'rectifying' }))).toContain('B070');
  });

  describe('rectificatives', () => {
    const rect = (over: Partial<NonNullable<DocumentInput['rectification']>> = {}, docOver: Partial<DocumentInput> = {}) => base({
      kind: 'rectifying', seriesKind: 'rectifying',
      lines: [{ description: 'Abonament', quantity: -1, unitPrice: 100, taxRate: 21 }],
      rectification: { type: 'I', reason: 'Devolució', invoiceType: 'R4', rectified: { number: 'F-2026-00001', issueDate: '2026-11-01', kind: 'invoice' }, ...over },
      ...docOver,
    });
    it('accepta una rectificativa per diferències negativa', () => {
      expect(validateDocument(rect(), { today: TODAY }).ok).toBe(true);
    });
    it('exigeix referència, motiu i tipus R', () => {
      expect(codes(base({ kind: 'rectifying', seriesKind: 'rectifying' }))).toContain('B080');
      expect(codes(rect({ reason: '' }))).toContain('B081');
      expect(codes(rect({ invoiceType: 'F1' }))).toContain('B082');
    });
    it('R5 si i només si es rectifica una simplificada', () => {
      expect(codes(rect({ rectified: { number: 'T-1', issueDate: '2026-11-01', kind: 'simplified' } }))).toContain('B083');
      expect(codes(rect({ invoiceType: 'R5' }))).toContain('B083');
      expect(validateDocument(rect({ invoiceType: 'R5', rectified: { number: 'T-1', issueDate: '2026-11-01', kind: 'simplified' } }, { customer: null }), { today: TODAY }).ok).toBe(true);
    });
    it('no pot ser anterior a l’original i per substitució no pot ser negativa', () => {
      expect(codes(rect({ rectified: { number: 'F-1', issueDate: '2026-12-13', kind: 'invoice' } }, { issueDate: '2026-12-12' }))).toContain('B084');
      expect(codes(rect({ type: 'S' }))).toContain('B085');
    });
    it('ha d’anar en una sèrie específica', () => {
      expect(codes(rect({}, { seriesKind: 'invoice' }))).toContain('B070');
    });
  });
});
