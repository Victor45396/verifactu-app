/**
 * Fase 9: el repositori real de la interfície (apps/web/src/data/live.ts) contra l'API de veritat,
 * per HTTP, amb Postgres i el motor VERI*FACTU. És el mateix codi que executa el navegador.
 */
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LiveRepository } from '../../web/src/data/live.js';
import { db, makeApp, token, validDni } from './helpers.js';

const { app } = makeApp();
let url: string;
let userId: string;
let repo: LiveRepository;

beforeAll(async () => {
  await app.listen({ port: 0, host: '127.0.0.1' });
  url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  userId = (await db.pool.query<{ id: string }>(`insert into auth.users (email) values ('nou${Date.now()}@exemple.test') returning id`)).rows[0]!.id;
  const t = await token(userId);
  repo = new LiveRepository({ apiUrl: url, getToken: async () => t });
});
afterAll(async () => { await app.close(); await db.end(); });

describe('repositori real de la interfície', () => {
  it('alta d’empresa, configuració, clients, productes i un cicle de facturació complet', async () => {
    // Un usuari nou no té empresa; en dona d'alta una i en queda administrador
    expect((await repo.request<{ companies: unknown[] }>('GET', '/v1/me')).companies).toEqual([]);
    const nif = validDni();
    const c = await repo.request<{ id: string }>('POST', '/v1/companies', { nif, legalName: 'Taller Nou SL', addressLine: 'Carrer Nou 1', postalCode: '43001', city: 'Tarragona' });
    repo.companyId = c.id;
    expect(await repo.getCompany()).toMatchObject({ nif, legalName: 'Taller Nou SL', aeatEnv: 'test' });
    expect((await repo.listMembers()).map((m) => m.role)).toEqual(['admin']);

    // Valors per defecte: sèries i tipus d'IVA habituals
    const series = await repo.listSeries();
    expect(series.map((s) => `${s.kind}:${s.code}`).sort()).toEqual(['delivery_note:A', 'invoice:F', 'quote:P', 'rectifying:R', 'simplified:T']);
    const rates = await repo.listTaxRates();
    expect(rates.find((r) => r.isDefault)).toMatchObject({ rate: 21 });

    // Configuració
    const company = await repo.getCompany();
    await repo.saveCompany({ ...company, tradeName: 'Taller Nou', email: 'hola@tallernou.test' });
    expect(await repo.getCompany()).toMatchObject({ tradeName: 'Taller Nou', email: 'hola@tallernou.test' });
    const bank = await repo.saveBankAccount({ id: crypto.randomUUID(), label: 'Principal', iban: 'ES91 2100 0418 4502 0005 1332', bic: '', isDefault: true });
    expect(bank.iban).toBe('ES9121000418450200051332');
    // Una sèrie creada no pot canviar de codi (numeració correlativa)
    const f = series.find((s) => s.kind === 'invoice')!;
    expect((await repo.saveSeries({ ...f, code: 'X', description: 'Factures ordinàries' })).code).toBe('F');

    // Clients i productes
    const customer = await repo.saveCustomer({
      id: crypto.randomUUID(), nif: 'b12345674', idCountry: null, idType: null, idNumber: null, legalName: 'Client Bo SL', tradeName: '',
      addressLine: 'Plaça 3', postalCode: '25001', city: 'Lleida', province: '', countryCode: 'ES', email: '', phone: '', notes: '', archived: false, createdAt: '',
    });
    expect(customer).toMatchObject({ nif: 'B12345674', email: '' });
    await repo.saveCustomer({ ...customer, phone: '973000000' });
    expect((await repo.getCustomer(customer.id))!.phone).toBe('973000000');
    await expect(repo.saveCustomer({ ...customer, id: crypto.randomUUID(), nif: 'X' })).rejects.toThrow(/NIF no vàlid/);
    const product = await repo.saveProduct({ id: crypto.randomUUID(), reference: 'REV', name: 'Revisió', description: '', unitPrice: 80, taxRateId: rates.find((r) => r.isDefault)!.id, discountPct: 0, isService: true, active: true });
    expect(product.unitPrice).toBe(80);

    // Esborrany → factura
    const draft = await repo.saveDraft({
      id: crypto.randomUUID(), kind: 'invoice', status: 'draft', seriesId: f.id, number: null, issueDate: null, operationDate: null, dueDate: null,
      customerId: customer.id, customerSnapshot: null, invoiceType: null, rectificationType: null, rectifiedDocumentId: null, rectificationReason: '',
      description: 'Revisió anual', notes: '', withholdingPct: 0, baseTotal: 0, taxTotal: 0, surchargeTotal: 0, withholdingTotal: 0, grandTotal: 0,
      paymentStatus: 'pending', paidAmount: 0, sourceDocumentId: null, createdAt: '', issuedAt: null,
      lines: [{ id: crypto.randomUUID(), productId: product.id, description: 'Revisió', quantity: 2, unitPrice: 80, discountPct: 0, taxRate: 21, surchargeRate: 0 }],
    });
    expect(draft).toMatchObject({ status: 'draft', grandTotal: 193.6, baseTotal: 160 });
    const edited = await repo.saveDraft({ ...draft, lines: [{ ...draft.lines[0]!, quantity: 3 }] });
    expect(edited.id).toBe(draft.id);
    expect(edited.grandTotal).toBe(290.4);

    const issued = await repo.issueDocument(draft.id);
    expect(issued).toMatchObject({ status: 'issued', invoiceType: 'F1', customerSnapshot: { legalName: 'Client Bo SL', nif: 'B12345674' } });
    expect(issued.number).toMatch(/^F-\d{4}-00001$/);
    await expect(repo.saveDraft(issued)).rejects.toThrow();

    await repo.addPayment({ documentId: issued.id, paidOn: new Date().toISOString().slice(0, 10), amount: 290.4, method: 'transfer' });
    expect((await repo.getDocument(issued.id))!.paymentStatus).toBe('paid');
    expect(await repo.listPayments(issued.id)).toHaveLength(1);

    // Rectificativa i anul·lació
    const rect = await repo.createRectifyingDraft(issued.id);
    expect(rect).toMatchObject({ kind: 'rectifying', status: 'draft', rectifiedDocumentId: issued.id });
    const rIssued = await repo.issueDocument(rect.id);
    expect(rIssued.invoiceType).toBe('R4');
    const cancelled = await repo.cancelDocument(rIssued.id, 'Rectificativa expedida per error');
    expect(cancelled.status).toBe('cancelled');

    // Llistats i registres VERI*FACTU
    expect((await repo.listDocuments(['invoice'])).map((d) => d.number)).toEqual([issued.number]);
    const records = await repo.listRecords();
    expect(records.map((r) => r.recordType).sort()).toEqual(['alta', 'alta', 'anulacion']);
    expect(records.every((r) => r.state === 'pending' && /^[0-9A-F]{64}$/.test(r.hash))).toBe(true);

    // Despeses
    const exp = await repo.saveExpense({ id: crypto.randomUUID(), supplierName: 'Proveïdor SA', supplierNif: 'A00000001', invoiceNumber: 'P-1', issueDate: '2026-12-01', category: 'Material', baseTotal: 100, taxTotal: 21, grandTotal: 121, deductible: true });
    expect((await repo.listExpenses()).map((e) => e.id)).toEqual([exp.id]);
  });

  it('un usuari d’una altra empresa no hi pot accedir amb el mateix repositori', async () => {
    const other = (await db.pool.query<{ id: string }>(`insert into auth.users (email) values ('altre${Date.now()}@exemple.test') returning id`)).rows[0]!.id;
    const t = await token(other);
    const r2 = new LiveRepository({ apiUrl: url, getToken: async () => t });
    r2.companyId = repo.companyId;
    await expect(r2.listCustomers()).rejects.toMatchObject({ status: 403 });
    await expect(r2.getCompany()).rejects.toMatchObject({ status: 403 });
  });
});
