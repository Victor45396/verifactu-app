import { madridTimestamp, sha256Hex } from '../lib/hash';
import { computeTotals, payableOf, round2 } from '../lib/totals';
import type { Repository } from './repository';
import type {
  BankAccount, Company, Customer, Document, DocumentKind, DocumentLine, Expense, InvoiceType, Member, Payment, Product,
  Series, TaxRate, VerifactuRecord,
} from './types';
import { isFiscalKind } from './types';

/**
 * Implementació de demostració: totes les dades viuen al navegador (localStorage).
 * Les dades són fictícies. Els registres VERI*FACTU es calculen amb el format oficial de l'empremta,
 * però no s'envien a l'AEAT: es marquen com a simulats.
 */
const STORAGE_KEY = 'vf-demo-v2';

interface State {
  company: Company;
  members: Member[];
  taxRates: TaxRate[];
  series: Series[];
  bankAccounts: BankAccount[];
  customers: Customer[];
  products: Product[];
  documents: Document[];
  payments: Payment[];
  expenses: Expense[];
  records: VerifactuRecord[];
}

export const uid = () => crypto.randomUUID();

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const isoDaysAgo = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
};

function withTotals(d: Document): Document {
  const t = computeTotals(d.lines, d.withholdingPct);
  return {
    ...d,
    baseTotal: t.base,
    taxTotal: t.tax,
    surchargeTotal: t.surcharge,
    withholdingTotal: t.withholding,
    grandTotal: t.invoiceTotal,
  };
}

export function emptyDocument(kind: DocumentKind, seriesId: string): Document {
  return {
    id: uid(), kind, status: 'draft', seriesId, number: null, issueDate: null, operationDate: null, dueDate: null,
    customerId: null, customerSnapshot: null, invoiceType: null, rectificationType: null, rectifiedDocumentId: null,
    rectificationReason: '', description: '', notes: '', lines: [], withholdingPct: 0, baseTotal: 0, taxTotal: 0,
    surchargeTotal: 0, withholdingTotal: 0, grandTotal: 0, paymentStatus: 'pending', paidAmount: 0,
    sourceDocumentId: null, createdAt: new Date().toISOString(), issuedAt: null,
  };
}

function invoiceTypeFor(d: Document): InvoiceType {
  if (d.kind === 'simplified') return 'F2';
  if (d.kind === 'rectifying') return 'R1';
  return 'F1';
}

const ddmmyyyy = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;

async function buildRecord(state: State, doc: Document, recordType: 'alta' | 'anulacion'): Promise<VerifactuRecord> {
  const prev = state.records.at(-1) ?? null;
  const generatedAt = madridTimestamp();
  const nif = state.company.nif;
  const input = recordType === 'alta'
    ? `IDEmisorFactura=${nif}&NumSerieFactura=${doc.number}&FechaExpedicionFactura=${ddmmyyyy(doc.issueDate!)}` +
      `&TipoFactura=${doc.invoiceType}&CuotaTotal=${(doc.taxTotal + doc.surchargeTotal).toFixed(2)}` +
      `&ImporteTotal=${doc.grandTotal.toFixed(2)}&Huella=${prev?.hash ?? ''}&FechaHoraHusoGenRegistro=${generatedAt}`
    : `IDEmisorFacturaAnulada=${nif}&NumSerieFacturaAnulada=${doc.number}` +
      `&FechaExpedicionFacturaAnulada=${ddmmyyyy(doc.issueDate!)}&Huella=${prev?.hash ?? ''}` +
      `&FechaHoraHusoGenRegistro=${generatedAt}`;
  return {
    id: uid(),
    chainSeq: (prev?.chainSeq ?? 0) + 1,
    recordType,
    documentId: doc.id,
    invoiceNumber: doc.number!,
    invoiceDate: doc.issueDate!,
    invoiceType: recordType === 'alta' ? doc.invoiceType : null,
    grandTotal: recordType === 'alta' ? doc.grandTotal : null,
    previousHash: prev?.hash ?? null,
    hash: await sha256Hex(input),
    generatedAt,
    state: 'pending',
    errorDescription: null,
    simulated: true,
  };
}

function nextNumber(state: State, seriesId: string, issueDate: string): string {
  const s = state.series.find((x) => x.id === seriesId);
  if (!s) throw new Error('Sèrie inexistent');
  const n = s.nextNumber;
  s.nextNumber += 1;
  const y = issueDate.slice(0, 4);
  return s.resetYearly ? `${s.code}-${y}-${String(n).padStart(5, '0')}` : `${s.code}-${String(n).padStart(5, '0')}`;
}

async function seed(): Promise<State> {
  const r = rng(42);
  const iva21: TaxRate = { id: uid(), name: 'IVA general', rate: 21, surchargeRate: 0, exemptionCause: null, isDefault: true, active: true };
  const iva10: TaxRate = { id: uid(), name: 'IVA reduït', rate: 10, surchargeRate: 0, exemptionCause: null, isDefault: false, active: true };
  const iva4: TaxRate = { id: uid(), name: 'IVA superreduït', rate: 4, surchargeRate: 0, exemptionCause: null, isDefault: false, active: true };
  const exempt: TaxRate = { id: uid(), name: 'Exempt (art. 20 LIVA)', rate: 0, surchargeRate: 0, exemptionCause: 'E1', isDefault: false, active: true };
  const series: Series[] = [
    { id: uid(), code: 'F', kind: 'invoice', description: 'Factures', nextNumber: 1, resetYearly: true, isDefault: true, active: true },
    { id: uid(), code: 'T', kind: 'simplified', description: 'Tiquets (simplificades)', nextNumber: 1, resetYearly: true, isDefault: true, active: true },
    { id: uid(), code: 'R', kind: 'rectifying', description: 'Rectificatives', nextNumber: 1, resetYearly: true, isDefault: true, active: true },
    { id: uid(), code: 'P', kind: 'quote', description: 'Pressupostos', nextNumber: 1, resetYearly: true, isDefault: true, active: true },
    { id: uid(), code: 'A', kind: 'delivery_note', description: 'Albarans', nextNumber: 1, resetYearly: true, isDefault: true, active: true },
  ];
  const customers: Customer[] = [
    ['B65432106', 'Construccions Puigdemar SL', 'Carrer de Balmes 120', '08008', 'Barcelona', 'Barcelona'],
    ['A08123457', 'Distribucions Mediterrània SA', 'Avinguda Diagonal 455', '08036', 'Barcelona', 'Barcelona'],
    ['B25874132', 'Celler Vall del Segre SL', 'Carrer Major 14', '25001', 'Lleida', 'Lleida'],
    ['B66112236', 'Estudi Gràfic Llum SL', 'Carrer de Sant Pere 7', '17004', 'Girona', 'Girona'],
    ['47110222N', 'Marta Soler Vidal', 'Plaça de la Vila 3', '43201', 'Reus', 'Tarragona'],
    ['Q0818002H', 'Fundació Cultural Rambla', 'La Rambla 99', '08002', 'Barcelona', 'Barcelona'],
  ].map(([nif, name, addr, cp, city, prov]) => ({
    id: uid(), nif: nif!, idCountry: null, idType: null, idNumber: null, legalName: name!, tradeName: '', addressLine: addr!,
    postalCode: cp!, city: city!, province: prov!, countryCode: 'ES',
    email: `administracio@${name!.toLowerCase().split(' ')[0]!.normalize('NFD').replace(/[^a-z]/g, '')}.exemple`,
    phone: '', notes: '', archived: false, createdAt: new Date().toISOString(),
  }));
  const products: Product[] = [
    ['CONS-H', 'Hora de consultoria', 'Assessorament tècnic per hores', 65, iva21.id, true],
    ['WEB-MANT', 'Manteniment web mensual', 'Actualitzacions, còpies i suport', 90, iva21.id, true],
    ['FORM-J', 'Jornada de formació', 'Formació presencial de 6 hores', 480, exempt.id, true],
    ['LLIB-01', 'Manual de procediments (llibre)', 'Edició impresa', 24, iva4.id, false],
    ['DISS-LOGO', 'Disseny d\'identitat visual', 'Logotip i manual bàsic', 850, iva21.id, true],
    ['CAT-SERV', 'Servei de càtering (per persona)', 'Menú de jornada', 18.5, iva10.id, true],
  ].map(([ref, name, desc, price, tax, svc]) => ({
    id: uid(), reference: ref as string, name: name as string, description: desc as string, unitPrice: price as number,
    taxRateId: tax as string, discountPct: 0, isService: svc as boolean, active: true,
  }));
  const rates = new Map([iva21, iva10, iva4, exempt].map((t) => [t.id, t]));

  const company: Company = {
    id: uid(), nif: 'B12345674', legalName: 'Estudi Demo SL', tradeName: 'Estudi Demo', addressLine: 'Carrer de Pau Claris 162',
    postalCode: '08037', city: 'Barcelona', province: 'Barcelona', countryCode: 'ES', email: 'hola@estudidemo.exemple',
    phone: '930 000 000', website: 'estudidemo.exemple', logoDataUrl: null, vatRegimeKey: '01', isSii: false, isForal: false,
    aeatEnv: 'test',
  };

  const state: State = {
    company,
    members: [
      { userId: 'demo-admin', email: 'admin@estudidemo.exemple', name: 'Usuari de demostració', role: 'admin' },
      { userId: 'demo-billing', email: 'factures@estudidemo.exemple', name: 'Equip de facturació', role: 'billing' },
      { userId: 'demo-viewer', email: 'gestoria@estudidemo.exemple', name: 'Gestoria (consulta)', role: 'viewer' },
    ],
    taxRates: [iva21, iva10, iva4, exempt],
    series,
    bankAccounts: [{ id: uid(), label: 'Compte principal', iban: 'ES9121000418450200051332', bic: 'CAIXESBBXXX', isDefault: true }],
    customers,
    products,
    documents: [],
    payments: [],
    expenses: [],
    records: [],
  };

  // 34 factures repartides en els últims 12 mesos, emeses en ordre cronològic
  const invoiceSeries = series[0]!;
  const dates = Array.from({ length: 34 }, (_, i) => isoDaysAgo(Math.max(1, 355 - i * 10.6 - Math.floor(r() * 5))));
  for (const issueDate of dates) {
    const customer = customers[Math.floor(r() * customers.length)]!;
    const lines: DocumentLine[] = Array.from({ length: 1 + Math.floor(r() * 3) }, () => {
      const p = products[Math.floor(r() * products.length)]!;
      return {
        id: uid(), productId: p.id, description: p.name, quantity: 1 + Math.floor(r() * 8), unitPrice: p.unitPrice,
        discountPct: r() < 0.2 ? 10 : 0, taxRate: rates.get(p.taxRateId)!.rate, surchargeRate: 0,
      };
    });
    const doc = withTotals({
      ...emptyDocument('invoice', invoiceSeries.id),
      customerId: customer.id,
      customerSnapshot: { nif: customer.nif, legalName: customer.legalName, addressLine: customer.addressLine, postalCode: customer.postalCode, city: customer.city },
      description: lines.map((l) => l.description).join(', ').slice(0, 500),
      lines,
      issueDate,
      operationDate: issueDate,
      dueDate: isoDaysAgo(Math.max(0, (Date.now() - Date.parse(issueDate)) / 864e5 - 30)),
    });
    doc.status = 'issued';
    doc.invoiceType = 'F1';
    doc.number = nextNumber(state, invoiceSeries.id, issueDate);
    doc.issuedAt = `${issueDate}T10:00:00Z`;
    const age = (Date.now() - Date.parse(issueDate)) / 864e5;
    if (age > 45 || r() < 0.4) {
      doc.paymentStatus = 'paid';
      doc.paidAmount = payableOf(doc);
      state.payments.push({ id: uid(), documentId: doc.id, paidOn: isoDaysAgo(Math.max(0, age - 20)), amount: payableOf(doc), method: 'transfer' });
    }
    state.documents.push(doc);
    const rec = await buildRecord(state, doc, 'alta');
    rec.state = 'Correcto';
    state.records.push(rec);
  }

  const quote = withTotals({
    ...emptyDocument('quote', series[3]!.id),
    customerId: customers[3]!.id,
    customerSnapshot: { nif: customers[3]!.nif, legalName: customers[3]!.legalName, addressLine: customers[3]!.addressLine, postalCode: customers[3]!.postalCode, city: customers[3]!.city },
    description: 'Projecte d\'identitat visual',
    lines: [{ id: uid(), productId: products[4]!.id, description: products[4]!.name, quantity: 1, unitPrice: 850, discountPct: 0, taxRate: 21, surchargeRate: 0 }],
    issueDate: isoDaysAgo(5),
  });
  quote.status = 'issued';
  quote.number = nextNumber(state, series[3]!.id, quote.issueDate!);
  state.documents.push(quote);

  state.documents.push(withTotals({
    ...emptyDocument('invoice', invoiceSeries.id),
    customerId: customers[0]!.id,
    description: 'Consultoria de desembre',
    lines: [{ id: uid(), productId: products[0]!.id, description: 'Hora de consultoria', quantity: 12, unitPrice: 65, discountPct: 0, taxRate: 21, surchargeRate: 0 }],
  }));

  state.expenses = [
    ['Lloguer oficina', 'B00000000', 'Lloguer', 900, 189],
    ['Subministraments elèctrics', 'A00000000', 'Subministraments', 140, 29.4],
    ['Material d\'oficina', 'B00000001', 'Material', 85, 17.85],
    ['Llicències de programari', 'B00000002', 'Programari', 120, 25.2],
  ].flatMap(([name, nif, cat, base, tax], i) =>
    [0, 1, 2].map((m) => ({
      id: uid(), supplierName: name as string, supplierNif: nif as string, invoiceNumber: `${i + 1}-${m + 1}`,
      issueDate: isoDaysAgo(m * 30 + i * 3 + 2), category: cat as string, baseTotal: base as number, taxTotal: tax as number,
      grandTotal: round2((base as number) + (tax as number)), deductible: true,
    })));
  return state;
}

export class DemoRepository implements Repository {
  private state: State | null = null;
  private loading: Promise<State> | null = null;

  /** Una sola càrrega encara que diverses consultes la demanin alhora (si no, es generarien dues demos diferents). */
  private load(): Promise<State> {
    if (this.state) return Promise.resolve(this.state);
    this.loading ??= (async () => {
      const raw = localStorage.getItem(STORAGE_KEY);
      this.state = raw ? (JSON.parse(raw) as State) : await seed();
      this.persist();
      return this.state;
    })();
    return this.loading;
  }

  private persist() {
    if (this.state) localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
  }

  private upsert<T extends { id: string }>(list: T[], item: T): T {
    const i = list.findIndex((x) => x.id === item.id);
    if (i >= 0) list[i] = item;
    else list.push(item);
    this.persist();
    return item;
  }

  static reset() {
    localStorage.removeItem(STORAGE_KEY);
  }

  async getCompany() { return (await this.load()).company; }
  async saveCompany(c: Company) { const s = await this.load(); s.company = c; this.persist(); return c; }
  async listMembers() { return (await this.load()).members; }
  async listTaxRates() { return (await this.load()).taxRates; }
  async saveTaxRate(t: TaxRate) { return this.upsert((await this.load()).taxRates, t); }
  async listSeries() { return (await this.load()).series; }
  async saveSeries(x: Series) { return this.upsert((await this.load()).series, x); }
  async listBankAccounts() { return (await this.load()).bankAccounts; }
  async saveBankAccount(b: BankAccount) { return this.upsert((await this.load()).bankAccounts, b); }

  async listCustomers() { return [...(await this.load()).customers].sort((a, b) => a.legalName.localeCompare(b.legalName, 'ca')); }
  async getCustomer(id: string) { return (await this.load()).customers.find((c) => c.id === id) ?? null; }
  async saveCustomer(c: Customer) { return this.upsert((await this.load()).customers, c); }

  async listProducts() { return [...(await this.load()).products].sort((a, b) => a.name.localeCompare(b.name, 'ca')); }
  async saveProduct(p: Product) { return this.upsert((await this.load()).products, p); }

  async listDocuments(kinds?: DocumentKind[]) {
    const docs = (await this.load()).documents.filter((d) => !kinds || kinds.includes(d.kind));
    return docs.sort((a, b) => (b.issueDate ?? b.createdAt).localeCompare(a.issueDate ?? a.createdAt));
  }
  async getDocument(id: string) { return (await this.load()).documents.find((d) => d.id === id) ?? null; }

  async saveDraft(d: Document) {
    const s = await this.load();
    const existing = s.documents.find((x) => x.id === d.id);
    if (existing && existing.status !== 'draft') throw new Error('Un document emès no es pot modificar.');
    return this.upsert(s.documents, withTotals({ ...d, status: 'draft' }));
  }

  async deleteDraft(id: string) {
    const s = await this.load();
    const d = s.documents.find((x) => x.id === id);
    if (d && d.status !== 'draft') throw new Error('Un document emès no es pot esborrar.');
    s.documents = s.documents.filter((x) => x.id !== id);
    this.persist();
  }

  async issueDocument(id: string) {
    const s = await this.load();
    const d = s.documents.find((x) => x.id === id);
    if (!d) throw new Error('Document inexistent');
    if (d.status !== 'draft') throw new Error('El document ja està emès.');
    if (d.lines.length === 0) throw new Error('Afegeix almenys una línia.');
    if (d.kind === 'invoice' && !d.customerId) throw new Error('Una factura completa necessita un client.');
    if (isFiscalKind(d.kind) && !d.description.trim()) throw new Error('Cal una descripció de l\'operació.');
    const issued = withTotals(d);
    const issueDate = new Date().toISOString().slice(0, 10);
    const customer = s.customers.find((c) => c.id === d.customerId);
    Object.assign(issued, {
      status: 'issued',
      issueDate,
      operationDate: d.operationDate ?? issueDate,
      number: nextNumber(s, d.seriesId, issueDate),
      invoiceType: isFiscalKind(d.kind) ? invoiceTypeFor(d) : null,
      issuedAt: new Date().toISOString(),
      customerSnapshot: customer
        ? { nif: customer.nif, legalName: customer.legalName, addressLine: customer.addressLine, postalCode: customer.postalCode, city: customer.city }
        : null,
    } satisfies Partial<Document>);
    this.upsert(s.documents, issued);
    if (isFiscalKind(issued.kind)) {
      s.records.push(await buildRecord(s, issued, 'alta'));
      this.persist();
    }
    return issued;
  }

  async cancelDocument(id: string) {
    const s = await this.load();
    const d = s.documents.find((x) => x.id === id);
    if (!d || d.status !== 'issued') throw new Error('Només es poden anul·lar documents emesos.');
    if (isFiscalKind(d.kind)) s.records.push(await buildRecord(s, d, 'anulacion'));
    return this.upsert(s.documents, { ...d, status: 'cancelled' as const });
  }

  async createRectifyingDraft(id: string) {
    const s = await this.load();
    const src = s.documents.find((x) => x.id === id);
    if (!src || src.status !== 'issued' || !isFiscalKind(src.kind)) throw new Error('Només es poden rectificar factures emeses.');
    const series = s.series.find((x) => x.kind === 'rectifying' && x.isDefault) ?? s.series.find((x) => x.kind === 'rectifying');
    if (!series) throw new Error('Crea una sèrie de rectificatives a la configuració.');
    const draft = withTotals({
      ...emptyDocument('rectifying', series.id),
      customerId: src.customerId,
      rectifiedDocumentId: src.id,
      rectificationType: 'I',
      description: `Rectificació de la factura ${src.number}`,
      lines: src.lines.map((l) => ({ ...l, id: uid(), quantity: -l.quantity })),
      withholdingPct: src.withholdingPct,
    });
    return this.upsert(s.documents, draft);
  }

  async convertToInvoiceDraft(id: string) {
    const s = await this.load();
    const src = s.documents.find((x) => x.id === id);
    if (!src || isFiscalKind(src.kind)) throw new Error('Només es poden convertir pressupostos i albarans.');
    const series = s.series.find((x) => x.kind === 'invoice' && x.isDefault)!;
    const draft = withTotals({
      ...emptyDocument('invoice', series.id),
      customerId: src.customerId,
      description: src.description,
      lines: src.lines.map((l) => ({ ...l, id: uid() })),
      sourceDocumentId: src.id,
    });
    this.upsert(s.documents, draft);
    if (src.status === 'issued') this.upsert(s.documents, { ...src, status: 'converted' as const });
    return draft;
  }

  async listPayments(documentId?: string) {
    return (await this.load()).payments.filter((p) => !documentId || p.documentId === documentId);
  }

  async addPayment(p: Omit<Payment, 'id'>) {
    const s = await this.load();
    const payment = { ...p, id: uid() };
    s.payments.push(payment);
    const d = s.documents.find((x) => x.id === p.documentId);
    if (d) {
      const paid = round2(s.payments.filter((x) => x.documentId === d.id).reduce((a, x) => a + x.amount, 0));
      this.upsert(s.documents, { ...d, paidAmount: paid, paymentStatus: paid <= 0 ? 'pending' : paid < payableOf(d) ? 'partial' : 'paid' });
    }
    this.persist();
    return payment;
  }

  async listExpenses() { return [...(await this.load()).expenses].sort((a, b) => b.issueDate.localeCompare(a.issueDate)); }
  async saveExpense(e: Expense) { return this.upsert((await this.load()).expenses, e); }

  async listRecords() { return [...(await this.load()).records].sort((a, b) => b.chainSeq - a.chainSeq); }

  /** Només demo: marca els registres pendents com a acceptats, com si l'AEAT hagués respost. */
  async simulateSubmission() {
    const s = await this.load();
    for (const r of s.records) if (r.state === 'pending') r.state = 'Correcto';
    this.persist();
  }
}
