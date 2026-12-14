/**
 * Generador de registres de facturació sobre Postgres. S'executa dins de la mateixa transacció
 * que l'emissió o l'anul·lació del document: si falla, no es fa res (RD 1007/2023, art. 8 a 10).
 *
 * Passos: bloqueja la cadena del NIF, llegeix l'últim registre, calcula l'empremta encadenada,
 * construeix l'XML i la URL del QR i insereix el registre. La base de dades torna a validar
 * l'encadenament, l'hora i l'empremta (migració 0003) i impedeix modificar-lo (migració 0004).
 */
import { toAeatDate } from '@verifactu/billing';
import { altaHashInput, anulacionHashInput, sha256Hex } from './hash.js';
import { qrUrl } from './qr.js';
import { madridTimestamp } from './time.js';
import type { AltaContext, AnulacionContext, GeneratedRecord, PreviousRecord, SystemInfo } from './types.js';
import { altaAmounts, registroAltaXml, registroAnulacionXml } from './xml.js';

export interface SqlClient {
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>;
}

export interface GeneratorOptions {
  system: SystemInfo;
  /** Rellotge injectable per a proves. */
  now?: () => Date;
}

export class PgRecordGenerator {
  constructor(private opts: GeneratorOptions) {}

  private async previous(tx: SqlClient, nif: string): Promise<PreviousRecord | null> {
    // Bloqueig per NIF: serialitza també el primer registre de la cadena, quan encara no hi ha capçalera.
    await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`verifactu:${nif}`]);
    const { rows } = await tx.query<{ id: string; seq: string; hash: string; invoice_number: string; invoice_date: string }>(
      `select r.id, r.chain_seq as seq, r.hash, r.invoice_number, r.invoice_date::text as invoice_date
         from public.verifactu_chain_heads h join public.verifactu_records r on r.id = h.last_record_id
        where h.issuer_nif = $1 for update of h`, [nif]);
    const r = rows[0];
    return r ? { id: r.id, seq: Number(r.seq), hash: r.hash, invoiceNumber: r.invoice_number, invoiceDate: r.invoice_date } : null;
  }

  async alta(tx: SqlClient, ctx: AltaContext): Promise<GeneratedRecord> {
    const sys = this.opts.system;
    const prev = await this.previous(tx, ctx.company.nif);
    const generatedAt = madridTimestamp(this.opts.now?.() ?? new Date());
    const amounts = altaAmounts(ctx);
    const input = altaHashInput({
      issuerNif: ctx.company.nif, invoiceNumber: ctx.document.number, invoiceDate: toAeatDate(ctx.document.issueDate),
      invoiceType: ctx.document.invoiceType, cuotaTotal: amounts.cuotaTotal, importeTotal: amounts.importeTotal,
      previousHash: prev?.hash ?? null, generatedAt,
    });
    const hash = sha256Hex(input);
    const xml = registroAltaXml(ctx, sys, prev, generatedAt, hash);
    const url = qrUrl(ctx.company.aeatEnv, { nif: ctx.company.nif, number: ctx.document.number, date: toAeatDate(ctx.document.issueDate), importeTotal: amounts.importeTotal });
    const { rows } = await tx.query<{ id: string }>(
      `insert into public.verifactu_records (company_id, issuer_nif, chain_seq, record_type, document_id, invoice_number, invoice_date,
         invoice_type, tax_total, grand_total, previous_record_id, previous_invoice_number, previous_invoice_date, previous_hash,
         generated_at, generated_at_text, hash_input, hash, subsanacion, rechazo_previo, qr_url, xml, system_info, environment)
       values ($1,$2,$3,'alta',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::timestamptz,$15,$16,$17,$18,$19,$20,$21,$22,$23) returning id`,
      [ctx.company.id, ctx.company.nif, (prev?.seq ?? 0) + 1, ctx.document.id, ctx.document.number, ctx.document.issueDate,
       ctx.document.invoiceType, amounts.cuotaTotal, amounts.importeTotal, prev?.id ?? null, prev?.invoiceNumber ?? null,
       prev?.invoiceDate ?? null, prev?.hash ?? null, generatedAt, generatedAt, input, hash, !!ctx.correction,
       ctx.correction?.rechazoPrevio ?? null, url, xml, JSON.stringify(sys), ctx.company.aeatEnv],
    );
    return { recordId: rows[0]!.id, hash, qrUrl: url };
  }

  async anulacion(tx: SqlClient, ctx: AnulacionContext): Promise<GeneratedRecord> {
    const sys = this.opts.system;
    const prev = await this.previous(tx, ctx.company.nif);
    const generatedAt = madridTimestamp(this.opts.now?.() ?? new Date());
    const input = anulacionHashInput({
      issuerNif: ctx.company.nif, invoiceNumber: ctx.document.number, invoiceDate: toAeatDate(ctx.document.issueDate),
      previousHash: prev?.hash ?? null, generatedAt,
    });
    const hash = sha256Hex(input);
    const xml = registroAnulacionXml(ctx, sys, prev, generatedAt, hash);
    const { rows } = await tx.query<{ id: string }>(
      `insert into public.verifactu_records (company_id, issuer_nif, chain_seq, record_type, document_id, invoice_number, invoice_date,
         previous_record_id, previous_invoice_number, previous_invoice_date, previous_hash, generated_at, generated_at_text,
         hash_input, hash, sin_registro_previo, rechazo_previo, xml, system_info, environment)
       values ($1,$2,$3,'anulacion',$4,$5,$6,$7,$8,$9,$10,$11::timestamptz,$12,$13,$14,$15,$16,$17,$18,$19) returning id`,
      [ctx.company.id, ctx.company.nif, (prev?.seq ?? 0) + 1, ctx.document.id, ctx.document.number, ctx.document.issueDate,
       prev?.id ?? null, prev?.invoiceNumber ?? null, prev?.invoiceDate ?? null, prev?.hash ?? null, generatedAt, generatedAt,
       input, hash, !!ctx.sinRegistroPrevio, ctx.rechazoPrevio ? 'S' : null, xml, JSON.stringify(sys), ctx.company.aeatEnv],
    );
    return { recordId: rows[0]!.id, hash, qrUrl: null };
  }
}
