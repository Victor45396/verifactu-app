import { beforeEach, describe, expect, it } from 'vitest';
import { DemoRepository, emptyDocument } from '../data/demo';
import { sha256Hex } from '../lib/hash';

let repo: DemoRepository;
beforeEach(() => { localStorage.clear(); repo = new DemoRepository(); });

async function draftInvoice() {
  const series = (await repo.listSeries()).find((s) => s.kind === 'invoice')!;
  const customer = (await repo.listCustomers())[0]!;
  return repo.saveDraft({
    ...emptyDocument('invoice', series.id),
    customerId: customer.id,
    description: 'Prova',
    lines: [{ id: 'l1', productId: null, description: 'Servei', quantity: 2, unitPrice: 50, discountPct: 0, taxRate: 21, surchargeRate: 0 }],
  });
}

describe('repositori de demostració', () => {
  it('la funció d\'empremta reprodueix el vector oficial de l\'AEAT', async () => {
    const input = 'IDEmisorFactura=89890001K&NumSerieFactura=12345678/G33&FechaExpedicionFactura=01-01-2024&TipoFactura=F1&CuotaTotal=12.35&ImporteTotal=123.45&Huella=&FechaHoraHusoGenRegistro=2024-01-01T19:20:30+01:00';
    expect(await sha256Hex(input)).toBe('3C464DAF61ACB827C65FDA19F352A4E3BDC2C640E9E9FC4CC058073F38F12F60');
  });

  it('les dades inicials formen una cadena íntegra', async () => {
    const recs = (await repo.listRecords()).sort((a, b) => a.chainSeq - b.chainSeq);
    expect(recs.length).toBeGreaterThan(30);
    expect(recs[0]!.previousHash).toBeNull();
    recs.slice(1).forEach((r, i) => expect(r.previousHash).toBe(recs[i]!.hash));
  });

  it('emetre numera la factura i afegeix un registre encadenat', async () => {
    const before = await repo.listRecords();
    const draft = await draftInvoice();
    const issued = await repo.issueDocument(draft.id);
    expect(issued.status).toBe('issued');
    expect(issued.number).toMatch(/^F-\d{4}-\d{5}$/);
    expect(issued).toMatchObject({ baseTotal: 100, taxTotal: 21, grandTotal: 121, invoiceType: 'F1' });
    const after = await repo.listRecords();
    expect(after[0]).toMatchObject({ recordType: 'alta', documentId: draft.id, chainSeq: before[0]!.chainSeq + 1, previousHash: before[0]!.hash, state: 'pending' });
  });

  it('un document emès no es pot modificar ni esborrar', async () => {
    const issued = await repo.issueDocument((await draftInvoice()).id);
    await expect(repo.saveDraft({ ...issued, description: 'canvi' })).rejects.toThrow(/no es pot modificar/);
    await expect(repo.deleteDraft(issued.id)).rejects.toThrow(/no es pot esborrar/);
  });

  it('anul·lar afegeix un registre d\'anul·lació i conserva la factura', async () => {
    const issued = await repo.issueDocument((await draftInvoice()).id);
    const cancelled = await repo.cancelDocument(issued.id);
    expect(cancelled.status).toBe('cancelled');
    const recs = (await repo.listRecords()).filter((r) => r.documentId === issued.id);
    expect(recs.map((r) => r.recordType).sort()).toEqual(['alta', 'anulacion']);
  });

  it('la rectificativa copia les línies en negatiu i usa la sèrie R', async () => {
    const issued = await repo.issueDocument((await draftInvoice()).id);
    const rect = await repo.createRectifyingDraft(issued.id);
    expect(rect).toMatchObject({ kind: 'rectifying', rectifiedDocumentId: issued.id, grandTotal: -121 });
  });

  it('els cobraments actualitzen l\'estat', async () => {
    const issued = await repo.issueDocument((await draftInvoice()).id);
    await repo.addPayment({ documentId: issued.id, amount: 21, paidOn: '2026-01-01', method: 'cash' });
    expect((await repo.getDocument(issued.id))!.paymentStatus).toBe('partial');
    await repo.addPayment({ documentId: issued.id, amount: 100, paidOn: '2026-01-02', method: 'cash' });
    expect((await repo.getDocument(issued.id))!.paymentStatus).toBe('paid');
  });
});
