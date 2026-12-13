import { resolve } from 'node:path';
import { createTestPki, startFakeAeat, type FakeAeat, type TestPki } from '@verifactu/aeat-client/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createCompany, db, invoiceBody, makeApp, type TestCompany, token } from '../../api/test/helpers.js';
import { backoffSeconds, sendPending, type SendOutcome } from '../src/index.js';

const MASTER = Buffer.alloc(32, 42).toString('base64');
const XSD_DIR = resolve(import.meta.dirname, '../../../packages/verifactu/xsd');
const { app } = makeApp(undefined, MASTER);

let pki: TestPki;
let aeat: FakeAeat;
let co: TestCompany;
let adminT: string, billingT: string;
let clockOffset = 0;
const now = () => new Date(Date.now() + clockOffset);
const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const base = () => `/v1/companies/${co.id}`;
const send = (companyId = co.id): Promise<SendOutcome> => sendPending({ pool: db.pool, masterKey: MASTER, endpointOverride: aeat.url, ca: pki.caPem, now }, companyId);
/** Avança el rellotge del worker més enllà de l'espera de l'últim enviament. */
const skipWait = (s = 61) => { clockOffset += s * 1000; };

async function issue(body: Record<string, unknown> = invoiceBody(co)) {
  const r = await app.inject({ method: 'POST', url: `${base()}/documents`, headers: auth(billingT), payload: body });
  const i = await app.inject({ method: 'POST', url: `${base()}/documents/${r.json().id}/issue`, headers: auth(billingT), payload: {} });
  expect(i.statusCode, i.body).toBe(200);
  return { id: r.json().id as string, ...(i.json() as { number: string; recordId: string }) };
}
const stateOf = async (recordId: string) => (await db.pool.query('select state, error_code, error_description from public.verifactu_record_status where record_id = $1', [recordId])).rows[0];

beforeAll(async () => {
  co = await createCompany();
  pki = createTestPki(co.nif);
  aeat = await startFakeAeat({ pki, xsdDir: XSD_DIR, waitSeconds: 60 });
  [adminT, billingT] = await Promise.all([token(co.admin), token(co.billing)]);
}, 60_000);
afterAll(async () => { await aeat.close(); await app.close(); await db.end(); });
beforeEach(() => { aeat.setDecide(() => ({ state: 'Correcto' })); aeat.setFailTimes(0); });

describe('certificat electrònic', () => {
  it('sense certificat no s’envia res', async () => {
    await issue();
    expect(await send()).toEqual({ status: 'skipped', reason: 'no_certificate' });
  });

  it('només un administrador el pot pujar; es desa xifrat i no se’n retorna mai el contingut', async () => {
    const body = { pfxBase64: pki.clientPfx.toString('base64'), password: pki.clientPassphrase };
    expect((await app.inject({ method: 'PUT', url: `${base()}/certificate`, headers: auth(billingT), payload: body })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PUT', url: `${base()}/certificate`, headers: auth(adminT), payload: { ...body, password: 'dolenta' } })).statusCode).toBe(422);
    const up = await app.inject({ method: 'PUT', url: `${base()}/certificate`, headers: auth(adminT), payload: body });
    expect(up.statusCode, up.body).toBe(200);
    expect(up.json()).toMatchObject({ holderNif: co.nif, warnings: [] });
    const g = await app.inject({ method: 'GET', url: `${base()}/certificate`, headers: auth(adminT) });
    expect(g.json().certificate).toMatchObject({ holder_nif: co.nif });
    expect(JSON.stringify(g.json())).not.toContain('ciphertext');
    const raw = (await db.pool.query('select pkcs12_ciphertext from public.company_certificates where company_id = $1 and revoked_at is null', [co.id])).rows[0].pkcs12_ciphertext as Buffer;
    expect(raw.includes(pki.clientPfx.subarray(0, 64))).toBe(false);
    // Un usuari autenticat no pot llegir el text xifrat ni amb consultes directes (RLS + permisos de columna)
    await expect(db.asUser(co.admin, (tx) => tx.query('select pkcs12_ciphertext from public.company_certificates'))).rejects.toThrow(/permission denied/);
  });
});

describe('enviament a l’AEAT (servidor simulat)', () => {
  it('envia els pendents en ordre de cadena i desa la resposta', async () => {
    await issue(); await issue();
    const r = await send();
    expect(r).toMatchObject({ status: 'sent', records: 3, state: 'Correcto', waitSeconds: 60 });
    const req = aeat.requests.at(-1)!;
    expect(req.clientCn).toContain(co.nif);
    expect(req.records.map((x) => x.invoiceNumber)).toEqual([...req.records.map((x) => x.invoiceNumber)].sort());
    const pending = (await db.pool.query(`select count(*)::int as n from public.verifactu_record_status where company_id = $1 and state is null`, [co.id])).rows[0].n;
    expect(pending).toBe(0);
    const sub = await app.inject({ method: 'GET', url: `${base()}/verifactu/submissions`, headers: auth(adminT) });
    expect(sub.json().submissions[0]).toMatchObject({ global_state: 'Correcto', record_count: 3, wait_seconds: 60 });
  });

  it('respecta el temps d’espera entre enviaments', async () => {
    await issue();
    const r = await send();
    expect(r).toMatchObject({ status: 'waiting', reason: 'flow_control' });
    skipWait();
    expect(await send()).toMatchObject({ status: 'sent', records: 1 });
  });

  it('sense resposta reintenta amb espera creixent i sense perdre registres', async () => {
    skipWait();
    const a = await issue();
    aeat.setFailTimes(1);
    const f = await send();
    expect(f).toMatchObject({ status: 'failed', records: 1 });
    expect((f as { error: string }).error).toMatch(/HTTP 503/);
    expect(await stateOf(a.recordId)).toMatchObject({ state: null });
    expect(await send()).toMatchObject({ status: 'waiting', reason: 'backoff' });
    skipWait(backoffSeconds(1) + 1);
    expect(await send()).toMatchObject({ status: 'sent', records: 1 });
    expect(await stateOf(a.recordId)).toMatchObject({ state: 'Correcto' });
  });

  it('una alta rebutjada s’esmena amb Subsanacion=S i RechazoPrevio=X', async () => {
    skipWait();
    const a = await issue();
    aeat.setDecide(() => ({ state: 'Incorrecto', code: '1100', description: 'Valor o tipo incorrecto' }));
    expect(await send()).toMatchObject({ status: 'sent', state: 'Incorrecto' });
    expect(await stateOf(a.recordId)).toMatchObject({ state: 'Incorrecto', error_code: '1100' });
    expect((await app.inject({ method: 'POST', url: `${base()}/verifactu/records/${a.recordId}/correct`, headers: auth(billingT) })).statusCode).toBe(403);
    const c = await app.inject({ method: 'POST', url: `${base()}/verifactu/records/${a.recordId}/correct`, headers: auth(adminT) });
    expect(c.statusCode, c.body).toBe(201);
    const xml = (await db.pool.query('select xml, subsanacion, rechazo_previo from public.verifactu_records where id = $1', [c.json().recordId])).rows[0];
    expect(xml).toMatchObject({ subsanacion: true, rechazo_previo: 'X' });
    expect(xml.xml).toContain('<sum1:Subsanacion>S</sum1:Subsanacion>\n  <sum1:RechazoPrevio>X</sum1:RechazoPrevio>');
    // No es pot esmenar dues vegades el mateix registre
    expect((await app.inject({ method: 'POST', url: `${base()}/verifactu/records/${a.recordId}/correct`, headers: auth(adminT) })).statusCode).toBe(409);
    aeat.setDecide(() => ({ state: 'Correcto' }));
    skipWait();
    expect(await send()).toMatchObject({ status: 'sent', state: 'Correcto', records: 1 });
    expect(aeat.requests.at(-1)!.records[0]).toMatchObject({ subsanacion: true, invoiceNumber: a.number });
  });

  it('una alta acceptada amb errors s’esmena només amb Subsanacion=S', async () => {
    skipWait();
    const a = await issue();
    aeat.setDecide(() => ({ state: 'AceptadoConErrores', code: '2000', description: 'Avís de prova' }));
    expect(await send()).toMatchObject({ status: 'sent', state: 'Correcto' });
    const c = await app.inject({ method: 'POST', url: `${base()}/verifactu/records/${a.recordId}/correct`, headers: auth(adminT) });
    expect(c.statusCode, c.body).toBe(201);
    const r = (await db.pool.query('select subsanacion, rechazo_previo from public.verifactu_records where id = $1', [c.json().recordId])).rows[0];
    expect(r).toEqual({ subsanacion: true, rechazo_previo: null });
    // Un registre correcte no es pot esmenar
    aeat.setDecide(() => ({ state: 'Correcto' }));
    skipWait(); expect(await send()).toMatchObject({ status: 'sent', records: 1 });
    expect((await app.inject({ method: 'POST', url: `${base()}/verifactu/records/${c.json().recordId}/correct`, headers: auth(adminT) })).statusCode).toBe(409);
  });

  it('anul·lar una factura amb l’alta rebutjada genera SinRegistroPrevio=S', async () => {
    skipWait();
    const a = await issue();
    aeat.setDecide(() => ({ state: 'Incorrecto', code: '1100', description: 'Error' }));
    await send();
    const c = await app.inject({ method: 'POST', url: `${base()}/documents/${a.id}/cancel`, headers: auth(adminT), payload: { reason: 'No s’havia d’expedir' } });
    expect(c.statusCode, c.body).toBe(200);
    const r = (await db.pool.query('select sin_registro_previo, xml from public.verifactu_records where id = $1', [c.json().recordId])).rows[0];
    expect(r.sin_registro_previo).toBe(true);
    aeat.setDecide(() => ({ state: 'Correcto' }));
    skipWait();
    expect(await send()).toMatchObject({ status: 'sent', records: 1 });
    expect(aeat.requests.at(-1)!.records[0]).toMatchObject({ operation: 'Anulacion', invoiceNumber: a.number });
  });

  it('una anul·lació rebutjada es pot reenviar encara que el document ja estigui anul·lat', async () => {
    skipWait();
    const a = await issue();
    await send();
    const c = await app.inject({ method: 'POST', url: `${base()}/documents/${a.id}/cancel`, headers: auth(adminT), payload: { reason: 'Error' } });
    aeat.setDecide(() => ({ state: 'Incorrecto', code: '3001', description: 'Error de prova' }));
    skipWait(); await send();
    const re = await app.inject({ method: 'POST', url: `${base()}/verifactu/records/${c.json().recordId}/correct`, headers: auth(adminT) });
    expect(re.statusCode, re.body).toBe(201);
    aeat.setDecide(() => ({ state: 'Correcto' }));
    skipWait();
    expect(await send()).toMatchObject({ status: 'sent', state: 'Correcto' });
  });

  it('un registre que l’AEAT ja tenia (duplicat) queda com a correcte', async () => {
    skipWait();
    const a = await issue();
    aeat.setDecide(() => ({ state: 'Duplicado' }));
    await send();
    const s = await stateOf(a.recordId);
    expect(s.state).toBe('Correcto');
    expect(s.error_description).toMatch(/Ja registrat/);
  });

  it('la cadena continua íntegra després de tot el procés', async () => {
    const r = await app.inject({ method: 'GET', url: `${base()}/verifactu/integrity`, headers: auth(adminT) });
    expect(r.json()).toMatchObject({ ok: true });
  });

  it('no envia mai a producció fins que s’autoritzi', async () => {
    const other = await createCompany();
    await db.pool.query(`update public.companies set aeat_env = 'prod' where id = $1`, [other.id]);
    const t = await token(other.billing);
    const d = await app.inject({ method: 'POST', url: `/v1/companies/${other.id}/documents`, headers: auth(t), payload: invoiceBody(other) });
    await app.inject({ method: 'POST', url: `/v1/companies/${other.id}/documents/${d.json().id}/issue`, headers: auth(t), payload: {} });
    expect(await send(other.id)).toEqual({ status: 'skipped', reason: 'prod_disabled' });
  });
});
