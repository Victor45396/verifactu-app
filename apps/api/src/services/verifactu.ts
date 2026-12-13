/**
 * Operacions VERI*FACTU de la fase 7: certificat electrònic de l'empresa i esmena de registres
 * segons la resposta de l'AEAT (Veri-Factu_Descripcion_SWeb, apartats 9.1 i 9.2):
 *  - Alta rebutjada (Incorrecto): nova alta amb Subsanacion=S i RechazoPrevio=X.
 *  - Alta acceptada amb errors: nova alta amb Subsanacion=S.
 *  - Anul·lació rebutjada: nova anul·lació; amb SinRegistroPrevio=S si l'alta no consta a l'AEAT.
 */
import { computeTotals, type InvoiceType } from '@verifactu/billing';
import { masterKeyId, readPkcs12, seal } from '@verifactu/aeat-client';
import { audit, type AuditContext } from '../audit.js';
import type { Db, Tx } from '../db.js';
import { conflict, HttpError, notFound } from '../errors.js';
import type { AltaContext, RecordGenerator } from '../ports/record-generator.js';
import { lineToInput, loadCompany, loadDocument, loadLines } from './documents.js';
import { requireRole } from './membership.js';

type State = 'Correcto' | 'AceptadoConErrores' | 'Incorrecto' | null;

async function lastState(tx: Tx, recordId: string): Promise<State> {
  return ((await tx.query<{ state: State }>('select state from public.verifactu_record_status where record_id = $1', [recordId])).rows[0]?.state) ?? null;
}

/** Estat a l'AEAT de l'últim registre d'alta d'un document. */
export async function altaStateOf(tx: Tx, documentId: string): Promise<State> {
  const r = (await tx.query<{ id: string }>(
    `select id from public.verifactu_records where document_id = $1 and record_type = 'alta' order by chain_seq desc limit 1`, [documentId])).rows[0];
  return r ? lastState(tx, r.id) : null;
}

export class VerifactuService {
  constructor(private deps: { db: Db; records: RecordGenerator; masterKey?: string | undefined }) {}

  async uploadCertificate(ctx: AuditContext, companyId: string, input: { pfxBase64: string; password: string; isSeal: boolean; label?: string | undefined }) {
    await requireRole(this.deps.db, ctx.userId, companyId, ['admin']);
    if (!this.deps.masterKey) throw new HttpError(503, 'certificates_unavailable', 'El servidor no té configurada la clau de xifratge de certificats');
    const pfx = Buffer.from(input.pfxBase64, 'base64');
    if (pfx.length < 100 || pfx.length > 50_000) throw new HttpError(400, 'bad_request', 'El fitxer de certificat no és vàlid');
    let info;
    try { info = readPkcs12(pfx, input.password); } catch (e) { throw new HttpError(422, 'invalid_certificate', (e as Error).message); }
    if (info.validTo.getTime() < Date.now()) throw new HttpError(422, 'invalid_certificate', 'El certificat ha caducat');
    const sealedPfx = seal(pfx, this.deps.masterKey);
    const sealedPass = seal(Buffer.from(input.password, 'utf8'), this.deps.masterKey);
    return this.deps.db.asService(async (tx) => {
      const company = await loadCompany(tx, companyId);
      await tx.query('update public.company_certificates set revoked_at = now() where company_id = $1 and revoked_at is null', [companyId]);
      const { rows } = await tx.query<{ id: string }>(
        `insert into public.company_certificates (company_id, label, subject_cn, holder_nif, serial_number, valid_from, valid_to,
           pkcs12_ciphertext, password_ciphertext, key_id, created_by, is_seal)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
        [companyId, input.label ?? info.subjectCn ?? 'Certificat', info.subjectCn, info.holderNif, info.serialNumber, info.validFrom, info.validTo,
         sealedPfx.ciphertext, sealedPass.ciphertext, masterKeyId(this.deps.masterKey!), ctx.userId, input.isSeal]);
      await audit(tx, ctx, { companyId, action: 'certificate.upload', entity: 'company_certificates', entityId: rows[0]!.id, details: { serial: info.serialNumber, holderNif: info.holderNif } });
      const warnings: string[] = [];
      if (info.holderNif && info.holderNif !== company.nif) {
        warnings.push(`El titular del certificat (${info.holderNif}) no és l'empresa (${company.nif}): cal que hi estigui apoderat a l'AEAT.`);
      }
      return { id: rows[0]!.id, subjectCn: info.subjectCn, holderNif: info.holderNif, validTo: info.validTo, warnings };
    });
  }

  async revokeCertificate(ctx: AuditContext, companyId: string): Promise<void> {
    await requireRole(this.deps.db, ctx.userId, companyId, ['admin']);
    await this.deps.db.asService(async (tx) => {
      const r = await tx.query('update public.company_certificates set revoked_at = now() where company_id = $1 and revoked_at is null returning id', [companyId]);
      if (!r.rowCount) throw notFound('Certificat');
      await audit(tx, ctx, { companyId, action: 'certificate.revoke', entity: 'company_certificates', entityId: r.rows[0].id });
    });
  }

  /** Genera el registre d'esmena adequat per a un registre rebutjat o acceptat amb errors. */
  async correct(ctx: AuditContext, companyId: string, recordId: string): Promise<{ recordId: string }> {
    await requireRole(this.deps.db, ctx.userId, companyId, ['admin']);
    return this.deps.db.asService(async (tx) => {
      const rec = (await tx.query<{ id: string; record_type: 'alta' | 'anulacion'; document_id: string; chain_seq: string }>(
        'select id, record_type, document_id, chain_seq from public.verifactu_records where id = $1 and company_id = $2', [recordId, companyId])).rows[0];
      if (!rec) throw notFound('Registre');
      const state = await lastState(tx, rec.id);
      const newer = (await tx.query(
        'select 1 from public.verifactu_records where document_id = $1 and record_type = $2 and chain_seq > $3', [rec.document_id, rec.record_type, rec.chain_seq])).rowCount;
      if (newer) throw conflict('Ja hi ha un registre posterior per a aquest document');
      const company = await loadCompany(tx, companyId);
      const rc = { id: company.id, nif: company.nif, legalName: company.legal_name, aeatEnv: company.aeat_env };
      const doc = await loadDocument(tx, companyId, rec.document_id, true);
      let out;
      if (rec.record_type === 'alta') {
        if (state !== 'Incorrecto' && state !== 'AceptadoConErrores') throw conflict('Només es pot esmenar una alta rebutjada o acceptada amb errors');
        if (doc.status !== 'issued') throw conflict('El document no està emès');
        const altaCtx = await altaContextFromIssued(tx, companyId, doc.id, rc);
        altaCtx.correction = { rechazoPrevio: state === 'Incorrecto' ? 'X' : null };
        out = await this.deps.records.alta(tx, altaCtx);
      } else {
        if (state !== 'Incorrecto') throw conflict('Només es pot reenviar una anul·lació rebutjada');
        const altaState = await altaStateOf(tx, doc.id);
        out = await this.deps.records.anulacion(tx, {
          company: rc, document: { id: doc.id, number: doc.number!, issueDate: doc.issue_date! },
          sinRegistroPrevio: altaState === 'Incorrecto',
        });
      }
      await audit(tx, ctx, { companyId, action: 'verifactu.correct', entity: 'verifactu_records', entityId: out.recordId, details: { corrects: rec.id, previousState: state } });
      return { recordId: out.recordId };
    });
  }
}

/** Reconstrueix el context d'alta a partir de les dades fixades en expedir (instantànies i línies). */
export async function altaContextFromIssued(tx: Tx, companyId: string, documentId: string, company: AltaContext['company']): Promise<AltaContext> {
  const doc = await loadDocument(tx, companyId, documentId);
  const lines = await loadLines(tx, documentId);
  const cs = doc.customer_snapshot;
  let rectification: AltaContext['rectification'] = null;
  if (doc.kind === 'rectifying' && doc.rectified_document_id && doc.rectification_type) {
    const r = await loadDocument(tx, companyId, doc.rectified_document_id);
    rectification = {
      type: doc.rectification_type,
      rectified: [{ number: r.number!, issueDate: r.issue_date! }],
      rectifiedAmounts: doc.rectification_type === 'S' ? { base: r.base_total, tax: r.tax_total, surcharge: r.surcharge_total } : null,
    };
  }
  return {
    company,
    document: {
      id: doc.id, kind: doc.kind as AltaContext['document']['kind'], number: doc.number!, issueDate: doc.issue_date!,
      operationDate: doc.operation_date, invoiceType: doc.invoice_type as InvoiceType, description: doc.description || lines[0]?.description || '',
    },
    customer: cs ? { nif: cs.nif ?? null, idCountry: cs.id_country ?? null, idType: cs.id_type ?? null, idNumber: cs.id_number ?? null, legalName: cs.legal_name ?? '' } : null,
    totals: computeTotals(lines.map(lineToInput), doc.withholding_pct),
    rectification,
  };
}
