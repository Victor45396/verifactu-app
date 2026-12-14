import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UnavailableRecordGenerator } from '../src/ports/record-generator.js';
import { createCompany, db, invoiceBody, makeApp, type TestCompany, TestRecordGenerator, token } from './helpers.js';

const { app, sent, records } = makeApp();
let co: TestCompany;
let adminT: string, billingT: string, viewerT: string, outsiderT: string;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const base = () => `/v1/companies/${co.id}`;

async function createAndIssue(t = billingT, body: Record<string, unknown> = invoiceBody(co)) {
  const r = await app.inject({ method: 'POST', url: `${base()}/documents`, headers: auth(t), payload: body });
  expect(r.statusCode, r.body).toBe(201);
  const id = r.json().id as string;
  const i = await app.inject({ method: 'POST', url: `${base()}/documents/${id}/issue`, headers: auth(t), payload: {} });
  expect(i.statusCode, i.body).toBe(200);
  return { id, ...(i.json() as { number: string; recordId: string }) };
}

beforeAll(async () => {
  co = await createCompany();
  [adminT, billingT, viewerT, outsiderT] = await Promise.all([token(co.admin), token(co.billing), token(co.viewer), token(co.outsider)]);
});
afterAll(async () => { await app.close(); await db.end(); });

describe('autenticació i permisos', () => {
  it('exigeix un JWT vàlid', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/me' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/v1/me', headers: auth(await token(co.admin, { secret: 'un-altre-secret-de-32-caracters-minim!!' })) })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/v1/me', headers: auth(await token(co.admin, { exp: '-1m' })) })).statusCode).toBe(401);
    const me = await app.inject({ method: 'GET', url: '/v1/me', headers: auth(adminT) });
    expect(me.statusCode).toBe(200);
    expect(me.json().companies).toHaveLength(1);
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
  });

  it('un usuari d’una altra empresa no hi té accés', async () => {
    const r = await app.inject({ method: 'POST', url: `${base()}/documents`, headers: auth(outsiderT), payload: invoiceBody(co) });
    expect(r.statusCode).toBe(403);
  });

  it('un lector no pot crear documents', async () => {
    const r = await app.inject({ method: 'POST', url: `${base()}/documents`, headers: auth(viewerT), payload: invoiceBody(co) });
    expect(r.statusCode).toBe(403);
  });

  it('rebutja dades mal formades', async () => {
    const r = await app.inject({ method: 'POST', url: `${base()}/documents`, headers: auth(billingT), payload: { kind: 'invoice', lines: 'x' } });
    expect(r.statusCode).toBe(400);
  });

  it('respon CORS només a l’origen configurat', async () => {
    const ok = await app.inject({ method: 'OPTIONS', url: `${base()}/documents`, headers: { origin: 'http://localhost:5173' } });
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    const ko = await app.inject({ method: 'OPTIONS', url: `${base()}/documents`, headers: { origin: 'https://malicios.example' } });
    expect(ko.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('esborranys i emissió', () => {
  it('crea un esborrany amb els totals calculats pel servidor', async () => {
    const r = await app.inject({ method: 'POST', url: `${base()}/documents`, headers: auth(billingT), payload: invoiceBody(co, { withholdingPct: 15 }) });
    expect(r.statusCode).toBe(201);
    const g = await app.inject({ method: 'GET', url: `${base()}/documents/${r.json().id}`, headers: auth(viewerT) });
    const { document, lines } = g.json();
    expect(document.status).toBe('draft');
    expect(document.base_total).toBe('540.00');
    expect(document.tax_total).toBe('106.60');
    expect(document.grand_total).toBe('646.60');
    expect(document.withholding_total).toBe('81.00');
    expect(lines.map((l: { line_base: string }) => l.line_base)).toEqual(['500.00', '40.00']);
  });

  it('expedeix una factura: número correlatiu, imports fixats, registre i auditoria', async () => {
    const a = await createAndIssue();
    const b = await createAndIssue();
    expect(a.number).toMatch(/^F-\d{4}-00001$/);
    expect(b.number).toMatch(/^F-\d{4}-00002$/);
    expect(a.recordId).toBeTruthy();
    const { rows } = await db.pool.query(`select chain_seq, record_type, invoice_type, tax_total, grand_total from public.verifactu_records where document_id = $1`, [a.id]);
    expect(rows).toEqual([{ chain_seq: '1', record_type: 'alta', invoice_type: 'F1', tax_total: '106.60', grand_total: '646.60' }]);
    const d = (await db.pool.query(`select status, invoice_type, customer_snapshot, issuer_snapshot, issued_by from public.documents where id = $1`, [a.id])).rows[0];
    expect(d.status).toBe('issued');
    expect(d.customer_snapshot.nif).toBe('12345678Z');
    expect(d.issuer_snapshot.nif).toBe(co.nif);
    expect(d.issued_by).toBe(co.billing);
    const au = await db.pool.query(`select action, user_id from public.audit_log where entity_id = $1 order by id`, [a.id]);
    expect(au.rows.map((x) => x.action)).toEqual(['document.create', 'document.issue']);
  });

  it('un document emès ja no es pot modificar ni esborrar', async () => {
    const a = await createAndIssue();
    const put = await app.inject({ method: 'PUT', url: `${base()}/documents/${a.id}`, headers: auth(billingT), payload: { ...invoiceBody(co), kind: undefined } });
    expect(put.statusCode).toBe(409);
    const del = await app.inject({ method: 'DELETE', url: `${base()}/documents/${a.id}`, headers: auth(adminT) });
    expect(del.statusCode).toBe(409);
    const again = await app.inject({ method: 'POST', url: `${base()}/documents/${a.id}/issue`, headers: auth(billingT), payload: {} });
    expect(again.statusCode).toBe(409);
  });

  it('no expedeix una factura invàlida i no consumeix número', async () => {
    const before = (await db.pool.query('select next_number from public.invoice_series where id = $1', [co.series.invoice])).rows[0].next_number;
    const r = await app.inject({ method: 'POST', url: `${base()}/documents`, headers: auth(billingT), payload: invoiceBody(co, { customerId: null }) });
    const i = await app.inject({ method: 'POST', url: `${base()}/documents/${r.json().id}/issue`, headers: auth(billingT), payload: {} });
    expect(i.statusCode).toBe(422);
    expect(i.json().details.map((x: { code: string }) => x.code)).toContain('B020');
    const d = (await db.pool.query('select status, number from public.documents where id = $1', [r.json().id])).rows[0];
    expect(d).toEqual({ status: 'draft', number: null });
    expect((await db.pool.query('select next_number from public.invoice_series where id = $1', [co.series.invoice])).rows[0].next_number).toBe(before);
  });

  it('no permet una data anterior a l’última factura de la sèrie ni una data futura', async () => {
    const r = await app.inject({ method: 'POST', url: `${base()}/documents`, headers: auth(billingT), payload: invoiceBody(co) });
    const past = await app.inject({ method: 'POST', url: `${base()}/documents/${r.json().id}/issue`, headers: auth(billingT), payload: { issueDate: '2020-01-01' } });
    expect(past.statusCode).toBe(422);
    const fut = await app.inject({ method: 'POST', url: `${base()}/documents/${r.json().id}/issue`, headers: auth(billingT), payload: { issueDate: '2099-01-01' } });
    expect(fut.statusCode).toBe(422);
    expect(fut.json().details.map((x: { code: string }) => x.code)).toContain('B002');
  });

  it('sense motor VERI*FACTU no es pot expedir cap factura (i no queda res a mitges)', async () => {
    const { app: app2 } = makeApp(new UnavailableRecordGenerator());
    const r = await app2.inject({ method: 'POST', url: `${base()}/documents`, headers: auth(billingT), payload: invoiceBody(co) });
    const i = await app2.inject({ method: 'POST', url: `${base()}/documents/${r.json().id}/issue`, headers: auth(billingT), payload: {} });
    expect(i.statusCode).toBe(503);
    expect((await db.pool.query('select status from public.documents where id = $1', [r.json().id])).rows[0].status).toBe('draft');
    await app2.close();
  });

  it('una simplificada per sobre de 400 € es rebutja', async () => {
    const r = await app.inject({ method: 'POST', url: `${base()}/documents`, headers: auth(billingT), payload: { kind: 'simplified', seriesId: co.series.simplified, lines: [{ description: 'Venda', quantity: 1, unitPrice: 400, taxRate: 21 }] } });
    const i = await app.inject({ method: 'POST', url: `${base()}/documents/${r.json().id}/issue`, headers: auth(billingT), payload: {} });
    expect(i.statusCode).toBe(422);
    expect(i.json().details[0].code).toBe('B060');
    const ok = await createAndIssue(billingT, { kind: 'simplified', seriesId: co.series.simplified, lines: [{ description: 'Cafè', quantity: 2, unitPrice: '1.50', taxRate: 10 }] });
    expect(ok.number).toMatch(/^T-/);
    expect((await db.pool.query('select invoice_type from public.verifactu_records where id = $1', [ok.recordId])).rows[0].invoice_type).toBe('F2');
  });
});

describe('anul·lació, rectificació i conversió', () => {
  it('només un administrador pot anul·lar; genera registre d’anul·lació', async () => {
    const a = await createAndIssue();
    const ko = await app.inject({ method: 'POST', url: `${base()}/documents/${a.id}/cancel`, headers: auth(billingT), payload: { reason: 'Error' } });
    expect(ko.statusCode).toBe(403);
    const ok = await app.inject({ method: 'POST', url: `${base()}/documents/${a.id}/cancel`, headers: auth(adminT), payload: { reason: 'Expedida per error' } });
    expect(ok.statusCode).toBe(200);
    const recs = await db.pool.query(`select record_type from public.verifactu_records where document_id = $1 order by chain_seq`, [a.id]);
    expect(recs.rows.map((r) => r.record_type)).toEqual(['alta', 'anulacion']);
    expect((await db.pool.query('select status from public.documents where id = $1', [a.id])).rows[0].status).toBe('cancelled');
    const twice = await app.inject({ method: 'POST', url: `${base()}/documents/${a.id}/cancel`, headers: auth(adminT), payload: { reason: 'Altre cop' } });
    expect(twice.statusCode).toBe(409);
  });

  it('rectificativa per diferències: esborrany negatiu en sèrie R i tipus R4', async () => {
    const a = await createAndIssue();
    const r = await app.inject({ method: 'POST', url: `${base()}/documents/${a.id}/rectify`, headers: auth(billingT), payload: { type: 'I', reason: 'Devolució total' } });
    expect(r.statusCode, r.body).toBe(201);
    const i = await app.inject({ method: 'POST', url: `${base()}/documents/${r.json().id}/issue`, headers: auth(billingT), payload: {} });
    expect(i.statusCode, i.body).toBe(200);
    expect(i.json().number).toMatch(/^R-/);
    const d = (await db.pool.query('select invoice_type, grand_total, rectification_type, rectified_document_id from public.documents where id = $1', [r.json().id])).rows[0];
    expect(d).toEqual({ invoice_type: 'R4', grand_total: '-646.60', rectification_type: 'I', rectified_document_id: a.id });
    // Una factura amb rectificatives emeses ja no es pot anul·lar
    const c = await app.inject({ method: 'POST', url: `${base()}/documents/${a.id}/cancel`, headers: auth(adminT), payload: { reason: 'Error' } });
    expect(c.statusCode).toBe(409);
  });

  it('rectificativa per substitució amb línies noves i causa R1', async () => {
    const a = await createAndIssue();
    const r = await app.inject({ method: 'POST', url: `${base()}/documents/${a.id}/rectify`, headers: auth(billingT), payload: {
      type: 'S', reasonCode: 'R1', reason: 'Tipus d’IVA erroni', lines: [{ description: 'Hores de consultoria', quantity: 10, unitPrice: 50, taxRate: 21 }],
    } });
    const i = await app.inject({ method: 'POST', url: `${base()}/documents/${r.json().id}/issue`, headers: auth(billingT), payload: {} });
    expect(i.statusCode, i.body).toBe(200);
    expect((await db.pool.query('select invoice_type, grand_total from public.documents where id = $1', [r.json().id])).rows[0]).toEqual({ invoice_type: 'R1', grand_total: '605.00' });
  });

  it('pressupost → factura', async () => {
    const q = await createAndIssue(billingT, invoiceBody(co, { kind: 'quote', seriesId: co.series.quote }));
    expect(q.recordId).toBeNull();
    const c = await app.inject({ method: 'POST', url: `${base()}/documents/${q.id}/convert`, headers: auth(billingT), payload: { target: 'invoice' } });
    expect(c.statusCode, c.body).toBe(201);
    const n = (await db.pool.query('select kind, status, source_document_id, grand_total from public.documents where id = $1', [c.json().id])).rows[0];
    expect(n).toEqual({ kind: 'invoice', status: 'draft', source_document_id: q.id, grand_total: '646.60' });
    expect((await db.pool.query('select status from public.documents where id = $1', [q.id])).rows[0].status).toBe('converted');
    const again = await app.inject({ method: 'POST', url: `${base()}/documents/${q.id}/convert`, headers: auth(billingT), payload: { target: 'invoice' } });
    expect(again.statusCode).toBe(409);
  });
});

describe('cobraments, PDF, correu i informes', () => {
  it('l’estat de cobrament es compara amb l’import a cobrar (total − retenció)', async () => {
    const a = await createAndIssue(billingT, invoiceBody(co, { withholdingPct: 15 }));
    const p1 = await app.inject({ method: 'POST', url: `${base()}/documents/${a.id}/payments`, headers: auth(billingT), payload: { paidOn: '2026-12-13', amount: '300' } });
    expect(p1.statusCode).toBe(201);
    expect((await db.pool.query('select payment_status from public.documents where id = $1', [a.id])).rows[0].payment_status).toBe('partial');
    await app.inject({ method: 'POST', url: `${base()}/documents/${a.id}/payments`, headers: auth(billingT), payload: { paidOn: '2026-12-13', amount: '265.60' } });
    expect((await db.pool.query('select payment_status, paid_amount from public.documents where id = $1', [a.id])).rows[0]).toEqual({ payment_status: 'paid', paid_amount: '565.60' });
  });

  it('genera el PDF i l’envia per correu', async () => {
    const a = await createAndIssue();
    const pdf = await app.inject({ method: 'GET', url: `${base()}/documents/${a.id}/pdf`, headers: auth(viewerT) });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    const forbiddenMail = await app.inject({ method: 'POST', url: `${base()}/documents/${a.id}/email`, headers: auth(viewerT), payload: { to: 'client@exemple.test' } });
    expect(forbiddenMail.statusCode).toBe(403);
    const m = await app.inject({ method: 'POST', url: `${base()}/documents/${a.id}/email`, headers: auth(billingT), payload: { to: 'client@exemple.test' } });
    expect(m.statusCode, m.body).toBe(200);
    expect(sent.length).toBeGreaterThan(0);
    expect((await db.pool.query('select emailed_at is not null as e from public.documents where id = $1', [a.id])).rows[0].e).toBe(true);
  });

  it('exporta el llibre de factures en Excel i calcula l’IVA trimestral', async () => {
    const year = new Date().getFullYear();
    const x = await app.inject({ method: 'GET', url: `${base()}/exports/documents.xlsx?from=${year}-01-01&to=${year}-12-31`, headers: auth(viewerT) });
    expect(x.statusCode).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(x.rawPayload as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Documents', 'Resum IVA']);
    expect(wb.getWorksheet('Documents')!.rowCount).toBeGreaterThan(5);

    const v = await app.inject({ method: 'GET', url: `${base()}/reports/vat?year=${year}`, headers: auth(viewerT) });
    expect(v.statusCode).toBe(200);
    const rep = v.json();
    // La suma de quotes del resum coincideix amb la suma de tax_total de les factures emeses (no anul·lades)
    const s = (await db.pool.query(`select coalesce(sum(tax_total),0)::numeric(14,2)::text as t from public.documents where company_id = $1 and status = 'issued' and kind in ('invoice','simplified','rectifying')`, [co.id])).rows[0].t;
    expect(rep.totals.tax).toBe(s);
    const vx = await app.inject({ method: 'GET', url: `${base()}/reports/vat?year=${year}&quarter=4&format=xlsx`, headers: auth(viewerT) });
    expect(vx.headers['content-type']).toContain('spreadsheetml');
  });

  it('el generador de proves ha encadenat tots els registres', async () => {
    const { rows } = await db.pool.query(`select chain_seq::int as s from public.verifactu_records where issuer_nif = $1 order by chain_seq`, [co.nif]);
    expect(rows.map((r) => r.s)).toEqual(rows.map((_, i) => i + 1));
    expect((records as TestRecordGenerator).calls.length).toBe(rows.length);
  });
});
