/**
 * Fase 8: proves de seguretat de l'API.
 *  - Matriu de permisos: cada endpoint amb cada rol i amb un usuari d'una altra empresa.
 *  - Aïllament entre empreses (IDOR): identificadors d'una altra empresa.
 *  - JWT manipulats, límits de peticions, capçaleres, injecció, assignació massiva.
 *  - Gestió de membres, registre d'activitat i drets RGPD.
 */
import { SignJWT, UnsecuredJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCompany, db, invoiceBody, makeApp, SECRET, type TestCompany, token } from './helpers.js';

const { app } = makeApp();
let co: TestCompany;
let other: TestCompany;
const T: Record<'admin' | 'billing' | 'viewer' | 'outsider' | 'otherAdmin', string> = {} as never;
type Who = keyof typeof T;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const base = () => `/v1/companies/${co.id}`;

async function draft(): Promise<string> {
  const r = await app.inject({ method: 'POST', url: `${base()}/documents`, headers: auth(T.billing), payload: invoiceBody(co) });
  expect(r.statusCode, r.body).toBe(201);
  return r.json().id;
}
async function issued(): Promise<{ id: string; recordId: string; number: string }> {
  const id = await draft();
  const i = await app.inject({ method: 'POST', url: `${base()}/documents/${id}/issue`, headers: auth(T.billing), payload: {} });
  expect(i.statusCode, i.body).toBe(200);
  return { id, ...i.json() };
}

beforeAll(async () => {
  [co, other] = await Promise.all([createCompany(), createCompany()]);
  [T.admin, T.billing, T.viewer, T.outsider, T.otherAdmin] = await Promise.all(
    [co.admin, co.billing, co.viewer, co.outsider, other.admin].map((u) => token(u))) as [string, string, string, string, string];
});
afterAll(async () => { await app.close(); await db.end(); });

// -----------------------------------------------------------------------------
interface Case {
  name: string;
  allowed: Who[];
  req: () => Promise<{ method: 'GET' | 'POST' | 'PUT' | 'DELETE'; url: string; payload?: Record<string, unknown> }>;
}
const cases: Case[] = [
  { name: 'llegir document', allowed: ['admin', 'billing', 'viewer'], req: async () => ({ method: 'GET', url: `${base()}/documents/${await draft()}` }) },
  { name: 'PDF', allowed: ['admin', 'billing', 'viewer'], req: async () => ({ method: 'GET', url: `${base()}/documents/${(await issued()).id}/pdf` }) },
  { name: 'crear esborrany', allowed: ['admin', 'billing'], req: async () => ({ method: 'POST', url: `${base()}/documents`, payload: invoiceBody(co) }) },
  { name: 'modificar esborrany', allowed: ['admin', 'billing'], req: async () => ({ method: 'PUT', url: `${base()}/documents/${await draft()}`, payload: { description: 'Canvi' } }) },
  { name: 'esborrar esborrany', allowed: ['admin', 'billing'], req: async () => ({ method: 'DELETE', url: `${base()}/documents/${await draft()}` }) },
  { name: 'expedir', allowed: ['admin', 'billing'], req: async () => ({ method: 'POST', url: `${base()}/documents/${await draft()}/issue`, payload: {} }) },
  { name: 'rectificar', allowed: ['admin', 'billing'], req: async () => ({ method: 'POST', url: `${base()}/documents/${(await issued()).id}/rectify`, payload: { type: 'I', reason: 'Devolució' } }) },
  { name: 'cobrament', allowed: ['admin', 'billing'], req: async () => ({ method: 'POST', url: `${base()}/documents/${(await issued()).id}/payments`, payload: { paidOn: new Date().toISOString().slice(0, 10), amount: '1.00' } }) },
  { name: 'enviar per correu', allowed: ['admin', 'billing'], req: async () => ({ method: 'POST', url: `${base()}/documents/${(await issued()).id}/email`, payload: { to: 'client@exemple.test' } }) },
  { name: 'anul·lar', allowed: ['admin'], req: async () => ({ method: 'POST', url: `${base()}/documents/${(await issued()).id}/cancel`, payload: { reason: 'Error en l’expedició' } }) },
  { name: 'registres VERI*FACTU', allowed: ['admin', 'billing', 'viewer'], req: async () => ({ method: 'GET', url: `${base()}/verifactu/records` }) },
  { name: 'detall de registre', allowed: ['admin', 'billing', 'viewer'], req: async () => ({ method: 'GET', url: `${base()}/verifactu/records/${(await issued()).recordId}` }) },
  { name: 'integritat', allowed: ['admin', 'billing', 'viewer'], req: async () => ({ method: 'GET', url: `${base()}/verifactu/integrity` }) },
  { name: 'enviaments', allowed: ['admin', 'billing', 'viewer'], req: async () => ({ method: 'GET', url: `${base()}/verifactu/submissions` }) },
  { name: 'esmenar registre', allowed: ['admin'], req: async () => ({ method: 'POST', url: `${base()}/verifactu/records/${(await issued()).recordId}/correct` }) },
  { name: 'veure certificat', allowed: ['admin'], req: async () => ({ method: 'GET', url: `${base()}/certificate` }) },
  { name: 'pujar certificat', allowed: ['admin'], req: async () => ({ method: 'PUT', url: `${base()}/certificate`, payload: { pfxBase64: 'A'.repeat(200), password: 'x' } }) },
  { name: 'revocar certificat', allowed: ['admin'], req: async () => ({ method: 'DELETE', url: `${base()}/certificate` }) },
  { name: 'exportar Excel', allowed: ['admin', 'billing', 'viewer'], req: async () => ({ method: 'GET', url: `${base()}/exports/documents.xlsx?from=2026-01-01&to=2026-12-31` }) },
  { name: 'informe d’IVA', allowed: ['admin', 'billing', 'viewer'], req: async () => ({ method: 'GET', url: `${base()}/reports/vat?year=2026` }) },
  { name: 'llistar membres', allowed: ['admin'], req: async () => ({ method: 'GET', url: `${base()}/members` }) },
  { name: 'afegir membre', allowed: ['admin'], req: async () => ({ method: 'POST', url: `${base()}/members`, payload: { email: 'ningu@exemple.test', role: 'viewer' } }) },
  { name: 'canviar rol', allowed: ['admin'], req: async () => ({ method: 'PUT', url: `${base()}/members/${co.viewer}`, payload: { role: 'viewer' } }) },
  { name: 'treure membre', allowed: ['admin'], req: async () => ({ method: 'DELETE', url: `${base()}/members/${co.outsider}` }) },
  { name: 'registre d’activitat', allowed: ['admin'], req: async () => ({ method: 'GET', url: `${base()}/audit` }) },
  { name: 'exportar dades d’un client', allowed: ['admin'], req: async () => ({ method: 'GET', url: `${base()}/customers/${co.customer}/export` }) },
  { name: 'anonimitzar client', allowed: ['admin'], req: async () => ({ method: 'POST', url: `${base()}/customers/${co.outsider}/anonymize` }) },
];

describe('matriu de permisos', () => {
  for (const c of cases) {
    it(c.name, async () => {
      const who: Who[] = ['viewer', 'billing', 'admin', 'outsider', 'otherAdmin'];
      for (const w of who.filter((x) => !c.allowed.includes(x))) {
        const r = await c.req();
        const res = await app.inject({ ...r, headers: auth(T[w]) });
        expect(res.statusCode, `${w}: ${res.body}`).toBe(403);
      }
      // El rol amb menys privilegis que hi té accés: no ha de rebre mai 401/403
      const least = who.find((x) => c.allowed.includes(x))!;
      const r = await c.req();
      const res = await app.inject({ ...r, headers: auth(T[least]) });
      expect([401, 403], `${least}: ${res.body}`).not.toContain(res.statusCode);
    });
  }

  it('cap ruta de l’API funciona sense sessió', async () => {
    for (const c of cases) {
      const r = await c.req();
      expect((await app.inject(r)).statusCode, c.name).toBe(401);
    }
  });
});

describe('aïllament entre empreses', () => {
  it('un administrador d’una altra empresa no veu res amb identificadors d’aquesta, ni passant pel seu propi companyId', async () => {
    const a = await issued();
    const otherBase = `/v1/companies/${other.id}`;
    for (const url of [`/documents/${a.id}`, `/documents/${a.id}/pdf`, `/verifactu/records/${a.recordId}`, `/customers/${co.customer}/export`]) {
      const r = await app.inject({ method: 'GET', url: `${otherBase}${url}`, headers: auth(T.otherAdmin) });
      expect(r.statusCode, url).toBe(404);
    }
    const list = await app.inject({ method: 'GET', url: `${otherBase}/verifactu/records`, headers: auth(T.otherAdmin) });
    expect(list.json().records.map((x: { id: string }) => x.id)).not.toContain(a.recordId);
    const c = await app.inject({ method: 'POST', url: `${otherBase}/documents/${a.id}/cancel`, headers: auth(T.otherAdmin), payload: { reason: 'Intent maliciós' } });
    expect(c.statusCode).toBe(404);
    const created = await app.inject({ method: 'POST', url: `${otherBase}/documents`, headers: auth(T.otherAdmin), payload: invoiceBody(co) });
    expect([400, 403, 404, 409, 422]).toContain(created.statusCode); // client d'una altra empresa
    expect((await db.pool.query('select status from public.documents where id = $1', [a.id])).rows[0].status).toBe('issued');
  });
});

describe('autenticació', () => {
  const me = (t: string) => app.inject({ method: 'GET', url: '/v1/me', headers: auth(t) });
  it('rebutja JWT sense signatura, d’un altre públic, sense sub vàlid o amb alg manipulat', async () => {
    const none = new UnsecuredJWT({ role: 'authenticated' }).setSubject(co.admin).setAudience('authenticated').setExpirationTime('1h').encode();
    expect((await me(none)).statusCode).toBe(401);
    const key = new TextEncoder().encode(SECRET);
    const aud = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(co.admin).setAudience('anon').setExpirationTime('1h').sign(key);
    expect((await me(aud)).statusCode).toBe(401);
    const sub = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject("' or 1=1 --").setAudience('authenticated').setExpirationTime('1h').sign(key);
    expect((await me(sub)).statusCode).toBe(401);
    const hs512 = await new SignJWT({}).setProtectedHeader({ alg: 'HS512' }).setSubject(co.admin).setAudience('authenticated').setExpirationTime('1h').sign(key);
    expect((await me(hs512)).statusCode).toBe(401);
    const tampered = `${T.viewer.split('.').slice(0, 1)}.${Buffer.from(JSON.stringify({ sub: co.admin, aud: 'authenticated', exp: 9e9 })).toString('base64url')}.${T.viewer.split('.')[2]}`;
    expect((await me(tampered)).statusCode).toBe(401);
  });

  it('bloqueja una IP després de massa intents fallits', async () => {
    const { app: a2 } = makeApp(undefined, undefined, { authFailLimit: { max: 5, windowMs: 60_000 } });
    for (let i = 0; i < 5; i++) expect((await a2.inject({ method: 'GET', url: '/v1/me', headers: auth('dolent') })).statusCode).toBe(401);
    const blocked = await a2.inject({ method: 'GET', url: '/v1/me', headers: auth(T.admin) });
    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    await a2.close();
  });

  it('limita les peticions per usuari', async () => {
    const { app: a2 } = makeApp(undefined, undefined, { rateLimit: { max: 3, windowMs: 60_000 } });
    for (let i = 0; i < 3; i++) expect((await a2.inject({ method: 'GET', url: '/v1/me', headers: auth(T.viewer) })).statusCode).toBe(200);
    expect((await a2.inject({ method: 'GET', url: '/v1/me', headers: auth(T.viewer) })).statusCode).toBe(429);
    // Un altre usuari no en queda afectat
    expect((await a2.inject({ method: 'GET', url: '/v1/me', headers: auth(T.billing) })).statusCode).toBe(200);
    await a2.close();
  });
});

describe('entrada i sortida', () => {
  it('posa capçaleres de seguretat', async () => {
    const r = await app.inject({ method: 'GET', url: '/v1/me', headers: auth(T.admin) });
    expect(r.headers).toMatchObject({
      'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    });
    expect(r.headers['strict-transport-security']).toMatch(/max-age=\d+/);
  });

  it('els paràmetres no permeten injecció SQL', async () => {
    const bad = await app.inject({ method: 'GET', url: `${base()}/verifactu/records?documentId=${encodeURIComponent("' or 1=1 --")}`, headers: auth(T.admin) });
    expect(bad.statusCode).toBe(400);
    const ent = await app.inject({ method: 'GET', url: `${base()}/audit?entity=${encodeURIComponent("x' or '1'='1")}`, headers: auth(T.admin) });
    expect(ent.statusCode).toBe(200);
    expect(ent.json().entries).toEqual([]);
    const id = await app.inject({ method: 'GET', url: `/v1/companies/${encodeURIComponent("1' or '1'='1")}/documents`, headers: auth(T.admin) });
    expect([400, 403, 404]).toContain(id.statusCode);
  });

  it('ignora camps que el client no pot fixar (estat, número, totals)', async () => {
    const r = await app.inject({ method: 'POST', url: `${base()}/documents`, headers: auth(T.billing),
      payload: { ...invoiceBody(co), status: 'issued', number: 'F-2026-99999', grandTotal: '0.01', grand_total: '0.01', companyId: other.id } });
    expect(r.statusCode, r.body).toBe(201);
    const d = (await db.pool.query('select status, number, grand_total, company_id from public.documents where id = $1', [r.json().id])).rows[0];
    expect(d).toEqual({ status: 'draft', number: null, grand_total: '646.60', company_id: co.id });
  });

  it('rebutja cossos massa grans', async () => {
    const r = await app.inject({ method: 'POST', url: `${base()}/documents`, headers: auth(T.billing), payload: { ...invoiceBody(co), description: 'x'.repeat(1_100_000) } });
    expect(r.statusCode).toBe(413);
  });

  it('els errors interns no exposen detalls', async () => {
    const r = await app.inject({ method: 'GET', url: `${base()}/documents/00000000-0000-0000-0000-000000000000`, headers: auth(T.admin) });
    expect(r.statusCode).toBe(404);
    expect(r.body).not.toMatch(/select|postgres|stack/i);
  });
});

describe('membres', () => {
  it('afegeix, canvia de rol i treu membres; mai deixa l’empresa sense administrador', async () => {
    const email = (await db.pool.query<{ email: string }>('select email from auth.users where id = $1', [co.outsider])).rows[0]!.email;
    const add = await app.inject({ method: 'POST', url: `${base()}/members`, headers: auth(T.admin), payload: { email: email.toUpperCase(), role: 'viewer' } });
    expect(add.statusCode, add.body).toBe(201);
    expect((await app.inject({ method: 'GET', url: `${base()}/documents/${await draft()}`, headers: auth(T.outsider) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `${base()}/members`, headers: auth(T.admin), payload: { email, role: 'viewer' } })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: `${base()}/members`, headers: auth(T.admin), payload: { email: 'no-existeix@exemple.test', role: 'viewer' } })).statusCode).toBe(404);

    const list = await app.inject({ method: 'GET', url: `${base()}/members`, headers: auth(T.admin) });
    expect(list.json().members.map((m: { role: string }) => m.role).sort()).toEqual(['admin', 'billing', 'viewer', 'viewer']);

    // L'únic administrador no es pot treure ni degradar
    const self = await app.inject({ method: 'PUT', url: `${base()}/members/${co.admin}`, headers: auth(T.admin), payload: { role: 'viewer' } });
    expect(self.statusCode).toBe(409);
    expect(self.json().error).toBe('VF300');
    expect((await app.inject({ method: 'DELETE', url: `${base()}/members/${co.admin}`, headers: auth(T.admin) })).statusCode).toBe(409);

    // Amb un segon administrador, sí
    expect((await app.inject({ method: 'PUT', url: `${base()}/members/${co.outsider}`, headers: auth(T.admin), payload: { role: 'admin' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'PUT', url: `${base()}/members/${co.outsider}`, headers: auth(T.admin), payload: { role: 'viewer' } })).statusCode).toBe(200);

    const del = await app.inject({ method: 'DELETE', url: `${base()}/members/${co.outsider}`, headers: auth(T.admin) });
    expect(del.statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: `${base()}/verifactu/records`, headers: auth(T.outsider) })).statusCode).toBe(403);

    const log = await app.inject({ method: 'GET', url: `${base()}/audit?entity=company_members&entityId=${co.outsider}`, headers: auth(T.admin) });
    expect(log.json().entries.map((e: { action: string }) => e.action)).toEqual(['member.remove', 'member.role', 'member.role', 'member.add']);
  });

  it('un administrador no pot tocar els membres d’una altra empresa ni amb accés directe a la BD', async () => {
    await expect(db.asUser(co.admin, (tx) => tx.query(`update public.company_members set role = 'viewer' where company_id = $1`, [other.id])))
      .resolves.toMatchObject({ rowCount: 0 });
    await expect(db.asUser(co.billing, (tx) => tx.query(`insert into public.company_members (company_id, user_id, role) values ($1, $2, 'admin')`, [co.id, co.outsider])))
      .rejects.toThrow(/row-level security/);
  });
});

describe('registre d’activitat', () => {
  it('registra qui fa cada acció, des d’on, i no es pot alterar', async () => {
    const a = await issued();
    const r = await app.inject({ method: 'GET', url: `${base()}/audit?entityId=${a.id}`, headers: { ...auth(T.admin), 'user-agent': 'proves' } });
    expect(r.statusCode).toBe(200);
    const issue = r.json().entries.find((e: { action: string }) => e.action === 'document.issue');
    expect(issue).toMatchObject({ user_id: co.billing, entity: 'documents', entity_id: a.id });
    expect(issue.ip).toBeTruthy();
    await expect(db.pool.query('update public.audit_log set action = $1 where entity_id = $2', ['res', a.id])).rejects.toThrow(/VF/);
    await expect(db.pool.query('delete from public.audit_log where entity_id = $1', [a.id])).rejects.toThrow(/VF/);
  });
});

describe('RGPD', () => {
  it('exporta, i anonimitza conservant les factures emeses i la cadena de registres', async () => {
    // Client propi d'aquesta prova
    const cust = (await db.pool.query<{ id: string }>(
      `insert into public.customers (company_id, nif, legal_name, address_line, postal_code, city, email, phone)
       values ($1, '00000000T', 'Persona Física Exemple', 'Carrer Fals 3', '25001', 'Lleida', 'persona@exemple.test', '600000000') returning id`, [co.id])).rows[0]!.id;
    const body = invoiceBody(co, { customerId: cust });
    const d = await app.inject({ method: 'POST', url: `${base()}/documents`, headers: auth(T.billing), payload: body });
    await app.inject({ method: 'POST', url: `${base()}/documents/${d.json().id}/issue`, headers: auth(T.billing), payload: {} });
    const pending = await app.inject({ method: 'POST', url: `${base()}/documents`, headers: auth(T.billing), payload: body });

    const ex = await app.inject({ method: 'GET', url: `${base()}/customers/${cust}/export`, headers: auth(T.admin) });
    expect(ex.statusCode).toBe(200);
    expect(ex.headers['content-disposition']).toContain('attachment');
    expect(ex.json().customer).toMatchObject({ legal_name: 'Persona Física Exemple', email: 'persona@exemple.test' });
    expect(ex.json().documents).toHaveLength(2);

    // Amb esborranys pendents no s'anonimitza
    const busy = await app.inject({ method: 'POST', url: `${base()}/customers/${cust}/anonymize`, headers: auth(T.admin) });
    expect(busy.statusCode).toBe(409);
    expect((await app.inject({ method: 'DELETE', url: `${base()}/documents/${pending.json().id}`, headers: auth(T.billing) })).statusCode).toBe(204);

    // Un usuari de facturació no ho pot fer ni per la BD directament
    await expect(db.asUser(co.billing, (tx) => tx.query('update public.customers set anonymized_at = now() where id = $1', [cust]))).rejects.toThrow(/VF302/);

    const an = await app.inject({ method: 'POST', url: `${base()}/customers/${cust}/anonymize`, headers: auth(T.admin) });
    expect(an.statusCode, an.body).toBe(200);
    expect(an.json()).toEqual({ anonymized: true, documentsKept: 1 });
    const c = (await db.pool.query('select legal_name, nif, email, phone, address_line, anonymized_at from public.customers where id = $1', [cust])).rows[0];
    expect(c).toMatchObject({ legal_name: 'Client anonimitzat', nif: null, email: null, phone: null, address_line: null });
    expect(c.anonymized_at).toBeTruthy();

    // La factura emesa conserva les dades (obligació legal) i la cadena continua íntegra
    const inv = (await db.pool.query('select customer_snapshot from public.documents where id = $1', [d.json().id])).rows[0];
    expect(inv.customer_snapshot).toMatchObject({ legal_name: 'Persona Física Exemple', nif: '00000000T' });
    const pdf = await app.inject({ method: 'GET', url: `${base()}/documents/${d.json().id}/pdf`, headers: auth(T.admin) });
    expect(pdf.statusCode).toBe(200);
    const integ = await app.inject({ method: 'GET', url: `${base()}/verifactu/integrity`, headers: auth(T.admin) });
    expect(integ.json()).toMatchObject({ ok: true });

    // Un client anonimitzat no es pot tornar a omplir ni anonimitzar dues vegades
    await expect(db.asUser(co.admin, (tx) => tx.query(`update public.customers set legal_name = 'Persona Física Exemple' where id = $1`, [cust]))).rejects.toThrow(/VF301/);
    expect((await app.inject({ method: 'POST', url: `${base()}/customers/${cust}/anonymize`, headers: auth(T.admin) })).statusCode).toBe(409);
  });
});
