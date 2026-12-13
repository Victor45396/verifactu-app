import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asService, pool } from '../src/db.js';
import { createCompany, createDraft, insertAltaRecord, issueInvoice, type Company } from '../src/fixtures.js';

let co: Company;
beforeAll(async () => { co = await createCompany(); });
afterAll(() => pool.end());

async function issueWith(fn: Parameters<typeof insertAltaRecord>[3]) {
  return asService(async (tx) => {
    const id = await createDraft(tx, co);
    await tx.query(
      `update public.documents set number = app.next_document_number(series_id), issue_date = current_date,
         status = 'issued', invoice_type = 'F1', customer_snapshot = '{"nif":"A00000001"}' where id = $1`, [id]);
    await insertAltaRecord(tx, co, id, fn);
  });
}

describe('encadenament de registres (L-03, L-05)', () => {
  it('el primer registre porta chain_seq 1 i empremta anterior buida', async () => {
    await issueInvoice(co);
    const { rows } = await pool.query(
      'select chain_seq, previous_hash from public.verifactu_records where issuer_nif = $1 order by chain_seq', [co.nif]);
    expect(rows[0]).toMatchObject({ chain_seq: '1', previous_hash: null });
  });

  it('cada registre nou encadena amb l\'empremta de l\'anterior', async () => {
    await issueInvoice(co);
    await issueInvoice(co);
    const { rows } = await pool.query<{ chain_seq: string; hash: string; previous_hash: string | null }>(
      'select chain_seq, hash, previous_hash from public.verifactu_records where issuer_nif = $1 order by chain_seq', [co.nif]);
    expect(rows.length).toBe(3);
    for (let i = 1; i < rows.length; i++) expect(rows[i]!.previous_hash).toBe(rows[i - 1]!.hash);
    const head = await pool.query('select last_seq, last_hash from public.verifactu_chain_heads where issuer_nif = $1', [co.nif]);
    expect(head.rows[0]).toMatchObject({ last_seq: '3', last_hash: rows[2]!.hash });
  });

  it('rebutja un registre amb una empremta anterior incorrecta', async () => {
    await expect(issueWith({ previousHashOverride: 'A'.repeat(64) })).rejects.toThrow(/VF112/);
  });

  it('rebutja una empremta que no correspon a la cadena d\'entrada', async () => {
    await expect(issueWith({ hashOverride: 'B'.repeat(64) })).rejects.toThrow(/VF132/);
  });

  it('rebutja una data de generació desfasada més d\'1 minut (L-04)', async () => {
    await expect(issueWith({ generatedAt: '2024-01-01T19:20:30+01:00' })).rejects.toThrow(/VF121/);
  });

  it('les emissions simultànies no trenquen la cadena', async () => {
    await Promise.all(Array.from({ length: 6 }, () => issueInvoice(co)));
    const { rows } = await pool.query<{ chain_seq: string; hash: string; previous_hash: string | null }>(
      'select chain_seq, hash, previous_hash from public.verifactu_records where issuer_nif = $1 order by chain_seq', [co.nif]);
    rows.forEach((r, i) => {
      expect(Number(r.chain_seq)).toBe(i + 1);
      if (i > 0) expect(r.previous_hash).toBe(rows[i - 1]!.hash);
    });
    expect(rows.length).toBe(9);
  });
});
