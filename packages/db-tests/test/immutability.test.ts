import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asAdmin, asService, asUser, pool } from '../src/db.js';
import { createCompany, createDraft, issueInvoice, type Company } from '../src/fixtures.js';

let co: Company;
let invoiceId: string;
beforeAll(async () => {
  co = await createCompany();
  invoiceId = await issueInvoice(co);
});
afterAll(() => pool.end());

describe('registres només d\'afegir (L-02, L-07)', () => {
  it('cap rol pot modificar un registre de facturació, ni el superusuari', async () => {
    for (const run of [asService, asAdmin]) {
      await expect(run((tx) => tx.query(`update public.verifactu_records set grand_total = 0 where document_id = $1`, [invoiceId])))
        .rejects.toThrow(/VF001/);
    }
  });

  it('cap rol pot esborrar un registre de facturació', async () => {
    await expect(asAdmin((tx) => tx.query(`delete from public.verifactu_records where document_id = $1`, [invoiceId])))
      .rejects.toThrow(/VF001/);
  });

  it('no es pot buidar la taula de registres', async () => {
    await expect(asAdmin((tx) => tx.query('truncate public.verifactu_records cascade'))).rejects.toThrow(/VF001/);
  });

  it('la capçalera de la cadena no es pot manipular directament', async () => {
    await expect(asAdmin((tx) => tx.query(`update public.verifactu_chain_heads set last_seq = 99 where issuer_nif = $1`, [co.nif])))
      .rejects.toThrow(/VF002/);
  });

  it('l\'auditoria no es pot modificar', async () => {
    await asService((tx) => tx.query(`insert into public.audit_log (company_id, action, entity) values ($1, 'test', 'document')`, [co.id]));
    await expect(asAdmin((tx) => tx.query(`delete from public.audit_log where company_id = $1`, [co.id]))).rejects.toThrow(/VF001/);
  });
});

describe('documents emesos (L-01)', () => {
  it('els camps fiscals d\'una factura emesa no es poden modificar', async () => {
    await expect(asService((tx) => tx.query(`update public.documents set grand_total = 1 where id = $1`, [invoiceId])))
      .rejects.toThrow(/VF203/);
    await expect(asService((tx) => tx.query(`update public.documents set number = 'X-1' where id = $1`, [invoiceId])))
      .rejects.toThrow(/VF203/);
  });

  it('una factura emesa no es pot esborrar', async () => {
    await expect(asAdmin((tx) => tx.query(`delete from public.documents where id = $1`, [invoiceId]))).rejects.toThrow(/VF200/);
  });

  it('les línies d\'una factura emesa no es poden tocar', async () => {
    await expect(asService((tx) => tx.query(`update public.document_lines set unit_price = 1 where document_id = $1`, [invoiceId])))
      .rejects.toThrow(/VF210/);
    await expect(asService((tx) => tx.query(
      `insert into public.document_lines (document_id, company_id, position, description) values ($1, $2, 9, 'extra')`,
      [invoiceId, co.id]))).rejects.toThrow(/VF210/);
  });

  it('els cobraments sí que actualitzen l\'estat de cobrament', async () => {
    await asUser(co.billing, (tx) => tx.query(
      `insert into public.payments (company_id, document_id, paid_on, amount) values ($1, $2, current_date, 121)`, [co.id, invoiceId]));
    const { rows } = await pool.query('select payment_status, paid_amount from public.documents where id = $1', [invoiceId]);
    expect(rows[0]).toMatchObject({ payment_status: 'paid', paid_amount: '121.00' });
  });

  it('no es pot emetre una factura sense registre d\'alta a la mateixa transacció', async () => {
    await expect(asService(async (tx) => {
      const id = await createDraft(tx, co);
      await tx.query(
        `update public.documents set number = app.next_document_number(series_id), issue_date = current_date,
           status = 'issued', invoice_type = 'F1', customer_snapshot = '{}' where id = $1`, [id]);
    })).rejects.toThrow(/VF220/);
  });

  it('un usuari no pot emetre directament saltant-se l\'API', async () => {
    const draftId = await asUser(co.billing, (tx) => createDraft(tx, co));
    await expect(asUser(co.billing, (tx) => tx.query(
      `update public.documents set status = 'issued', number = 'F-1', issue_date = current_date, invoice_type = 'F1' where id = $1`,
      [draftId]))).rejects.toThrow(/VF201/);
  });

  it('no es pot anul·lar sense registre d\'anul·lació', async () => {
    await expect(asService((tx) => tx.query(
      `update public.documents set status = 'cancelled', cancelled_at = now() where id = $1`, [invoiceId])))
      .rejects.toThrow(/VF221/);
  });

  it('un esborrany sí que es pot modificar i esborrar', async () => {
    const draftId = await asUser(co.billing, (tx) => createDraft(tx, co));
    await asUser(co.billing, (tx) => tx.query(`update public.documents set description = 'Canvi' where id = $1`, [draftId]));
    await asUser(co.billing, (tx) => tx.query(`delete from public.documents where id = $1`, [draftId]));
  });
});
