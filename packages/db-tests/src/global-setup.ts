import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pg from 'pg';

const root = resolve(import.meta.dirname, '../../..');
export const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/verifactu_test';

/** Crea una base de dades neta i hi aplica la simulació de Supabase i totes les migracions. */
export default async function setup(): Promise<void> {
  const url = new URL(DATABASE_URL);
  const dbName = url.pathname.slice(1);
  const adminUrl = new URL(DATABASE_URL);
  adminUrl.pathname = '/postgres';

  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  await admin.query(`drop database if exists ${dbName} with (force)`);
  await admin.query(`create database ${dbName}`);
  await admin.end();

  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    await client.query(readFileSync(join(root, 'supabase/tests/supabase-shim.sql'), 'utf8'));
    const dir = join(root, 'supabase/migrations');
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      try {
        await client.query(readFileSync(join(dir, file), 'utf8'));
      } catch (err) {
        throw new Error(`Migració ${file} fallida: ${(err as Error).message}`);
      }
    }
  } finally {
    await client.end();
  }
}
