import { randomInt } from 'node:crypto';
import { PgRecordGenerator, type SystemInfo } from '@verifactu/verifactu';
import { SignJWT } from 'jose';
import pg from 'pg';
import { type AppDeps, buildApp } from '../src/app.js';
import { supabaseVerifier } from '../src/auth.js';
import { Db } from '../src/db.js';
import type { RecordGenerator } from '../src/ports/record-generator.js';
import { qrExtras } from '../src/services/qr-extras.js';
import { createMailer } from '../src/services/mailer.js';
import { API_DATABASE_URL } from './global-setup.js';

export const SECRET = 'secret-de-proves-de-com-a-minim-32-caracters';
export const db = Db.fromUrl(API_DATABASE_URL, 5);

export const system: SystemInfo = {
  producerName: 'Productor de Prova SL', producerNif: 'B12345674', name: 'VerifactuApp', id: 'VA',
  version: '0.6.0-test', installationNumber: 'TEST-0001', onlyVerifactu: true, multiOt: true, multipleOt: false,
};

export function makeApp(records: RecordGenerator = new PgRecordGenerator({ system }), certMasterKey?: string, extra: Partial<AppDeps> = {}) {
  const mailer = createMailer({ from: 'Proves <proves@exemple.test>' });
  const sent: unknown[] = [];
  const app = buildApp({
    db, records, corsOrigin: 'http://localhost:5173', certMasterKey,
    pdfExtras: (c, d) => qrExtras(db, c, d),
    verifier: supabaseVerifier({ secret: SECRET, audience: 'authenticated' }),
    mailer: { send: async (m) => { sent.push(m); return mailer.send(m); } },
    ...extra,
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
