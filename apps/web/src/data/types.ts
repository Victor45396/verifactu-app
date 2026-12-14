/** Tipus de domini. Reflecteixen l'esquema de supabase/migrations. */
export type MemberRole = 'admin' | 'billing' | 'viewer';
export type DocumentKind = 'invoice' | 'simplified' | 'rectifying' | 'quote' | 'delivery_note';
export type DocumentStatus = 'draft' | 'issued' | 'cancelled' | 'converted';
export type PaymentStatus = 'pending' | 'partial' | 'paid';
export type InvoiceType = 'F1' | 'F2' | 'F3' | 'R1' | 'R2' | 'R3' | 'R4' | 'R5';
export type RecordState = 'pending' | 'Correcto' | 'AceptadoConErrores' | 'Incorrecto';

export interface Company {
  id: string;
  nif: string;
  legalName: string;
  tradeName: string;
  addressLine: string;
  postalCode: string;
  city: string;
  province: string;
  countryCode: string;
  email: string;
  phone: string;
  website: string;
  logoDataUrl: string | null;
  vatRegimeKey: string;
  isSii: boolean;
  isForal: boolean;
  aeatEnv: 'test' | 'prod';
}

export interface Member {
  userId: string;
  email: string;
  name: string;
  role: MemberRole;
}

export interface TaxRate {
  id: string;
  name: string;
  rate: number;
  surchargeRate: number;
  exemptionCause: string | null;
  isDefault: boolean;
  active: boolean;
}

export interface Series {
  id: string;
  code: string;
  kind: DocumentKind;
  description: string;
  nextNumber: number;
  resetYearly: boolean;
  isDefault: boolean;
  active: boolean;
}

export interface BankAccount {
  id: string;
  label: string;
  iban: string;
  bic: string;
  isDefault: boolean;
}

export interface Customer {
  id: string;
  nif: string | null;
  idCountry: string | null;
  idType: string | null;
  idNumber: string | null;
  legalName: string;
  tradeName: string;
  addressLine: string;
  postalCode: string;
  city: string;
  province: string;
  countryCode: string;
  email: string;
  phone: string;
  notes: string;
  archived: boolean;
  createdAt: string;
}

export interface Product {
  id: string;
  reference: string;
  name: string;
  description: string;
  unitPrice: number;
  taxRateId: string;
  discountPct: number;
  isService: boolean;
  active: boolean;
}

export interface DocumentLine {
  id: string;
  productId: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  discountPct: number;
  taxRate: number;
  surchargeRate: number;
}

export interface CustomerSnapshot {
  nif: string | null;
  legalName: string;
  addressLine: string;
  postalCode: string;
  city: string;
}

export interface Document {
  id: string;
  kind: DocumentKind;
  status: DocumentStatus;
  seriesId: string;
  number: string | null;
  issueDate: string | null;
  operationDate: string | null;
  dueDate: string | null;
  customerId: string | null;
  customerSnapshot: CustomerSnapshot | null;
  invoiceType: InvoiceType | null;
  rectificationType: 'S' | 'I' | null;
  rectifiedDocumentId: string | null;
  rectificationReason: string;
  description: string;
  notes: string;
  lines: DocumentLine[];
  withholdingPct: number;
  baseTotal: number;
  taxTotal: number;
  surchargeTotal: number;
  withholdingTotal: number;
  grandTotal: number;
  paymentStatus: PaymentStatus;
  paidAmount: number;
  sourceDocumentId: string | null;
  createdAt: string;
  issuedAt: string | null;
}

export interface Payment {
  id: string;
  documentId: string;
  paidOn: string;
  amount: number;
  method: 'transfer' | 'card' | 'cash' | 'direct_debit' | 'other';
}

export interface Expense {
  id: string;
  supplierName: string;
  supplierNif: string;
  invoiceNumber: string;
  issueDate: string;
  category: string;
  baseTotal: number;
  taxTotal: number;
  grandTotal: number;
  deductible: boolean;
}

export interface VerifactuRecord {
  id: string;
  chainSeq: number;
  recordType: 'alta' | 'anulacion';
  documentId: string;
  invoiceNumber: string;
  invoiceDate: string;
  invoiceType: InvoiceType | null;
  grandTotal: number | null;
  previousHash: string | null;
  hash: string;
  generatedAt: string;
  state: RecordState;
  errorDescription: string | null;
  simulated: boolean;
}

export interface Session {
  userId: string;
  email: string;
  name: string;
  role: MemberRole;
  demo: boolean;
}

export const KIND_LABELS: Record<DocumentKind, { singular: string; plural: string }> = {
  invoice: { singular: 'Factura', plural: 'Factures' },
  simplified: { singular: 'Factura simplificada', plural: 'Factures simplificades' },
  rectifying: { singular: 'Factura rectificativa', plural: 'Factures rectificatives' },
  quote: { singular: 'Pressupost', plural: 'Pressupostos' },
  delivery_note: { singular: 'Albarà', plural: 'Albarans' },
};

export const isFiscalKind = (k: DocumentKind) => k === 'invoice' || k === 'simplified' || k === 'rectifying';
