import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pg from 'pg';

const root = resolve(import.meta.dirname, '../../..');
const base = process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/verifactu_test';
const url = new URL(base);
const DB_NAME = process.env.TEST_DB_NAME ?? 'verifactu_api_test';
url.pathname = `/${DB_NAME}`;
export const API_DATABASE_URL = url.toString();

/** Base de dades neta amb la simulació de Supabase i totes les migracions. */
export default async function setup(): Promise<void> {
  const adminUrl = new URL(API_DATABASE_URL);
  adminUrl.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  await admin.query(`drop database if exists ${DB_NAME} with (force)`);
  await admin.query(`create database ${DB_NAME}`);
  await admin.end();
  const c = new pg.Client({ connectionString: API_DATABASE_URL });
  await c.connect();
  try {
    await c.query(readFileSync(join(root, 'supabase/tests/supabase-shim.sql'), 'utf8'));
    const dir = join(root, 'supabase/migrations');
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) await c.query(readFileSync(join(dir, f), 'utf8'));
  } finally {
    await c.end();
  }
}
