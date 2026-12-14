/**
 * Repositori real: totes les dades passen per l'API (que aplica permisos, RLS i les regles legals).
 * El navegador només fa servir Supabase per a l'autenticació (token JWT).
 * Vegeu docs/adr/0004-dades-del-navegador-per-l-api.md.
 */
import type { Repository } from './repository';
import type {
  BankAccount, Company, Customer, CustomerSnapshot, Document, DocumentKind, DocumentLine, Expense, Member, Payment, Product,
  RecordState, Series, TaxRate, VerifactuRecord,
} from './types';

type Row = Record<string, unknown>;
const n = (v: unknown) => (v === null || v === undefined || v === '' ? 0 : Number(v));
const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const sOrNull = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v));

export interface CertificateInfo { subject: string; holderNif: string; validTo: string; createdAt: string }

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}

export interface LiveOptions {
  apiUrl: string;
  /** Retorna el token d'accés vigent de Supabase Auth. */
  getToken: () => Promise<string | null>;
  fetch?: typeof fetch;
}

export class LiveRepository implements Repository {
  companyId: string | null = null;
  constructor(private readonly opts: LiveOptions) {}

  async request<T = Row>(method: string, path: string, body?: unknown): Promise<T> {
    const token = await this.opts.getToken();
    if (!token) throw new ApiError(401, 'unauthorized', 'Cal iniciar sessió');
    const res = await (this.opts.fetch ?? fetch)(`${this.opts.apiUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (res.status === 204) return undefined as T;
    const data = (await res.json().catch(() => ({}))) as Row;
    if (!res.ok) {
      const details = data.details as { message?: string }[] | undefined;
      const extra = Array.isArray(details) && details[0]?.message ? `: ${details.map((d) => d.message).join('; ')}` : '';
      throw new ApiError(res.status, s(data.error), `${s(data.message) || `Error ${res.status}`}${extra}`, data.details);
    }
    return data as T;
  }

  private get base(): string {
    if (!this.companyId) throw new ApiError(400, 'no_company', 'Cap empresa seleccionada');
    return `/v1/companies/${this.companyId}`;
  }
  private async items<T>(path: string, map: (r: Row) => T): Promise<T[]> {
    return (await this.request<{ items: Row[] }>('GET', `${this.base}${path}`)).items.map(map);
  }
  private save<T extends { id: string }>(path: string, item: T, body: Row, map: (r: Row) => T, exists: boolean): Promise<T> {
    return (exists ? this.request('PUT', `${this.base}/${path}/${item.id}`, body) : this.request('POST', `${this.base}/${path}`, body))
      .then(map).then((saved) => { this.known.add(saved.id); return saved; });
  }

  // --- Empresa ----------------------------------------------------------------------
  async getCompany(): Promise<Company> { return mapCompany(await this.request('GET', this.base)); }
  async saveCompany(c: Company): Promise<Company> {
    return mapCompany(await this.request('PUT', this.base, {
      legalName: c.legalName, tradeName: c.tradeName, addressLine: c.addressLine, postalCode: c.postalCode, city: c.city,
      province: c.province, countryCode: c.countryCode, email: c.email, phone: c.phone, website: c.website,
      vatRegimeKey: c.vatRegimeKey, isSii: c.isSii, isForal: c.isForal,
    }));
  }

  async listMembers(): Promise<Member[]> {
    try {
      const r = await this.request<{ members: Row[] }>('GET', `${this.base}/members`);
      return r.members.map((m) => ({ userId: s(m.user_id), email: s(m.email), name: s(m.email), role: m.role as Member['role'] }));
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) return []; // només els administradors veuen els membres
      throw e;
    }
  }

  // --- Configuració -------------------------------------------------------------------
  private known = new Set<string>();
  private remember<T extends { id: string }>(xs: T[]): T[] { xs.forEach((x) => this.known.add(x.id)); return xs; }

  async listTaxRates() { return this.remember(await this.items('/tax-rates', mapTaxRate)); }
  saveTaxRate(t: TaxRate) {
    return this.save('tax-rates', t, { name: t.name, rate: t.rate, surchargeRate: t.surchargeRate, exemptionCause: t.exemptionCause, isDefault: t.isDefault, active: t.active }, mapTaxRate, this.known.has(t.id));
  }
  async listSeries() { return this.remember(await this.items('/series', mapSeries)); }
  saveSeries(x: Series) {
    const exists = this.known.has(x.id);
    const body: Row = exists
      ? { description: x.description, resetYearly: x.resetYearly, isDefault: x.isDefault, active: x.active }
      : { code: x.code, kind: x.kind, description: x.description, nextNumber: x.nextNumber, resetYearly: x.resetYearly, isDefault: x.isDefault, active: x.active };
    return this.save('series', x, body, mapSeries, exists);
  }
  async listBankAccounts() { return this.remember(await this.items('/bank-accounts', mapBank)); }
  saveBankAccount(b: BankAccount) {
    return this.save('bank-accounts', b, { label: b.label, iban: b.iban, bic: b.bic, isDefault: b.isDefault }, mapBank, this.known.has(b.id));
  }

  // --- Clients i productes --------------------------------------------------------------
  async listCustomers() { return this.remember(await this.items('/customers', mapCustomer)); }
  async getCustomer(id: string) { return (await this.listCustomers()).find((c) => c.id === id) ?? null; }
  saveCustomer(c: Customer) {
    return this.save('customers', c, {
      nif: c.nif, idCountry: c.idCountry, idType: c.idType, idNumber: c.idNumber, legalName: c.legalName, tradeName: c.tradeName,
      addressLine: c.addressLine, postalCode: c.postalCode, city: c.city, province: c.province, countryCode: c.countryCode,
      email: c.email, phone: c.phone, notes: c.notes, archived: c.archived,
    }, mapCustomer, this.known.has(c.id));
  }
  async listProducts() { return this.remember(await this.items('/products', mapProduct)); }
  saveProduct(p: Product) {
    return this.save('products', p, {
      reference: p.reference, name: p.name, description: p.description, unitPrice: p.unitPrice, taxRateId: p.taxRateId || null,
      discountPct: p.discountPct, isService: p.isService, active: p.active,
    }, mapProduct, this.known.has(p.id));
  }

  // --- Documents ----------------------------------------------------------------------
  async listDocuments(kinds?: DocumentKind[]) {
    return this.items(`/documents${kinds?.length ? `?kinds=${kinds.join(',')}` : ''}`, mapDocument);
  }
  async getDocument(id: string) {
    try {
      const r = await this.request<{ document: Row; lines: Row[] }>('GET', `${this.base}/documents/${id}`);
      return mapDocument({ ...r.document, lines: r.lines });
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  }
  async saveDraft(d: Document) {
    const body = {
      kind: d.kind, seriesId: d.seriesId, customerId: d.customerId, issueDate: d.issueDate, operationDate: d.operationDate, dueDate: d.dueDate,
      description: d.description, notes: d.notes, withholdingPct: d.withholdingPct, replacesSimplified: d.invoiceType === 'F3',
      lines: d.lines.map((l) => ({
        productId: l.productId, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice,
        discountPct: l.discountPct, taxRate: l.taxRate, surchargeRate: l.surchargeRate,
      })),
    };
    const exists = (await this.getDocument(d.id)) !== null;
    let id = d.id;
    if (exists) {
      const { kind: _k, ...update } = body;
      await this.request('PUT', `${this.base}/documents/${d.id}`, update);
    } else {
      id = (await this.request<{ id: string }>('POST', `${this.base}/documents`, body)).id;
    }
    return (await this.getDocument(id))!;
  }
  async deleteDraft(id: string) { await this.request('DELETE', `${this.base}/documents/${id}`); }
  async issueDocument(id: string) {
    await this.request('POST', `${this.base}/documents/${id}/issue`, {});
    return (await this.getDocument(id))!;
  }
  async cancelDocument(id: string, reason = 'Anul·lada per l’emissor') {
    await this.request('POST', `${this.base}/documents/${id}/cancel`, { reason });
    return (await this.getDocument(id))!;
  }
  async createRectifyingDraft(id: string) {
    const src = await this.getDocument(id);
    const r = await this.request<{ id: string }>('POST', `${this.base}/documents/${id}/rectify`, { type: 'I', reason: `Rectificació de la factura ${src?.number ?? ''}`.trim() });
    return (await this.getDocument(r.id))!;
  }
  async convertToInvoiceDraft(id: string) {
    const r = await this.request<{ id: string }>('POST', `${this.base}/documents/${id}/convert`, { target: 'invoice' });
    return (await this.getDocument(r.id))!;
  }

  // --- Cobraments, despeses i registres -------------------------------------------------
  listPayments(documentId?: string) { return this.items(`/payments${documentId ? `?documentId=${documentId}` : ''}`, mapPayment); }
  async addPayment(p: Omit<Payment, 'id'>) {
    const r = await this.request<{ id: string }>('POST', `${this.base}/documents/${p.documentId}/payments`, { paidOn: p.paidOn, amount: p.amount, method: p.method });
    return { ...p, id: r.id };
  }
  async listExpenses() { return this.remember(await this.items('/expenses', mapExpense)); }
  saveExpense(e: Expense) {
    return this.save('expenses', e, {
      supplierName: e.supplierName, supplierNif: e.supplierNif, invoiceNumber: e.invoiceNumber, issueDate: e.issueDate, category: e.category,
      baseTotal: e.baseTotal, taxTotal: e.taxTotal, grandTotal: e.grandTotal, deductible: e.deductible,
    }, mapExpense, this.known.has(e.id));
  }
  // --- Només en mode real: certificat, membres i esmenes -------------------------------
  async getCertificate(): Promise<CertificateInfo | null> {
    const c = (await this.request<{ certificate: Row | null }>('GET', `${this.base}/certificate`)).certificate;
    return c ? { subject: s(c.subject_cn), holderNif: s(c.holder_nif), validTo: s(c.valid_to), createdAt: s(c.created_at) } : null;
  }
  async uploadCertificate(file: ArrayBuffer, password: string, isSeal: boolean): Promise<{ warnings: string[] }> {
    let bin = '';
    new Uint8Array(file).forEach((b) => { bin += String.fromCharCode(b); });
    const r = await this.request<{ warnings?: string[] }>('PUT', `${this.base}/certificate`, { pfxBase64: btoa(bin), password, isSeal });
    return { warnings: r.warnings ?? [] };
  }
  async revokeCertificate() { await this.request('DELETE', `${this.base}/certificate`); }
  async addMember(email: string, role: Member['role']) { await this.request('POST', `${this.base}/members`, { email, role }); }
  async setMemberRole(userId: string, role: Member['role']) { await this.request('PUT', `${this.base}/members/${userId}`, { role }); }
  async removeMember(userId: string) { await this.request('DELETE', `${this.base}/members/${userId}`); }
  async correctRecord(recordId: string) { await this.request('POST', `${this.base}/verifactu/records/${recordId}/correct`); }

  async emailDocument(id: string, to: string) { await this.request('POST', `${this.base}/documents/${id}/email`, { to }); }

  /** Descarrega un fitxer de l'API (PDF, Excel) i el desa amb el nom indicat. */
  async download(path: string, filename: string): Promise<void> {
    const token = await this.opts.getToken();
    const res = await (this.opts.fetch ?? fetch)(`${this.opts.apiUrl}${this.base}${path}`, { headers: { authorization: `Bearer ${token ?? ''}` } });
    if (!res.ok) throw new ApiError(res.status, 'download', `No s’ha pogut descarregar (${res.status})`);
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  async listRecords(): Promise<VerifactuRecord[]> {
    const r = await this.request<{ records: Row[] }>('GET', `${this.base}/verifactu/records?limit=500`);
    return r.records.map(mapRecord);
  }
}

// --- Correspondència entre l'API (snake_case / camelCase) i els tipus de la interfície ------
const pick = (r: Row, camel: string) => r[camel] ?? r[camel.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)];

export function mapCompany(r: Row): Company {
  return {
    id: s(r.id), nif: s(r.nif), legalName: s(pick(r, 'legalName')), tradeName: s(pick(r, 'tradeName')), addressLine: s(pick(r, 'addressLine')),
    postalCode: s(pick(r, 'postalCode')), city: s(r.city), province: s(r.province), countryCode: s(pick(r, 'countryCode')) || 'ES',
    email: s(r.email), phone: s(r.phone), website: s(r.website), logoDataUrl: null, vatRegimeKey: s(pick(r, 'vatRegimeKey')) || '01',
    isSii: Boolean(pick(r, 'isSii')), isForal: Boolean(pick(r, 'isForal')), aeatEnv: pick(r, 'aeatEnv') === 'prod' ? 'prod' : 'test',
  };
}
const mapTaxRate = (r: Row): TaxRate => ({
  id: s(r.id), name: s(r.name), rate: n(r.rate), surchargeRate: n(r.surchargeRate), exemptionCause: sOrNull(r.exemptionCause),
  isDefault: Boolean(r.isDefault), active: Boolean(r.active),
});
const mapSeries = (r: Row): Series => ({
  id: s(r.id), code: s(r.code), kind: r.kind as DocumentKind, description: s(r.description), nextNumber: n(r.nextNumber),
  resetYearly: Boolean(r.resetYearly), isDefault: Boolean(r.isDefault), active: Boolean(r.active),
});
const mapBank = (r: Row): BankAccount => ({ id: s(r.id), label: s(r.label), iban: s(r.iban), bic: s(r.bic), isDefault: Boolean(r.isDefault) });
const mapCustomer = (r: Row): Customer => ({
  id: s(r.id), nif: sOrNull(r.nif), idCountry: sOrNull(r.idCountry), idType: sOrNull(r.idType), idNumber: sOrNull(r.idNumber),
  legalName: s(r.legalName), tradeName: s(r.tradeName), addressLine: s(r.addressLine), postalCode: s(r.postalCode), city: s(r.city),
  province: s(r.province), countryCode: s(r.countryCode) || 'ES', email: s(r.email), phone: s(r.phone), notes: s(r.notes),
  archived: Boolean(r.archived), createdAt: s(r.createdAt),
});
const mapProduct = (r: Row): Product => ({
  id: s(r.id), reference: s(r.reference), name: s(r.name), description: s(r.description), unitPrice: n(r.unitPrice),
  taxRateId: s(r.taxRateId), discountPct: n(r.discountPct), isService: Boolean(r.isService), active: Boolean(r.active),
});
const mapLine = (r: Row): DocumentLine => ({
  id: s(r.id), productId: sOrNull(pick(r, 'productId')), description: s(r.description), quantity: n(r.quantity), unitPrice: n(pick(r, 'unitPrice')),
  discountPct: n(pick(r, 'discountPct')), taxRate: n(pick(r, 'taxRate')), surchargeRate: n(pick(r, 'surchargeRate')),
});
const mapSnapshot = (v: unknown): CustomerSnapshot | null => {
  if (!v || typeof v !== 'object') return null;
  const r = v as Row;
  return { nif: sOrNull(r.nif ?? r.id_number), legalName: s(pick(r, 'legalName')), addressLine: s(pick(r, 'addressLine')), postalCode: s(pick(r, 'postalCode')), city: s(r.city) };
};
export function mapDocument(r: Row): Document {
  const date = (k: string) => { const v = sOrNull(pick(r, k)); return v ? v.slice(0, 10) : null; };
  return {
    id: s(r.id), kind: r.kind as DocumentKind, status: r.status as Document['status'], seriesId: s(pick(r, 'seriesId')), number: sOrNull(r.number),
    issueDate: date('issueDate'), operationDate: date('operationDate'), dueDate: date('dueDate'), customerId: sOrNull(pick(r, 'customerId')),
    customerSnapshot: mapSnapshot(pick(r, 'customerSnapshot')), invoiceType: (sOrNull(pick(r, 'invoiceType')) as Document['invoiceType']),
    rectificationType: (sOrNull(pick(r, 'rectificationType')) as Document['rectificationType']), rectifiedDocumentId: sOrNull(pick(r, 'rectifiedDocumentId')),
    rectificationReason: s(pick(r, 'rectificationReason')), description: s(r.description), notes: s(r.notes),
    lines: Array.isArray(r.lines) ? (r.lines as Row[]).map(mapLine) : [],
    withholdingPct: n(pick(r, 'withholdingPct')), baseTotal: n(pick(r, 'baseTotal')), taxTotal: n(pick(r, 'taxTotal')), surchargeTotal: n(pick(r, 'surchargeTotal')),
    withholdingTotal: n(pick(r, 'withholdingTotal')), grandTotal: n(pick(r, 'grandTotal')), paymentStatus: (s(pick(r, 'paymentStatus')) || 'pending') as Document['paymentStatus'],
    paidAmount: n(pick(r, 'paidAmount')), sourceDocumentId: sOrNull(pick(r, 'sourceDocumentId')), createdAt: s(pick(r, 'createdAt')), issuedAt: sOrNull(pick(r, 'issuedAt')),
  };
}
const mapPayment = (r: Row): Payment => ({ id: s(r.id), documentId: s(r.documentId), paidOn: s(r.paidOn), amount: n(r.amount), method: r.method as Payment['method'] });
const mapExpense = (r: Row): Expense => ({
  id: s(r.id), supplierName: s(r.supplierName), supplierNif: s(r.supplierNif), invoiceNumber: s(r.invoiceNumber), issueDate: s(r.issueDate).slice(0, 10),
  category: s(r.category), baseTotal: n(r.baseTotal), taxTotal: n(r.taxTotal), grandTotal: n(r.grandTotal), deductible: Boolean(r.deductible),
});
const mapRecord = (r: Row): VerifactuRecord => ({
  id: s(r.id), chainSeq: n(r.chain_seq), recordType: r.record_type as VerifactuRecord['recordType'], documentId: s(r.document_id),
  invoiceNumber: s(r.invoice_number), invoiceDate: s(r.invoice_date), invoiceType: sOrNull(r.invoice_type) as VerifactuRecord['invoiceType'],
  grandTotal: r.grand_total === null || r.grand_total === undefined ? null : n(r.grand_total), previousHash: sOrNull(r.previous_hash), hash: s(r.hash),
  generatedAt: s(r.generated_at_text), state: ((r.state as RecordState | null) ?? 'pending'), errorDescription: sOrNull(r.error_description), simulated: false,
});
