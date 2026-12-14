/**
 * Tipus del motor de facturació.
 * Els codis (Impuesto, CalificacionOperacion, OperacionExenta, ClaveRegimen, TipoFactura,
 * TipoRectificativa) són els de l'esquema SuministroInformacion.xsd de l'AEAT (llistes L1, L9,
 * L10, L8A, L2, L3) i coincideixen amb les restriccions de supabase/migrations.
 */
import type { Amount } from './money.js';

export type DocumentKind = 'invoice' | 'simplified' | 'rectifying' | 'quote' | 'delivery_note';
/** L1: 01 IVA, 02 IPSI (Ceuta i Melilla), 03 IGIC (Canàries), 05 altres. */
export type TaxType = '01' | '02' | '03' | '05';
/** L9: S1 subjecta no exempta, S2 subjecta no exempta amb inversió del subjecte passiu, N1/N2 no subjecta. */
export type OperationQualification = 'S1' | 'S2' | 'N1' | 'N2';
/** L10: causes d'exempció E1 (art. 20 LIVA) a E6 (altres). */
export type ExemptionCause = 'E1' | 'E2' | 'E3' | 'E4' | 'E5' | 'E6';
export type InvoiceType = 'F1' | 'F2' | 'F3' | 'R1' | 'R2' | 'R3' | 'R4' | 'R5';
export type RectificationType = 'S' | 'I';

export interface LineInput {
  description: string;
  quantity: Amount;
  unitPrice: Amount;
  discountPct?: Amount | undefined;
  taxType?: TaxType | undefined;
  taxRate: Amount;
  surchargeRate?: Amount | undefined;
  operationQualification?: OperationQualification | undefined;
  exemptionCause?: ExemptionCause | null | undefined;
  regimeKey?: string | undefined;
}

export interface ComputedLine {
  description: string;
  quantity: string;
  unitPrice: string;
  discountPct: string;
  taxType: TaxType;
  taxRate: string;
  surchargeRate: string;
  operationQualification: OperationQualification | null;
  exemptionCause: ExemptionCause | null;
  regimeKey: string;
  lineBase: string;
  lineTax: string;
  lineSurcharge: string;
}

/**
 * Una entrada del desglossament (DetalleDesglose de l'XSD): s'agrupa per impost, clau de règim,
 * qualificació o exempció, tipus i recàrrec.
 */
export interface TaxBreakdown {
  taxType: TaxType;
  regimeKey: string;
  operationQualification: OperationQualification | null;
  exemptionCause: ExemptionCause | null;
  taxRate: string;
  surchargeRate: string;
  base: string;
  tax: string;
  surcharge: string;
}

export interface DocumentTotals {
  lines: ComputedLine[];
  breakdown: TaxBreakdown[];
  base: string;
  tax: string;
  surcharge: string;
  withholdingPct: string;
  withholding: string;
  /** Base + quotes d'impost + recàrrec: l'import de la factura, sense descomptar la retenció. */
  invoiceTotal: string;
  /** Import a cobrar: total de la factura menys la retenció d'IRPF. */
  payable: string;
  /** Suma de quotes repercutides i recàrrec (CuotaTotal). */
  taxAndSurcharge: string;
}

export interface Party {
  nif?: string | null;
  /** Identificació estrangera (IDOtro): país ISO 3166-1, tipus L7 i número. */
  idCountry?: string | null;
  idType?: string | null;
  idNumber?: string | null;
  legalName: string;
  addressLine?: string | null;
  postalCode?: string | null;
  city?: string | null;
}

export interface DocumentInput {
  kind: DocumentKind;
  issueDate: string;
  operationDate?: string | null;
  dueDate?: string | null;
  issuer: Party;
  customer?: Party | null;
  lines: LineInput[];
  withholdingPct?: Amount;
  invoiceType?: InvoiceType | null;
  rectification?: {
    type: RectificationType;
    reason: string;
    invoiceType: InvoiceType;
    rectified: { number: string; issueDate: string; kind: DocumentKind };
  } | null;
  /** Sèrie de numeració: tipus de document al qual pertany. */
  seriesKind?: DocumentKind;
  /** Activitats de l'art. 4.1 del RD 1619/2012 (límit de simplificada de 3.000 €). */
  simplifiedRaisedLimit?: boolean;
  /** F3: factura completa en substitució de simplificades. */
  replacesSimplified?: boolean;
}

export type IssueSeverity = 'error' | 'warning';

export interface ValidationIssue {
  code: string;
  severity: IssueSeverity;
  field: string;
  message: string;
  /** Precepte que fonamenta la regla. */
  legalBasis?: string;
}
