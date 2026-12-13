/**
 * Port del motor VERI*FACTU. L'emissió i l'anul·lació d'una factura han de generar, en la
 * mateixa transacció, el registre de facturació encadenat (RD 1007/2023, art. 8 a 10).
 * La implementació real (XML, empremta, QR) és el paquet @verifactu/verifactu (fase 6).
 */
import type { DocumentTotals, InvoiceType, RectificationType } from '@verifactu/billing';
import type { Tx } from '../db.js';
import { HttpError } from '../errors.js';

export interface RecordCompany {
  id: string;
  nif: string;
  legalName: string;
  aeatEnv: 'test' | 'prod';
}

export interface AltaContext {
  company: RecordCompany;
  document: {
    id: string;
    kind: 'invoice' | 'simplified' | 'rectifying';
    number: string;
    issueDate: string;
    operationDate: string | null;
    invoiceType: InvoiceType;
    description: string;
  };
  customer: { nif: string | null; idCountry: string | null; idType: string | null; idNumber: string | null; legalName: string } | null;
  totals: DocumentTotals;
  rectification: {
    type: RectificationType;
    rectified: { number: string; issueDate: string }[];
    rectifiedAmounts: { base: string; tax: string; surcharge: string } | null;
  } | null;
}

export interface AnulacionContext {
  company: RecordCompany;
  document: { id: string; number: string; issueDate: string };
}

export interface GeneratedRecord {
  recordId: string;
  hash: string;
  qrUrl: string | null;
}

export interface RecordGenerator {
  alta(tx: Tx, ctx: AltaContext): Promise<GeneratedRecord>;
  anulacion(tx: Tx, ctx: AnulacionContext): Promise<GeneratedRecord>;
}

/** Generador per defecte mentre no hi ha motor VERI*FACTU configurat: impedeix expedir factures. */
export class UnavailableRecordGenerator implements RecordGenerator {
  private fail(): never {
    throw new HttpError(503, 'verifactu_unavailable', 'El motor VERI*FACTU no està configurat: no es poden expedir ni anul·lar factures');
  }
  alta(): Promise<GeneratedRecord> { this.fail(); }
  anulacion(): Promise<GeneratedRecord> { this.fail(); }
}
