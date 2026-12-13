/**
 * Dades d'entrada del motor VERI*FACTU. Els noms segueixen l'esquema SuministroInformacion.xsd
 * (RegistroFacturacionAltaType i RegistroFacturacionAnulacionType, versió 1.0).
 */
import type { DocumentTotals, InvoiceType, RectificationType } from '@verifactu/billing';

export type AeatEnv = 'test' | 'prod';

/** SistemaInformaticoType: identifica el productor i el programari (OM HAC/1177/2024). */
export interface SystemInfo {
  /** Productor del sistema informàtic (qui signa la declaració responsable). */
  producerName: string;
  producerNif: string;
  /** NombreSistemaInformatico (màx. 30). */
  name: string;
  /** IdSistemaInformatico: codi de 2 posicions assignat pel productor. */
  id: string;
  /** Version (màx. 50). */
  version: string;
  /** NumeroInstalacion (màx. 100): no es pot repetir mai. */
  installationNumber: string;
  /** TipoUsoPosibleSoloVerifactu. Aquest sistema només funciona en mode VERI*FACTU. */
  onlyVerifactu: boolean;
  /** TipoUsoPosibleMultiOT: el sistema admet diversos obligats tributaris. */
  multiOt: boolean;
  /** IndicadorMultiplesOT: la instal·lació s'usa per a més d'un obligat. */
  multipleOt: boolean;
}

export interface RecordCompany {
  id: string;
  nif: string;
  legalName: string;
  aeatEnv: AeatEnv;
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
  /** Esmena d'un registre ja generat (Subsanacion=S) i, si l'alta anterior va ser rebutjada, RechazoPrevio. */
  correction?: { rechazoPrevio: 'N' | 'S' | 'X' | null } | null;
}

export interface AnulacionContext {
  company: RecordCompany;
  document: { id: string; number: string; issueDate: string };
  /** La factura no consta a l'AEAT (SinRegistroPrevio=S). */
  sinRegistroPrevio?: boolean;
  /** L'anul·lació anterior va ser rebutjada (RechazoPrevio=S). */
  rechazoPrevio?: boolean;
}

export interface GeneratedRecord {
  recordId: string;
  hash: string;
  qrUrl: string | null;
}

export interface PreviousRecord {
  id: string;
  seq: number;
  hash: string;
  invoiceNumber: string;
  invoiceDate: string;
}
