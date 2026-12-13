/**
 * Fase 8: prova funcional de punta a punta d'un mes de facturació d'una empresa.
 * API real + Postgres real + motor VERI*FACTU + worker + servidor AEAT simulat (mTLS, XSD oficial).
 */
import { resolve } from 'node:path';
import { createTestPki, startFakeAeat, type FakeAeat, type TestPki } from '@verifactu/aeat-client/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCompany, db, invoiceBody, makeApp, type TestCompany, token } from '../../api/test/helpers.js';
import { sendPending } from '../src/index.js';

const MASTER = Buffer.alloc(32, 7).toString('base64');
const XSD_DIR = resolve(import.meta.dirname, '../../../packages/verifactu/xsd');
const { app, sent } = makeApp(undefined, MASTER);

let pki: TestPki;
let aeat: FakeAeat;
let co: TestCompany;
let adminT: string, billingT: string, viewerT: string;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const base = () => `/v1/companies/${co.id}`;
const today = new Date().toISOString().slice(0, 10);

async function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, t: string, payload?: Record<string, unknown>, expected = 200) {
  const r = await app.inject({ method, url: `${base()}${path}`, headers: auth(t), ...(payload ? { payload } : {}) });
  expect(r.statusCode, `${method} ${path}: ${r.body}`).toBe(expected);
  return r;
}
const issue = async (id: string) => (await call('POST', `/documents/${id}/issue`, billingT, {})).json() as { number: string; recordId: string };

beforeAll(async () => {
  co = await createCompany();
  pki = createTestPki(co.nif);
  aeat = await startFakeAeat({ pki, xsdDir: XSD_DIR, waitSeconds: 60 });
  [adminT, billingT, viewerT] = await Promise.all([token(co.admin), token(co.billing), token(co.viewer)]);
}, 60_000);
afterAll(async () => { await aeat.close(); await app.close(); await db.end(); });

describe('escenari complet', () => {
  it('pressupost, factures, tiquet, cobraments, rectificativa, anul·lació, enviament a l’AEAT i informes', async () => {
    // 1. Configuració: l'administrador puja el certificat
    await call('PUT', '/certificate', adminT, { pfxBase64: pki.clientPfx.toString('base64'), password: pki.clientPassphrase });

    // 2. Pressupost acceptat → factura
    const quote = (await call('POST', '/documents', billingT, invoiceBody(co, { kind: 'quote', seriesId: co.series.quote }), 201)).json().id;
    await issue(quote);
    const fromQuote = (await call('POST', `/documents/${quote}/convert`, billingT, { target: 'invoice' }, 201)).json().id;
    const f1 = await issue(fromQuote);
    expect(f1.number).toMatch(/^F-\d{4}-00001$/);

    // 3. Factura amb retenció d'IRPF del 15 % i un tiquet (simplificada)
    const f2Id = (await call('POST', '/documents', billingT, invoiceBody(co, { withholdingPct: 15 }), 201)).json().id;
    const f2 = await issue(f2Id);
    const t1Id = (await call('POST', '/documents', billingT, { kind: 'simplified', seriesId: co.series.simplified, lines: [{ description: 'Cafè', quantity: 3, unitPrice: '1.40', taxRate: 10 }] }, 201)).json().id;
    const t1 = await issue(t1Id);
    expect([f2.number, t1.number]).toEqual([expect.stringMatching(/^F-\d{4}-00002$/), expect.stringMatching(/^T-\d{4}-00001$/)]);

    // 4. Cobraments: la factura amb retenció queda cobrada amb total − retenció (646,60 − 75 = 571,60)
    await call('POST', `/documents/${f2Id}/payments`, billingT, { paidOn: today, amount: '300.00' }, 201);
    await call('POST', `/documents/${f2Id}/payments`, billingT, { paidOn: today, amount: '271.60' }, 201);
    expect((await db.pool.query('select payment_status from public.documents where id = $1', [f2Id])).rows[0].payment_status).toBe('paid');

    // 5. Devolució parcial: rectificativa per diferències de la primera factura
    const rect = (await call('POST', `/documents/${fromQuote}/rectify`, billingT, { type: 'I', reason: 'Devolució de 2 llibres' }, 201)).json().id;
    await call('PUT', `/documents/${rect}`, billingT, {
      kind: 'rectifying', seriesId: co.series.rectifying, customerId: co.customer, description: 'Devolució de 2 llibres',
      lines: [{ description: 'Llibre tècnic (devolució)', quantity: -2, unitPrice: '20', taxRate: 4 }],
    });
    const r1 = await issue(rect);
    expect(r1.number).toMatch(/^R-/);

    // 6. Una factura expedida per error s'anul·la (només l'administrador)
    const wrongId = (await call('POST', '/documents', billingT, invoiceBody(co), 201)).json().id;
    await issue(wrongId);
    await call('POST', `/documents/${wrongId}/cancel`, billingT, { reason: 'Duplicada' }, 403);
    await call('POST', `/documents/${wrongId}/cancel`, adminT, { reason: 'Duplicada' });

    // 7. Correu i PDF amb QR
    await call('POST', `/documents/${f2Id}/email`, billingT, { to: 'client@exemple.test' });
    expect(sent.length).toBe(1);
    const pdf = await call('GET', `/documents/${t1Id}/pdf`, viewerT);
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');

    // 8. El worker envia tots els registres a l'AEAT (simulada) en un sol enviament i en ordre
    const out = await sendPending({ pool: db.pool, masterKey: MASTER, endpointOverride: aeat.url, ca: pki.caPem }, co.id);
    expect(out).toMatchObject({ status: 'sent', state: 'Correcto', records: 6 });
    expect(aeat.requests).toHaveLength(1);
    expect(aeat.requests[0]!.records.map((r) => r.operation)).toEqual(['Alta', 'Alta', 'Alta', 'Alta', 'Alta', 'Anulacion']);
    const records = (await call('GET', '/verifactu/records', viewerT)).json().records as { state: string; invoice_type: string | null }[];
    expect(records.every((r) => r.state === 'Correcto')).toBe(true);
    expect(records.map((r) => r.invoice_type).filter(Boolean).sort()).toEqual(['F1', 'F1', 'F1', 'F2', 'R4']);

    // 9. Integritat de la cadena i immutabilitat
    expect((await call('GET', '/verifactu/integrity', viewerT)).json()).toMatchObject({ ok: true, checked: 6 });
    await expect(db.pool.query('update public.verifactu_records set grand_total = 0 where company_id = $1', [co.id])).rejects.toThrow(/VF001/);
    await call('PUT', `/documents/${f2Id}`, billingT, invoiceBody(co), 409);

    // 10. Informe d'IVA: base i quotes de les factures vigents (sense pressupost ni anul·lada)
    const year = today.slice(0, 4);
    const vat = (await call('GET', `/reports/vat?year=${year}`, viewerT)).json();
    // Bases: 540 + 540 + 4,20 (tiquet) − 40 (rectificativa). Quotes: 106,60 + 106,60 + 0,42 − 1,60
    expect(vat.totals).toMatchObject({ base: '1044.20', tax: '212.02' });

    // 11. Registre d'activitat complet
    const actions = (await call('GET', '/audit?limit=500', adminT)).json().entries.map((e: { action: string }) => e.action);
    for (const a of ['certificate.upload', 'document.issue', 'document.cancel', 'document.email', 'document.rectify_draft', 'document.convert', 'payment.create']) {
      expect(actions, a).toContain(a);
    }
  });
});
