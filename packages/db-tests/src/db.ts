import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { DATABASE_URL } from './global-setup.js';

export const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 8 });

export type Tx = pg.PoolClient;

async function inTx<T>(setup: string[], fn: (tx: Tx) => Promise<T>, commit: boolean): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    for (const s of setup) await client.query(s);
    const result = await fn(client);
    await client.query(commit ? 'commit' : 'rollback');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Executa com un usuari autenticat de Supabase (RLS activa). */
export function asUser<T>(userId: string, fn: (tx: Tx) => Promise<T>, commit = true): Promise<T> {
  return inTx(
    [`select set_config('request.jwt.claim.sub', '${userId}', true)`, 'set local role authenticated'],
    fn,
    commit,
  );
}

/** Executa com l'API o el worker (service_role, sense RLS). */
export function asService<T>(fn: (tx: Tx) => Promise<T>, commit = true): Promise<T> {
  return inTx(['set local role service_role'], fn, commit);
}

/** Executa com a superusuari (per preparar dades de prova). */
export function asAdmin<T>(fn: (tx: Tx) => Promise<T>, commit = true): Promise<T> {
  return inTx([], fn, commit);
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex').toUpperCase();
}

/** Data i hora ISO 8601 amb zona horària de Madrid, sense mil·lisegons. */
export function madridTimestamp(d = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23', timeZoneName: 'longOffset',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const offset = get('timeZoneName').replace('GMT', '') || '+00:00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}${offset}`;
}

export async function createUser(email = `${randomUUID()}@exemple.test`): Promise<string> {
  const { rows } = await pool.query<{ id: string }>('insert into auth.users (email) values ($1) returning id', [email]);
  return rows[0]!.id;
}

let nifCounter = 0;
/** NIF de prova únic (format vàlid, no real). */
export function testNif(): string {
  nifCounter += 1;
  return `B${String(Date.now() % 1e6).padStart(6, '0')}${String(nifCounter).padStart(2, '0')}`.slice(0, 9);
}
