import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asService, pool } from '../src/db.js';
import { createCompany, type Company } from '../src/fixtures.js';

let co: Company;
beforeAll(async () => { co = await createCompany(); });
afterAll(() => pool.end());

describe('numeració correlativa per sèrie (RD 1619/2012 art. 6.1.a)', () => {
  it('genera números consecutius amb l\'any', async () => {
    const year = new Date().getFullYear();
    const n1 = await asService(async (tx) => (await tx.query('select app.next_document_number($1) as n', [co.seriesId])).rows[0].n);
    const n2 = await asService(async (tx) => (await tx.query('select app.next_document_number($1) as n', [co.seriesId])).rows[0].n);
    expect(n1).toBe(`F-${year}-00001`);
    expect(n2).toBe(`F-${year}-00002`);
  });

  it('reinicia la numeració en canviar d\'any', async () => {
    const n = await asService(async (tx) =>
      (await tx.query(`select app.next_document_number($1, (current_date + interval '1 year')::date) as n`, [co.seriesId])).rows[0].n);
    expect(n).toBe(`F-${new Date().getFullYear() + 1}-00001`);
  });

  it('les peticions simultànies no repeteixen ni salten números', async () => {
    const s = await asService(async (tx) => (await tx.query(
      `insert into public.invoice_series (company_id, code, kind, reset_yearly) values ($1, 'C', 'invoice', false) returning id`, [co.id])).rows[0].id);
    const nums = await Promise.all(Array.from({ length: 20 }, () =>
      asService(async (tx) => (await tx.query('select app.next_document_number($1) as n', [s])).rows[0].n as string)));
    expect(new Set(nums).size).toBe(20);
    expect(nums.map((n) => Number(n.split('-')[1])).sort((x, y) => x - y)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('els usuaris no poden reservar números directament', async () => {
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [co.admin]);
      await client.query('set local role authenticated');
      await expect(client.query('select app.next_document_number($1)', [co.seriesId])).rejects.toThrow(/permission denied/);
    } finally {
      await client.query('rollback');
      client.release();
    }
  });
});
