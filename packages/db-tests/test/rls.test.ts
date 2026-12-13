import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, createUser, pool } from '../src/db.js';
import { createCompany, issueInvoice, type Company } from '../src/fixtures.js';

let a: Company;
let b: Company;
beforeAll(async () => {
  a = await createCompany();
  b = await createCompany();
  await issueInvoice(a);
  await issueInvoice(b);
});
afterAll(() => pool.end());

describe('aïllament entre empreses', () => {
  it('un usuari només veu les dades de la seva empresa', async () => {
    const seen = await asUser(a.viewer, async (tx) => ({
      companies: (await tx.query('select id from public.companies')).rows.map((r) => r.id),
      customers: (await tx.query('select company_id from public.customers')).rows.map((r) => r.company_id),
      records: (await tx.query('select company_id from public.verifactu_records')).rows.map((r) => r.company_id),
    }));
    expect(seen.companies).toEqual([a.id]);
    expect(new Set(seen.customers)).toEqual(new Set([a.id]));
    expect(new Set(seen.records)).toEqual(new Set([a.id]));
  });

  it('un usuari no pot crear dades en una altra empresa', async () => {
    await expect(asUser(a.admin, (tx) => tx.query(
      `insert into public.customers (company_id, nif, legal_name) values ($1, 'A99999999', 'Intrús')`, [b.id])))
      .rejects.toThrow(/row-level security/);
  });

  it('un usuari sense empresa no veu res', async () => {
    const stranger = await createUser();
    const { rows } = await asUser(stranger, (tx) => tx.query('select * from public.documents'));
    expect(rows).toEqual([]);
  });
});

describe('nivells de permís', () => {
  it('el rol de consulta no pot crear clients', async () => {
    await expect(asUser(a.viewer, (tx) => tx.query(
      `insert into public.customers (company_id, nif, legal_name) values ($1, 'A11111111', 'Nou')`, [a.id])))
      .rejects.toThrow(/row-level security/);
  });

  it('el rol de facturació pot crear clients però no canviar la configuració', async () => {
    await asUser(a.billing, (tx) => tx.query(
      `insert into public.customers (company_id, nif, legal_name) values ($1, 'A22222222', 'Nou client')`, [a.id]));
    const r = await asUser(a.billing, (tx) => tx.query(`update public.companies set legal_name = 'Canvi' where id = $1`, [a.id]));
    expect(r.rowCount).toBe(0);
    await expect(asUser(a.billing, (tx) => tx.query(
      `insert into public.invoice_series (company_id, code, kind) values ($1, 'X', 'invoice')`, [a.id])))
      .rejects.toThrow(/row-level security/);
  });

  it('cap usuari pot escriure registres VERI*FACTU directament', async () => {
    await expect(asUser(a.admin, (tx) => tx.query(
      `insert into public.verifactu_record_responses (record_id, submission_id, state) values (gen_random_uuid(), gen_random_uuid(), 'Correcto')`)))
      .rejects.toThrow(/permission denied/);
  });

  it('el certificat xifrat no és llegible des del navegador', async () => {
    await expect(asUser(a.admin, (tx) => tx.query('select pkcs12_ciphertext from public.company_certificates')))
      .rejects.toThrow(/permission denied/);
    await asUser(a.admin, (tx) => tx.query('select id, label, valid_to from public.company_certificates'));
  });

  it('l\'anònim no té accés a cap taula', async () => {
    const client = await pool.connect();
    try {
      await client.query('begin; set local role anon');
      await expect(client.query('select * from public.companies')).rejects.toThrow(/permission denied/);
    } finally {
      await client.query('rollback');
      client.release();
    }
  });

  it('un usuari pot crear la seva empresa i en queda administrador', async () => {
    const owner = await createUser();
    await asUser(owner, (tx) => tx.query(
      `insert into public.companies (nif, legal_name, address_line, postal_code, city) values ('B77777777', 'Nova SL', 'C/ 1', '25001', 'Lleida')`));
    const { rows } = await asUser(owner, (tx) => tx.query('select c.nif, m.role from public.companies c join public.company_members m on m.company_id = c.id'));
    expect(rows).toEqual([{ nif: 'B77777777', role: 'admin' }]);
  });
});
