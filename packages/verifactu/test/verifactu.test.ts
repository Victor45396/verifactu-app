import { computeTotals } from '@verifactu/billing';
import { describe, expect, it } from 'vitest';
import {
  altaAmounts, altaHashInput, anulacionHashInput, madridTimestamp, qrPng, qrUrl, registroAltaXml, registroAnulacionXml, sha256Hex, verifyChain,
  type ChainRecord,
} from '../src/index.js';
import { altaCtx, system, validateAgainstXsd } from './helpers.js';

describe('empremta (especificació de l’AEAT)', () => {
  it('reprodueix el vector oficial de l’apartat 6.1', () => {
    const input = altaHashInput({
      issuerNif: '89890001K', invoiceNumber: '12345678/G33', invoiceDate: '01-01-2024', invoiceType: 'F1',
      cuotaTotal: '12.35', importeTotal: '123.45', previousHash: null, generatedAt: '2024-01-01T19:20:30+01:00',
    });
    expect(input).toBe('IDEmisorFactura=89890001K&NumSerieFactura=12345678/G33&FechaExpedicionFactura=01-01-2024&TipoFactura=F1&CuotaTotal=12.35&ImporteTotal=123.45&Huella=&FechaHoraHusoGenRegistro=2024-01-01T19:20:30+01:00');
    expect(sha256Hex(input)).toBe('3C464DAF61ACB827C65FDA19F352A4E3BDC2C640E9E9FC4CC058073F38F12F60');
  });
  it('treu els espais als extrems dels valors', () => {
    const a = anulacionHashInput({ issuerNif: ' 89890001K ', invoiceNumber: 'F-1 ', invoiceDate: '01-01-2024', previousHash: 'A'.repeat(64), generatedAt: '2024-01-01T19:20:30+01:00' });
    expect(a).toBe(`IDEmisorFacturaAnulada=89890001K&NumSerieFacturaAnulada=F-1&FechaExpedicionFacturaAnulada=01-01-2024&Huella=${'A'.repeat(64)}&FechaHoraHusoGenRegistro=2024-01-01T19:20:30+01:00`);
  });
});

describe('data i hora de generació', () => {
  it('fa servir l’hora de Madrid amb la zona', () => {
    expect(madridTimestamp(new Date('2024-01-01T18:20:30Z'))).toBe('2024-01-01T19:20:30+01:00');
    expect(madridTimestamp(new Date('2024-07-01T18:20:30.999Z'))).toBe('2024-07-01T20:20:30+02:00');
  });
});

describe('imports del registre', () => {
  it('ImporteTotal inclou el recàrrec i exclou la retenció', () => {
    const ctx = altaCtx({}, [{ description: 'x', quantity: 1, unitPrice: 100, taxRate: 21, surchargeRate: '5.2' }]);
    ctx.totals = computeTotals([{ description: 'x', quantity: 1, unitPrice: 100, taxRate: 21, surchargeRate: '5.2' }], 15);
    expect(altaAmounts(ctx)).toEqual({ cuotaTotal: '26.20', importeTotal: '126.20' });
  });
});

describe('XML segons l’XSD oficial', () => {
  const H = 'A'.repeat(64);
  const prev = { id: 'p', seq: 1, hash: 'B'.repeat(64), invoiceNumber: 'F-2026-00000', invoiceDate: '2026-12-12' };

  it('alta F1 primer registre', () => {
    const xml = registroAltaXml(altaCtx(), system, null, '2026-12-13T10:00:00+01:00', H);
    expect(xml).toContain('<sum1:PrimerRegistro>S</sum1:PrimerRegistro>');
    expect(xml).toContain('<sum1:TipoImpositivo>21.00</sum1:TipoImpositivo>');
    const v = validateAgainstXsd([xml]);
    expect(v.ok, v.output).toBe(true);
  });

  it('alta amb desglossament complet: exempció, no subjecta, ISP, recàrrec, IGIC i destinatari estranger', () => {
    const ctx = altaCtx({ operationDate: '2026-12-01' }, [
      { description: 'a', quantity: 1, unitPrice: 100, taxRate: 21, surchargeRate: '5.2' },
      { description: 'b', quantity: 1, unitPrice: 50, taxRate: 10 },
      { description: 'c', quantity: 1, unitPrice: 200, taxRate: 0, exemptionCause: 'E1' },
      { description: 'd', quantity: 1, unitPrice: 30, taxRate: 0, operationQualification: 'N1' },
      { description: 'e', quantity: 1, unitPrice: 80, taxRate: 0, operationQualification: 'S2' },
      { description: 'f', quantity: 1, unitPrice: 10, taxRate: 7, taxType: '03' },
    ], { customer: { nif: null, idCountry: 'DE', idType: '02', idNumber: 'DE123456789', legalName: 'Kunde GmbH' } });
    const xml = registroAltaXml(ctx, system, prev, '2026-12-13T10:00:00+01:00', H);
    expect(xml).toContain('<sum1:OperacionExenta>E1</sum1:OperacionExenta>');
    expect(xml).toContain('<sum1:CuotaRecargoEquivalencia>5.20</sum1:CuotaRecargoEquivalencia>');
    expect(xml).toContain('<sum1:FechaOperacion>01-12-2026</sum1:FechaOperacion>');
    expect(xml).toContain('<sum1:IDOtro>');
    expect(xml).toContain('<sum1:RegistroAnterior>');
    const v = validateAgainstXsd([xml]);
    expect(v.ok, v.output).toBe(true);
  });

  it('simplificada F2 sense destinataris i rectificativa per substitució amb ImporteRectificacion', () => {
    const f2 = registroAltaXml(altaCtx({ kind: 'simplified', invoiceType: 'F2', number: 'T-1' }), system, prev, '2026-12-13T10:00:00+01:00', H);
    expect(f2).not.toContain('Destinatarios');
    const r1 = registroAltaXml(altaCtx({ kind: 'rectifying', invoiceType: 'R1', number: 'R-1' }, undefined, {
      rectification: { type: 'S', rectified: [{ number: 'F-2026-00001', issueDate: '2026-12-01' }], rectifiedAmounts: { base: '100.00', tax: '21.00', surcharge: '0.00' } },
    }), system, prev, '2026-12-13T10:00:00+01:00', H);
    expect(r1).toContain('<sum1:TipoRectificativa>S</sum1:TipoRectificativa>');
    expect(r1).toContain('<sum1:BaseRectificada>100.00</sum1:BaseRectificada>');
    const r4 = registroAltaXml(altaCtx({ kind: 'rectifying', invoiceType: 'R4', number: 'R-2' }, [{ description: 'x', quantity: -1, unitPrice: 100, taxRate: 21 }], {
      rectification: { type: 'I', rectified: [{ number: 'F-2026-00002', issueDate: '2026-12-01' }], rectifiedAmounts: null },
    }), system, prev, '2026-12-13T10:00:00+01:00', H);
    expect(r4).toContain('<sum1:ImporteTotal>-121.00</sum1:ImporteTotal>');
    const sub = registroAltaXml(altaCtx({}, undefined, { correction: { rechazoPrevio: 'X' } }), system, prev, '2026-12-13T10:00:00+01:00', H);
    expect(sub).toContain('<sum1:Subsanacion>S</sum1:Subsanacion>');
    const v = validateAgainstXsd([f2, r1, r4, sub]);
    expect(v.ok, v.output).toBe(true);
  });

  it('anul·lació', () => {
    const xml = registroAnulacionXml({ company: altaCtx().company, document: { id: 'd', number: 'F-2026-00001', issueDate: '2026-12-13' }, sinRegistroPrevio: true }, system, prev, '2026-12-13T10:00:00+01:00', H);
    expect(xml).toContain('<sum1:SinRegistroPrevio>S</sum1:SinRegistroPrevio>');
    const v = validateAgainstXsd([xml]);
    expect(v.ok, v.output).toBe(true);
  });

  it('escapa els caràcters especials', () => {
    const xml = registroAltaXml(altaCtx({ description: 'Disseny & <maquetació> "web"' }), system, null, '2026-12-13T10:00:00+01:00', H);
    expect(xml).toContain('Disseny &amp; &lt;maquetació&gt; &quot;web&quot;');
    expect(validateAgainstXsd([xml]).ok).toBe(true);
  });

  it('rebutja més de 12 grups de desglossament', () => {
    const lines = Array.from({ length: 13 }, (_, i) => ({ description: 'x', quantity: 1, unitPrice: 10, taxRate: i + 1 }));
    expect(() => registroAltaXml(altaCtx({}, lines), system, null, '2026-12-13T10:00:00+01:00', H)).toThrow(/màxim/);
  });
});

describe('QR', () => {
  it('construeix la URL de cotejament de l’entorn de proves', () => {
    expect(qrUrl('test', { nif: '89890001K', number: '12345678&G33', date: '01-01-2024', importeTotal: '241.40' }))
      .toBe('https://prewww2.aeat.es/wlpl/TIKE-CONT/ValidarQR?nif=89890001K&numserie=12345678%26G33&fecha=01-01-2024&importe=241.40');
    expect(qrUrl('prod', { nif: 'A', number: 'F 1', date: 'x', importeTotal: '1' })).toContain('https://www2.agenciatributaria.gob.es/wlpl/TIKE-CONT/ValidarQR?nif=A&numserie=F%201');
  });
  it('genera un PNG', async () => {
    const png = await qrPng('https://prewww2.aeat.es/wlpl/TIKE-CONT/ValidarQR?nif=A');
    expect([...png.subarray(1, 4)].map((c) => String.fromCharCode(c)).join('')).toBe('PNG');
  });
});

describe('verificació de la cadena', () => {
  function chain(n: number): ChainRecord[] {
    const out: ChainRecord[] = [];
    let prev: string | null = null;
    for (let i = 1; i <= n; i++) {
      const input = altaHashInput({ issuerNif: '89890001K', invoiceNumber: `F-${i}`, invoiceDate: '01-01-2024', invoiceType: 'F1', cuotaTotal: '21.00', importeTotal: '121.00', previousHash: prev, generatedAt: '2024-01-01T19:20:30+01:00' });
      const hash = sha256Hex(input);
      out.push({ id: String(i), chainSeq: i, hash, previousHash: prev, hashInput: input, xml: `<sum1:RegistroAlta>\n  <sum1:Huella>${hash}</sum1:Huella>\n</sum1:RegistroAlta>` });
      prev = hash;
    }
    return out;
  }
  it('accepta una cadena íntegra', () => {
    expect(verifyChain(chain(5))).toEqual({ ok: true, checked: 5, issues: [] });
  });
  it('detecta alteracions, enllaços trencats i forats', () => {
    const c = chain(5);
    c[1] = { ...c[1]!, hashInput: c[1]!.hashInput.replace('121.00', '12.10') };
    const r = verifyChain(c);
    expect(r.issues).toContainEqual({ recordId: '2', chainSeq: 2, problem: 'hash_mismatch' });
    const gap = chain(5).filter((x) => x.chainSeq !== 3);
    const g = verifyChain(gap).issues.map((i) => i.problem);
    expect(g).toContain('sequence_gap');
    expect(g).toContain('broken_link');
  });
});
