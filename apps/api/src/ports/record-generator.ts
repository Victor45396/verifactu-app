/**
 * Port del motor VERI*FACTU. L'emissió i l'anul·lació d'una factura han de generar, en la
 * mateixa transacció, el registre de facturació encadenat (RD 1007/2023, art. 8 a 10).
 * La implementació és PgRecordGenerator de @verifactu/verifactu.
 */
import type { AltaContext, AnulacionContext, GeneratedRecord } from '@verifactu/verifactu';
import type { Tx } from '../db.js';
import { HttpError } from '../errors.js';

export type { AltaContext, AnulacionContext, GeneratedRecord, RecordCompany } from '@verifactu/verifactu';

export interface RecordGenerator {
  alta(tx: Tx, ctx: AltaContext): Promise<GeneratedRecord>;
  anulacion(tx: Tx, ctx: AnulacionContext): Promise<GeneratedRecord>;
}

/** Generador per defecte si no hi ha dades del sistema informàtic configurades: impedeix expedir factures. */
export class UnavailableRecordGenerator implements RecordGenerator {
  private fail(): never {
    throw new HttpError(503, 'verifactu_unavailable', 'El motor VERI*FACTU no està configurat: no es poden expedir ni anul·lar factures');
  }
  alta(): Promise<GeneratedRecord> { this.fail(); }
  anulacion(): Promise<GeneratedRecord> { this.fail(); }
}
