/**
 * Fase 8: seguretat a nivell de base de dades (el navegador hi parla directament amb Supabase).
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asAdmin, asUser, createUser, pool } from '../src/db.js';
import { createCompany, createDraft, issueInvoice, type Company } from '../src/fixtures.js';
import { DATABASE_URL } from '../src/global-setup.js';

let a: Company;
let b: Company;
beforeAll(async () => {
  a = await createCompany();
  b = await createCompany();
  await issueInvoice(a);
});
afterAll(() => pool.end());

describe('referències entre empreses', () => {
  it('no es pot fer servir el client, la sèrie o el document d’una altra empresa', async () => {
    await expect(asUser(a.billing, (tx) => tx.query(
      `insert into public.documents (company_id, kind, series_id, customer_id) values ($1, 'invoice', $2, $3)`, [a.id, a.seriesId, b.customerId])))
      .rejects.toThrow(/VF303/);
    await expect(asUser(a.billing, (tx) => tx.query(
      `insert into public.documents (company_id, kind, series_id, customer_id) values ($1, 'invoice', $2, $3)`, [a.id, b.seriesId, a.customerId])))
      .rejects.toThrow(/VF303/);
    const bDoc = await asUser(b.billing, (tx) => createDraft(tx, b));
    await expect(asUser(a.billing, (tx) => tx.query(
      `insert into public.payments (company_id, document_id, paid_on, amount) values ($1, $2, current_date, 1)`, [a.id, bDoc])))
      .rejects.toThrow(/VF303/);
    // La mateixa operació amb dades pròpies funciona
    await expect(asUser(a.billing, (tx) => tx.query(
      `insert into public.documents (company_id, kind, series_id, customer_id) values ($1, 'invoice', $2, $3)`, [a.id, a.seriesId, a.customerId])))
      .resolves.toMatchObject({ rowCount: 1 });
  });
});

describe('administradors', () => {
  it('l’últim administrador no es pot treure ni degradar, ni tan sols amb service_role', async () => {
    await expect(asUser(a.admin, (tx) => tx.query(`update public.company_members set role = 'billing' where company_id = $1 and user_id = $2`, [a.id, a.admin])))
      .rejects.toThrow(/VF300/);
    await expect(asAdmin((tx) => tx.query('delete from public.company_members where company_id = $1 and user_id = $2', [a.id, a.admin])))
      .rejects.toThrow(/VF300/);
    const second = await createUser();
    await asUser(a.admin, (tx) => tx.query(`insert into public.company_members (company_id, user_id, role) values ($1, $2, 'admin')`, [a.id, second]));
    await expect(asUser(second, (tx) => tx.query('delete from public.company_members where company_id = $1 and user_id = $2', [a.id, a.admin])))
      .resolves.toMatchObject({ rowCount: 1 });
  });
});

describe('còpies de seguretat', () => {
  const root = resolve(import.meta.dirname, '../../..');
  const target = new URL(DATABASE_URL);
  target.pathname = '/verifactu_restore_test';
  const adminUrl = new URL(DATABASE_URL);
  adminUrl.pathname = '/postgres';
  const dir = mkdtempSync(join(tmpdir(), 'vf-backup-'));
  const env = { ...process.env, DATABASE_URL, BACKUP_DIR: dir, BACKUP_PASSPHRASE: 'frase-de-pas-de-proves-prou-llarga', TARGET_DATABASE_URL: target.toString() };

  async function recreateTarget() {
    const c = new pg.Client({ connectionString: adminUrl.toString() });
    await c.connect();
    await c.query('drop database if exists verifactu_restore_test with (force)');
    await c.query('create database verifactu_restore_test');
    await c.end();
  }
  afterAll(async () => {
    rmSync(dir, { recursive: true, force: true });
    const c = new pg.Client({ connectionString: adminUrl.toString() });
    await c.connect();
    await c.query('drop database if exists verifactu_restore_test with (force)');
    await c.end();
  });

  it('la còpia xifrada es restaura amb la cadena intacta i amb les proteccions actives', async () => {
    const file = execFileSync(join(root, 'scripts/backup.sh'), { env, encoding: 'utf8' }).trim().split('\n').at(-1)!;
    // Xifrada: no hi ha text llegible de la BD
    expect(readFileSync(file).includes(Buffer.from('verifactu_records'))).toBe(false);

    // Amb una frase de pas incorrecta no es restaura res
    await recreateTarget();
    expect(() => execFileSync(join(root, 'scripts/restore.sh'), [file], { env: { ...env, BACKUP_PASSPHRASE: 'una-altra-frase-de-pas-llarga' }, stdio: 'pipe' })).toThrow();

    // Un fitxer manipulat es detecta per l'empremta
    await recreateTarget();
    const tampered = join(dir, 'manipulat.dump.enc');
    const bytes = readFileSync(file); bytes[bytes.length - 1]! ^= 1;
    writeFileSync(tampered, bytes);
    copyFileSync(`${file}.sha256`, `${tampered}.sha256`);
    expect(() => execFileSync(join(root, 'scripts/restore.sh'), [tampered], { env, stdio: 'pipe' })).toThrow();

    await recreateTarget();
    execFileSync(join(root, 'scripts/restore.sh'), [file], { env, stdio: 'pipe' });
    const q = 'select id, chain_seq, hash, previous_hash from public.verifactu_records order by issuer_nif, chain_seq';
    const restored = new pg.Client({ connectionString: target.toString() });
    await restored.connect();
    try {
      expect((await restored.query(q)).rows).toEqual((await pool.query(q)).rows);
      const n = 'select count(*)::int as n from public.audit_log';
      expect((await restored.query(n)).rows).toEqual((await pool.query(n)).rows);
      // Les proteccions continuen actives després de restaurar
      await expect(restored.query('update public.verifactu_records set hash = $1', ['0'.repeat(64)])).rejects.toThrow(/VF001/);
      await expect(restored.query('truncate public.audit_log')).rejects.toThrow(/VF/);
      expect((await restored.query(`select count(*)::int as n from pg_policies where schemaname = 'public'`)).rows[0].n).toBeGreaterThan(20);
    } finally {
      await restored.end();
    }

    // No es restaura mai sobre una base de dades amb dades
    expect(() => execFileSync(join(root, 'scripts/restore.sh'), [file], { env, stdio: 'pipe' })).toThrow(/no és buida/);
  }, 120_000);
});
