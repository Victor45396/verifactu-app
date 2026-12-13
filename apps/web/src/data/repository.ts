import type {
  BankAccount, Company, Customer, Document, DocumentKind, Expense, Member, Payment, Product, Series, TaxRate,
  VerifactuRecord,
} from './types';

/**
 * Accés a dades de l'aplicació. Hi ha dues implementacions:
 * - demo: dades locals al navegador (sense Supabase), per provar la interfície;
 * - supabase: lectures amb RLS i escriptures legals a través de l'API (fases 5 a 7).
 */
export interface Repository {
  getCompany(): Promise<Company>;
  saveCompany(c: Company): Promise<Company>;

  listMembers(): Promise<Member[]>;
  listTaxRates(): Promise<TaxRate[]>;
  saveTaxRate(t: TaxRate): Promise<TaxRate>;
  listSeries(): Promise<Series[]>;
  saveSeries(s: Series): Promise<Series>;
  listBankAccounts(): Promise<BankAccount[]>;
  saveBankAccount(b: BankAccount): Promise<BankAccount>;

  listCustomers(): Promise<Customer[]>;
  getCustomer(id: string): Promise<Customer | null>;
  saveCustomer(c: Customer): Promise<Customer>;

  listProducts(): Promise<Product[]>;
  saveProduct(p: Product): Promise<Product>;

  listDocuments(kinds?: DocumentKind[]): Promise<Document[]>;
  getDocument(id: string): Promise<Document | null>;
  saveDraft(d: Document): Promise<Document>;
  deleteDraft(id: string): Promise<void>;
  /** Emet un esborrany: numera, fixa la data i genera el registre de facturació. Irreversible. */
  issueDocument(id: string): Promise<Document>;
  /** Anul·la una factura emesa amb un registre d'anul·lació. Irreversible. */
  cancelDocument(id: string): Promise<Document>;
  /** Crea un esborrany de rectificativa a partir d'una factura emesa. */
  createRectifyingDraft(id: string): Promise<Document>;
  /** Converteix un pressupost o albarà en un esborrany de factura. */
  convertToInvoiceDraft(id: string): Promise<Document>;

  listPayments(documentId?: string): Promise<Payment[]>;
  addPayment(p: Omit<Payment, 'id'>): Promise<Payment>;

  listExpenses(): Promise<Expense[]>;
  saveExpense(e: Expense): Promise<Expense>;

  listRecords(): Promise<VerifactuRecord[]>;
}
