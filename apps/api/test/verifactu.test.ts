import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { NS_LR, NS_SF, sha256Hex } from '@verifactu/verifactu';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCompany, db, invoiceBody, makeApp, type TestCompany, token } from './helpers.js';

const XSD = resolve(import.meta.dirname, '../../../packages/verifactu/xsd/SuministroLR.xsd');
function xsdValid(nif: string, records: string[]): { ok: boolean; out: string } {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<sfLR:RegFactuSistemaFacturacion xmlns:sfLR="${NS_LR}" xmlns:sum1="${NS_SF}">
<sfLR:Cabecera><sum1:ObligadoEmision><sum1:NombreRazon>Empresa de Prova SL</sum1:NombreRazon><sum1:NIF>${nif}</sum1:NIF></sum1:ObligadoEmision></sfLR:Cabecera>
${records.map((r) => `<sfLR:RegistroFactura>${r.replace(/ xmlns:sum1="[^"]+"/, '')}</sfLR:RegistroFactura>`).join('\n')}
</sfLR:RegFactuSistemaFacturacion>`;
  const f = join(mkdtempSync(join(tmpdir(), 'vfapi-')), 'x.xml');
  writeFileSync(f, xml);
  try { execFileSync('xmllint', ['--noout', '--nonet', '--schema', XSD, f], { stdio: 'pipe' }); return { ok: true, out: '' }; }
  catch (e) { return { ok: false, out: String((e as { stderr?: Buffer }).stderr ?? e) }; }
}

const { app } = makeApp();
let co: TestCompany;
let adminT: string, billingT: string, viewerT: string;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const base = () => `/v1/companies/${co.id}`;

async function issue(body: Record<string, unknown> = invoiceBody(co)) {
  const r = await app.inject({ method: 'POST', url: `${base()}/documents`, headers: auth(billingT), payload: body });
  const i = await app.inject({ method: 'POST', url: `${base()}/documents/${r.json().id}/issue`, headers: auth(billingT), payload: {} });
  expect(i.statusCode, i.body).toBe(200);
  return { id: r.json().id as string, ...(i.json() as { number: string; recordId: string; qrUrl: string }) };
}

beforeAll(async () => {
  co = await createCompany();
  [adminT, billingT, viewerT] = await Promise.all([token(co.admin), token(co.billing), token(co.viewer)]);
});
afterAll(async () => { await app.close(); await db.end(); });

describe('registres VERI*FACTU generats en expedir', () => {
  it('el primer registre és PrimerRegistro i els següents encadenen amb l’anterior', async () => {
    const a = await issue();
    const b = await issue(invoiceBody(co, { withholdingPct: 15, lines: [{ description: 'Producte amb recàrrec', quantity: 1, unitPrice: 100, taxRate: 21, surchargeRate: '5.2' }] }));
    const ra = (await db.pool.query('select * from public.verifactu_records where id = $1', [a.recordId])).rows[0];
    const rb = (await db.pool.query('select * from public.verifactu_records where id = $1', [b.recordId])).rows[0];
    expect(ra.xml).toContain('<sum1:PrimerRegistro>S</sum1:PrimerRegistro>');
    expect(rb.previous_hash).toBe(ra.hash);
    expect(rb.previous_invoice_number).toBe(a.number);
    expect(rb.xml).toContain(`<sum1:NumSerieFactura>${a.number}</sum1:NumSerieFactura>`);
    expect(rb.xml).toContain(`<sum1:Huella>${ra.hash}</sum1:Huella>`);
    // ImporteTotal sense retenció i CuotaTotal amb recàrrec
    expect(rb.xml).toContain('<sum1:CuotaTotal>26.20</sum1:CuotaTotal>');
    expect(rb.xml).toContain('<sum1:ImporteTotal>126.20</sum1:ImporteTotal>');
    expect(sha256Hex(rb.hash_input)).toBe(rb.hash);
    expect(rb.hash_input).toContain('&CuotaTotal=26.20&ImporteTotal=126.20&');
    expect(rb.system_info.installationNumber).toBe('TEST-0001');
    const v = xsdValid(co.nif, [ra.xml, rb.xml]);
    expect(v.ok, v.out).toBe(true);
  });

  it('desa la URL del QR i l’imprimeix al PDF', async () => {
    const a = await issue();
    expect(a.qrUrl).toMatch(/^https:\/\/prewww2\.aeat\.es\/wlpl\/TIKE-CONT\/ValidarQR\?nif=[0-9A-Z]{9}&numserie=F-\d{4}-\d{5}&fecha=\d{2}-\d{2}-\d{4}&importe=646\.60$/);
    const pdf = await app.inject({ method: 'GET', url: `${base()}/documents/${a.id}/pdf`, headers: auth(viewerT) });
    expect(pdf.rawPayload.toString('latin1')).toContain('/Subtype /Image');
  });

  it('rectificatives i anul·lacions generen registres vàlids segons l’XSD', async () => {
    const a = await issue();
    const r = await app.inject({ method: 'POST', url: `${base()}/documents/${a.id}/rectify`, headers: auth(billingT), payload: { type: 'S', reasonCode: 'R1', reason: 'Error en el preu', lines: [{ description: 'Hores', quantity: 10, unitPrice: 45, taxRate: 21 }] } });
    const ri = await app.inject({ method: 'POST', url: `${base()}/documents/${r.json().id}/issue`, headers: auth(billingT), payload: {} });
    expect(ri.statusCode, ri.body).toBe(200);
    const b = await issue();
    const c = await app.inject({ method: 'POST', url: `${base()}/documents/${b.id}/cancel`, headers: auth(adminT), payload: { reason: 'Expedida per error' } });
    expect(c.statusCode, c.body).toBe(200);
    const rect = (await db.pool.query('select xml from public.verifactu_records where id = $1', [ri.json().recordId])).rows[0].xml as string;
    const anul = (await db.pool.query('select xml, record_type from public.verifactu_records where id = $1', [c.json().recordId])).rows[0];
    expect(rect).toContain('<sum1:TipoFactura>R1</sum1:TipoFactura>');
    expect(rect).toContain('<sum1:BaseRectificada>540.00</sum1:BaseRectificada>');
    expect(rect).toContain(`<sum1:NumSerieFactura>${a.number}</sum1:NumSerieFactura>`);
    expect(anul.record_type).toBe('anulacion');
    expect(anul.xml).toContain(`<sum1:NumSerieFacturaAnulada>${b.number}</sum1:NumSerieFacturaAnulada>`);
    const v = xsdValid(co.nif, [rect, anul.xml]);
    expect(v.ok, v.out).toBe(true);
  });

  it('una simplificada no informa destinataris', async () => {
    const s = await issue({ kind: 'simplified', seriesId: co.series.simplified, customerId: co.customer, lines: [{ description: 'Cafè', quantity: 1, unitPrice: '1.20', taxRate: 10 }] });
    const x = (await db.pool.query('select xml from public.verifactu_records where id = $1', [s.recordId])).rows[0].xml as string;
    expect(x).toContain('<sum1:TipoFactura>F2</sum1:TipoFactura>');
    expect(x).not.toContain('Destinatarios');
  });

  it('expedicions concurrents mantenen la cadena sense forats', async () => {
    await Promise.all(Array.from({ length: 8 }, () => issue()));
    const r = await app.inject({ method: 'GET', url: `${base()}/verifactu/integrity`, headers: auth(viewerT) });
    expect(r.json()).toMatchObject({ ok: true, issues: [] });
  });

  it('el primer registre d’una empresa nova també es serialitza', async () => {
    const other = await createCompany();
    const t = await token(other.billing);
    const mk = async () => {
      const r = await app.inject({ method: 'POST', url: `/v1/companies/${other.id}/documents`, headers: auth(t), payload: invoiceBody(other) });
      return app.inject({ method: 'POST', url: `/v1/companies/${other.id}/documents/${r.json().id}/issue`, headers: auth(t), payload: {} });
    };
    const res = await Promise.all([mk(), mk(), mk()]);
    expect(res.map((x) => x.statusCode)).toEqual([200, 200, 200]);
    const { rows } = await db.pool.query('select chain_seq::int as s from public.verifactu_records where issuer_nif = $1 order by 1', [other.nif]);
    expect(rows.map((x) => x.s)).toEqual([1, 2, 3]);
  });

  it('els registres no es poden modificar ni esborrar, ni amb la clau de servei', async () => {
    const a = await issue();
    await expect(db.asService((tx) => tx.query(`update public.verifactu_records set xml = '<x/>' where id = $1`, [a.recordId]))).rejects.toThrow(/VF001/);
    await expect(db.asService((tx) => tx.query('delete from public.verifactu_records where id = $1', [a.recordId]))).rejects.toThrow(/VF001/);
  });

  it('consulta l’historial i el detall d’un registre', async () => {
    const l = await app.inject({ method: 'GET', url: `${base()}/verifactu/records?limit=5`, headers: auth(viewerT) });
    expect(l.statusCode).toBe(200);
    const recs = l.json().records;
    expect(recs).toHaveLength(5);
    expect(Number(recs[0].chain_seq)).toBeGreaterThan(Number(recs[4].chain_seq));
    const det = await app.inject({ method: 'GET', url: `${base()}/verifactu/records/${recs[0].id}`, headers: auth(viewerT) });
    expect(det.json().record.xml).toContain('<sum1:Huella>');
    const outsider = await app.inject({ method: 'GET', url: `${base()}/verifactu/records`, headers: auth(await token(co.outsider)) });
    expect(outsider.statusCode).toBe(403);
  });
});
