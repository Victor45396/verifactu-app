import { createHash, randomInt } from 'node:crypto';
import { toAeatDate } from '@verifactu/billing';
import { SignJWT } from 'jose';
import pg from 'pg';
import { buildApp } from '../src/app.js';
import { supabaseVerifier } from '../src/auth.js';
import { Db, type Tx } from '../src/db.js';
import type { AltaContext, AnulacionContext, GeneratedRecord, RecordGenerator } from '../src/ports/record-generator.js';
import { createMailer } from '../src/services/mailer.js';
import { API_DATABASE_URL } from './global-setup.js';

export const SECRET = 'secret-de-proves-de-com-a-minim-32-caracters';
export const db = Db.fromUrl(API_DATABASE_URL, 5);
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex').toUpperCase();

/** Hora de Madrid ISO 8601 amb zona, sense mil·lisegons. */
export function madridTimestamp(d = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset' }).formatToParts(d);
  const g = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}:${g('second')}${g('timeZoneName').replace('GMT', '') || '+00:00'}`;
}

/**
 * Generador de proves: encadena registres i calcula l'empremta segons l'especificació,
 * però amb un XML buit. El generador real és el de la fase 6.
 */
export class TestRecordGenerator implements RecordGenerator {
  calls: string[] = [];
  private async insert(tx: Tx, type: 'alta' | 'anulacion', company: { id: string; nif: string }, docId: string, number: string, date: string, extra: { invoiceType?: string; tax?: string; total?: string }): Promise<GeneratedRecord> {
    const h = (await tx.query<{ last_record_id: string; last_hash: string; last_seq: string }>(
      'select last_record_id, last_hash, last_seq from public.verifactu_chain_heads where issuer_nif = $1 for update', [company.nif])).rows[0];
    const gen = madridTimestamp();
    const prev = h?.last_hash ?? '';
    const input = type === 'alta'
      ? `IDEmisorFactura=${company.nif}&NumSerieFactura=${number}&FechaExpedicionFactura=${toAeatDate(date)}&TipoFactura=${extra.invoiceType}&CuotaTotal=${extra.tax}&ImporteTotal=${extra.total}&Huella=${prev}&FechaHoraHusoGenRegistro=${gen}`
      : `IDEmisorFacturaAnulada=${company.nif}&NumSerieFacturaAnulada=${number}&FechaExpedicionFacturaAnulada=${toAeatDate(date)}&Huella=${prev}&FechaHoraHusoGenRegistro=${gen}`;
    const hash = sha(input);
    const { rows } = await tx.query<{ id: string }>(
      `insert into public.verifactu_records (company_id, issuer_nif, chain_seq, record_type, document_id, invoice_number, invoice_date, invoice_type,
         tax_total, grand_total, previous_record_id, previous_hash, generated_at, generated_at_text, hash_input, hash, xml, system_info, environment)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::timestamptz,$14,$15,$16,'<prova/>','{}'::jsonb,'test') returning id`,
      [company.id, company.nif, h ? Number(h.last_seq) + 1 : 1, type, docId, number, date, extra.invoiceType ?? null, extra.tax ?? null, extra.total ?? null,
       h?.last_record_id ?? null, h?.last_hash ?? null, gen, gen, input, hash]);
    this.calls.push(`${type}:${number}`);
    return { recordId: rows[0]!.id, hash, qrUrl: null };
  }
  alta(tx: Tx, c: AltaContext) {
    // La CuotaTotal i l'ImporteTotal es confirmaran a la fase 6 contra l'especificació.
    return this.insert(tx, 'alta', c.company, c.document.id, c.document.number, c.document.issueDate, { invoiceType: c.document.invoiceType, tax: c.totals.tax, total: c.totals.invoiceTotal });
  }
  anulacion(tx: Tx, c: AnulacionContext) {
    return this.insert(tx, 'anulacion', c.company, c.document.id, c.document.number, c.document.issueDate, {});
  }
}

export function makeApp(records: RecordGenerator = new TestRecordGenerator()) {
  const mailer = createMailer({ from: 'Proves <proves@exemple.test>' });
  const sent: unknown[] = [];
  const app = buildApp({
    db, records, corsOrigin: 'http://localhost:5173',
    verifier: supabaseVerifier({ secret: SECRET, audience: 'authenticated' }),
    mailer: { send: async (m) => { sent.push(m); return mailer.send(m); } },
  });
  return { app, sent, records };
}

export async function token(userId: string, opts: { secret?: string; exp?: string } = {}): Promise<string> {
  return new SignJWT({ email: `${userId.slice(0, 8)}@exemple.test`, role: 'authenticated' })
    .setProtectedHeader({ alg: 'HS256' }).setSubject(userId).setAudience('authenticated')
    .setIssuedAt().setExpirationTime(opts.exp ?? '1h')
    .sign(new TextEncoder().encode(opts.secret ?? SECRET));
}

export function validDni(): string {
  const n = randomInt(10_000_000, 99_999_999);
  return `${n}${'TRWAGMYFPDXBNJZSQVHLCKE'[n % 23]}`;
}

export interface TestCompany {
  id: string; nif: string; admin: string; billing: string; viewer: string; outsider: string;
  series: { invoice: string; simplified: string; rectifying: string; quote: string; delivery_note: string };
  customer: string;
}

export async function createCompany(): Promise<TestCompany> {
  const pool: pg.Pool = db.pool;
  const users: string[] = [];
  for (let i = 0; i < 4; i++) users.push((await pool.query<{ id: string }>('insert into auth.users (email) values ($1) returning id', [`u${randomInt(1e9)}@exemple.test`])).rows[0]!.id);
  const [admin, billing, viewer, outsider] = users as [string, string, string, string];
  const nif = validDni();
  const c = (await pool.query<{ id: string }>(
    `insert into public.companies (nif, legal_name, address_line, postal_code, city) values ($1,'Empresa de Prova SL','Carrer Major 1','08001','Barcelona') returning id`, [nif])).rows[0]!.id;
  await pool.query(`insert into public.company_members (company_id, user_id, role) values ($1,$2,'admin'),($1,$3,'billing'),($1,$4,'viewer')`, [c, admin, billing, viewer]);
  const series: Record<string, string> = {};
  for (const [kind, code] of [['invoice', 'F'], ['simplified', 'T'], ['rectifying', 'R'], ['quote', 'P'], ['delivery_note', 'A']] as const) {
    series[kind] = (await pool.query<{ id: string }>(`insert into public.invoice_series (company_id, code, kind, is_default) values ($1,$2,$3,true) returning id`, [c, code, kind])).rows[0]!.id;
  }
  await pool.query(`insert into public.bank_accounts (company_id, label, iban, is_default) values ($1, 'Principal', 'ES9121000418450200051332', true)`, [c]);
  const customer = (await pool.query<{ id: string }>(
    `insert into public.customers (company_id, nif, legal_name, address_line, postal_code, city, email) values ($1,'12345678Z','Client de Prova SA','Avinguda 2','17001','Girona','client@exemple.test') returning id`, [c])).rows[0]!.id;
  return { id: c, nif, admin, billing, viewer, outsider, series: series as TestCompany['series'], customer };
}

export const invoiceBody = (co: TestCompany, over: Record<string, unknown> = {}) => ({
  kind: 'invoice', seriesId: co.series.invoice, customerId: co.customer, description: 'Serveis de consultoria',
  lines: [
    { description: 'Hores de consultoria', quantity: 10, unitPrice: '50', taxRate: 21 },
    { description: 'Llibre tècnic', quantity: 2, unitPrice: '20', taxRate: 4 },
  ],
  ...over,
});
