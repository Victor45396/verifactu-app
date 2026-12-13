/**
 * Operacions sobre documents. Tota la lògica fiscal (càlculs, validacions, tipus de factura)
 * la fa @verifactu/billing; aquí només es llegeix i s'escriu a la base de dades.
 */
import {
  buildRectification, computeLine, computeTotals, deriveInvoiceType, isFiscalKind, todayMadrid, validateDocument,
  type DocumentInput, type DocumentKind, type DocumentTotals, type InvoiceType, type LineInput, type RectificationReason,
} from '@verifactu/billing';
import { audit, type AuditContext } from '../audit.js';
import type { Db, Tx } from '../db.js';
import { conflict, HttpError, invalid, notFound } from '../errors.js';
import type { AltaContext, RecordGenerator } from '../ports/record-generator.js';
import type { DraftInput, DraftUpdate } from '../schemas.js';
import { requireRole } from './membership.js';

export interface DocumentRow {
  id: string; company_id: string; kind: DocumentKind; status: 'draft' | 'issued' | 'cancelled' | 'converted';
  series_id: string | null; number: string | null; issue_date: string | null; operation_date: string | null; due_date: string | null;
  customer_id: string | null; customer_snapshot: Record<string, string | null> | null; issuer_snapshot: Record<string, string | null> | null;
  invoice_type: InvoiceType | null; rectification_type: 'S' | 'I' | null; rectified_document_id: string | null; rectification_reason: string | null;
  description: string | null; notes: string | null; base_total: string; tax_total: string; surcharge_total: string;
  withholding_pct: string; withholding_total: string; grand_total: string; payment_status: string; paid_amount: string;
  source_document_id: string | null; emailed_at: string | null; issued_at: string | null;
}

export interface LineRow {
  id: string; position: number; product_id: string | null; description: string; quantity: string; unit_price: string;
  discount_pct: string; tax_type: '01' | '02' | '03' | '05'; tax_rate: string; surcharge_rate: string;
  operation_qualification: 'S1' | 'S2' | 'N1' | 'N2'; exemption_cause: 'E1' | 'E2' | 'E3' | 'E4' | 'E5' | 'E6' | null;
  regime_key: string; line_base: string; line_tax: string; line_surcharge: string;
}

export interface CompanyRow {
  id: string; nif: string; legal_name: string; trade_name: string | null; address_line: string; postal_code: string;
  city: string; province: string | null; country_code: string; email: string | null; phone: string | null;
  vat_regime_key: string; aeat_env: 'test' | 'prod'; verifactu_enabled: boolean;
}

export const lineToInput = (l: LineRow): LineInput => ({
  description: l.description, quantity: l.quantity, unitPrice: l.unit_price, discountPct: l.discount_pct,
  taxType: l.tax_type, taxRate: l.tax_rate, surchargeRate: l.surcharge_rate,
  operationQualification: l.operation_qualification, exemptionCause: l.exemption_cause, regimeKey: l.regime_key,
});

export async function loadCompany(tx: Tx, companyId: string): Promise<CompanyRow> {
  const { rows } = await tx.query<CompanyRow>('select * from public.companies where id = $1', [companyId]);
  if (!rows[0]) throw notFound('Empresa');
  return rows[0];
}

export async function loadDocument(tx: Tx, companyId: string, id: string, lock = false): Promise<DocumentRow> {
  const { rows } = await tx.query<DocumentRow>(
    `select * from public.documents where id = $1 and company_id = $2${lock ? ' for update' : ''}`, [id, companyId]);
  if (!rows[0]) throw notFound('Document');
  return rows[0];
}

export async function loadLines(tx: Tx, documentId: string): Promise<LineRow[]> {
  const { rows } = await tx.query<LineRow>('select * from public.document_lines where document_id = $1 order by position', [documentId]);
  return rows;
}

async function writeLines(tx: Tx, companyId: string, documentId: string, lines: (LineInput & { productId?: string | null | undefined })[]): Promise<void> {
  await tx.query('delete from public.document_lines where document_id = $1', [documentId]);
  let pos = 0;
  for (const l of lines) {
    pos += 1;
    const c = computeLine(l);
    await tx.query(
      `insert into public.document_lines (document_id, company_id, position, product_id, description, quantity, unit_price, discount_pct,
         tax_type, tax_rate, surcharge_rate, operation_qualification, exemption_cause, regime_key, line_base, line_tax, line_surcharge)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [documentId, companyId, pos, l.productId ?? null, c.description, c.quantity, c.unitPrice, c.discountPct, c.taxType,
       c.taxRate, c.surchargeRate, c.operationQualification ?? 'S1', c.exemptionCause, c.regimeKey, c.lineBase, c.lineTax, c.lineSurcharge],
    );
  }
}

function totalsColumns(t: DocumentTotals) {
  return { base_total: t.base, tax_total: t.tax, surcharge_total: t.surcharge, withholding_pct: t.withholdingPct, withholding_total: t.withholding, grand_total: t.invoiceTotal };
}

async function writeTotals(tx: Tx, id: string, t: DocumentTotals): Promise<void> {
  const c = totalsColumns(t);
  await tx.query(
    `update public.documents set base_total=$2, tax_total=$3, surcharge_total=$4, withholding_pct=$5, withholding_total=$6, grand_total=$7 where id=$1`,
    [id, c.base_total, c.tax_total, c.surcharge_total, c.withholding_pct, c.withholding_total, c.grand_total],
  );
}

export interface ServiceDeps {
  db: Db;
  records: RecordGenerator;
}

export class DocumentService {
  constructor(private deps: ServiceDeps) {}

  /** Crea un esborrany (com l'usuari, amb RLS). */
  async createDraft(ctx: AuditContext, companyId: string, input: DraftInput): Promise<string> {
    await requireRole(this.deps.db, ctx.userId, companyId, ['admin', 'billing']);
    return this.deps.db.asUser(ctx.userId, async (tx) => {
      const t = computeTotals(input.lines, input.withholdingPct);
      const { rows } = await tx.query<{ id: string }>(
        `insert into public.documents (company_id, kind, series_id, customer_id, issue_date, operation_date, due_date, description, notes,
           invoice_type, base_total, tax_total, surcharge_total, withholding_pct, withholding_total, grand_total)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) returning id`,
        [companyId, input.kind, input.seriesId, input.customerId ?? null, input.issueDate ?? null, input.operationDate ?? null,
         input.dueDate ?? null, input.description, input.notes,
         input.kind === 'invoice' && input.replacesSimplified ? 'F3' : null,
         t.base, t.tax, t.surcharge, t.withholdingPct, t.withholding, t.invoiceTotal],
      );
      const id = rows[0]!.id;
      await writeLines(tx, companyId, id, input.lines);
      await audit(tx, ctx, { companyId, action: 'document.create', entity: 'documents', entityId: id, details: { kind: input.kind } });
      return id;
    });
  }

  async updateDraft(ctx: AuditContext, companyId: string, id: string, input: DraftUpdate): Promise<void> {
    await requireRole(this.deps.db, ctx.userId, companyId, ['admin', 'billing']);
    await this.deps.db.asUser(ctx.userId, async (tx) => {
      const doc = await loadDocument(tx, companyId, id, true);
      if (doc.status !== 'draft') throw conflict('Només es poden modificar esborranys');
      const t = computeTotals(input.lines, input.withholdingPct);
      await tx.query(
        `update public.documents set series_id=$3, customer_id=$4, issue_date=$5, operation_date=$6, due_date=$7, description=$8, notes=$9,
           invoice_type = case when kind = 'invoice' then $10 else invoice_type end
         where id=$1 and company_id=$2`,
        [id, companyId, input.seriesId, input.customerId ?? null, input.issueDate ?? null, input.operationDate ?? null,
         input.dueDate ?? null, input.description, input.notes, input.replacesSimplified ? 'F3' : null],
      );
      await writeLines(tx, companyId, id, input.lines);
      await writeTotals(tx, id, t);
      await audit(tx, ctx, { companyId, action: 'document.update', entity: 'documents', entityId: id });
    });
  }

  async deleteDraft(ctx: AuditContext, companyId: string, id: string): Promise<void> {
    await requireRole(this.deps.db, ctx.userId, companyId, ['admin', 'billing']);
    await this.deps.db.asUser(ctx.userId, async (tx) => {
      const doc = await loadDocument(tx, companyId, id, true);
      if (doc.status !== 'draft') throw conflict('Un document emès no es pot esborrar');
      await tx.query('delete from public.documents where id = $1', [id]);
      await audit(tx, ctx, { companyId, action: 'document.delete_draft', entity: 'documents', entityId: id });
    });
  }

  /**
   * Expedeix un esborrany: valida, numera, fixa imports i dades de les parts i, si és una factura,
   * genera el registre de facturació. Tot en una sola transacció: si alguna cosa falla, no queda res.
   */
  async issue(ctx: AuditContext, companyId: string, id: string, opts: { issueDate?: string | undefined } = {}): Promise<{ number: string; recordId: string | null; qrUrl: string | null }> {
    await requireRole(this.deps.db, ctx.userId, companyId, ['admin', 'billing']);
    return this.deps.db.asService(async (tx) => {
      const doc = await loadDocument(tx, companyId, id, true);
      if (doc.status !== 'draft') throw conflict('El document ja està emès');
      if (!doc.series_id) throw new HttpError(422, 'validation_failed', 'Cal indicar la sèrie');
      const company = await loadCompany(tx, companyId);
      const lines = await loadLines(tx, id);
      const series = (await tx.query<{ kind: DocumentKind; code: string; active: boolean }>(
        'select kind, code, active from public.invoice_series where id = $1 and company_id = $2', [doc.series_id, companyId])).rows[0];
      if (!series) throw notFound('Sèrie');
      const customer = doc.customer_id
        ? (await tx.query('select * from public.customers where id = $1 and company_id = $2', [doc.customer_id, companyId])).rows[0] as Record<string, string | null> | undefined
        : undefined;

      const today = todayMadrid();
      const issueDate = opts.issueDate ?? doc.issue_date ?? today;
      const fiscal = isFiscalKind(doc.kind);

      // Correlació de dates: una factura no pot tenir data anterior a l'última expedida de la sèrie.
      const last = (await tx.query<{ d: string | null }>(
        `select max(issue_date)::text as d from public.documents where series_id = $1 and status <> 'draft'`, [doc.series_id])).rows[0]?.d;
      if (fiscal && last && issueDate < last) {
        throw new HttpError(422, 'validation_failed', `La data d'expedició no pot ser anterior a l'última factura de la sèrie (${last})`);
      }

      let rectification: DocumentInput['rectification'] = null;
      let rectified: DocumentRow | null = null;
      if (doc.kind === 'rectifying') {
        if (!doc.rectified_document_id || !doc.rectification_type) throw new HttpError(422, 'validation_failed', 'Falta la factura rectificada');
        rectified = await loadDocument(tx, companyId, doc.rectified_document_id);
        if (rectified.status !== 'issued' || !isFiscalKind(rectified.kind)) throw conflict('Només es poden rectificar factures emeses i no anul·lades');
        const reasonCode = (doc.invoice_type && doc.invoice_type !== 'R5' ? doc.invoice_type : 'R4') as RectificationReason;
        rectification = {
          type: doc.rectification_type,
          reason: doc.rectification_reason ?? '',
          invoiceType: deriveInvoiceType({ kind: 'rectifying', rectificationReason: reasonCode, rectifiedKind: rectified.kind })!,
          rectified: { number: rectified.number!, issueDate: rectified.issue_date!, kind: rectified.kind },
        };
      }

      const input: DocumentInput = {
        kind: doc.kind,
        issueDate,
        operationDate: doc.operation_date,
        dueDate: doc.due_date,
        issuer: { nif: company.nif, legalName: company.legal_name, addressLine: company.address_line, postalCode: company.postal_code, city: company.city },
        customer: customer ? {
          nif: customer.nif ?? null, idCountry: customer.id_country ?? null, idType: customer.id_type ?? null, idNumber: customer.id_number ?? null,
          legalName: customer.legal_name ?? '', addressLine: customer.address_line ?? null, postalCode: customer.postal_code ?? null, city: customer.city ?? null,
        } : null,
        lines: lines.map(lineToInput),
        withholdingPct: doc.withholding_pct,
        rectification,
        seriesKind: series.kind,
        replacesSimplified: doc.invoice_type === 'F3',
      };
      const result = validateDocument(input, { today });
      if (!result.ok || !result.totals) throw invalid(result.issues);
      const totals = result.totals;

      const invoiceType = fiscal
        ? (rectification?.invoiceType ?? deriveInvoiceType({ kind: doc.kind, replacesSimplified: doc.invoice_type === 'F3' }))
        : null;

      // Recalcula i desa les línies abans de canviar l'estat (després queden bloquejades).
      await writeLines(tx, companyId, id, input.lines);
      const number = (await tx.query<{ n: string }>('select app.next_document_number($1, $2::date) as n', [doc.series_id, issueDate])).rows[0]!.n;
      const issuerSnapshot = { nif: company.nif, legal_name: company.legal_name, trade_name: company.trade_name, address_line: company.address_line, postal_code: company.postal_code, city: company.city, province: company.province, country_code: company.country_code };
      const customerSnapshot = customer ? {
        nif: customer.nif ?? null, id_country: customer.id_country ?? null, id_type: customer.id_type ?? null, id_number: customer.id_number ?? null,
        legal_name: customer.legal_name, address_line: customer.address_line ?? null, postal_code: customer.postal_code ?? null,
        city: customer.city ?? null, province: customer.province ?? null, country_code: customer.country_code ?? null,
      } : null;
      const c = totalsColumns(totals);
      await tx.query(
        `update public.documents set status='issued', number=$2, issue_date=$3, invoice_type=$4, issuer_snapshot=$5, customer_snapshot=$6,
           base_total=$7, tax_total=$8, surcharge_total=$9, withholding_pct=$10, withholding_total=$11, grand_total=$12,
           issued_at=now(), issued_by=$13
         where id=$1`,
        [id, number, issueDate, invoiceType, JSON.stringify(issuerSnapshot), customerSnapshot ? JSON.stringify(customerSnapshot) : null,
         c.base_total, c.tax_total, c.surcharge_total, c.withholding_pct, c.withholding_total, c.grand_total, ctx.userId],
      );

      let record: { recordId: string; qrUrl: string | null } | null = null;
      if (fiscal) {
        if (!company.verifactu_enabled) throw conflict('VERI*FACTU està desactivat per a aquesta empresa');
        let rectifiedAmounts: { base: string; tax: string; surcharge: string } | null = null;
        if (doc.rectification_type === 'S' && rectified) {
          rectifiedAmounts = { base: rectified.base_total, tax: rectified.tax_total, surcharge: rectified.surcharge_total };
        }
        const altaCtx: AltaContext = {
          company: { id: company.id, nif: company.nif, legalName: company.legal_name, aeatEnv: company.aeat_env },
          document: { id, kind: doc.kind as AltaContext['document']['kind'], number, issueDate, operationDate: doc.operation_date, invoiceType: invoiceType!, description: doc.description || lines[0]?.description || '' },
          customer: customerSnapshot ? { nif: customerSnapshot.nif, idCountry: customerSnapshot.id_country, idType: customerSnapshot.id_type, idNumber: customerSnapshot.id_number, legalName: customerSnapshot.legal_name ?? '' } : null,
          totals,
          rectification: rectification ? { type: rectification.type, rectified: [{ number: rectification.rectified.number, issueDate: rectification.rectified.issueDate }], rectifiedAmounts } : null,
        };
        const r = await this.deps.records.alta(tx, altaCtx);
        record = { recordId: r.recordId, qrUrl: r.qrUrl };
      }
      await audit(tx, ctx, { companyId, action: 'document.issue', entity: 'documents', entityId: id, details: { number, invoiceType, total: totals.invoiceTotal, recordId: record?.recordId ?? null } });
      return { number, recordId: record?.recordId ?? null, qrUrl: record?.qrUrl ?? null };
    });
  }

  /**
   * Anul·la un document emès. Per a factures genera el registre d'anul·lació: s'usa quan la
   * factura no s'hauria d'haver expedit. Si cal corregir-la, s'ha de fer una rectificativa.
   */
  async cancel(ctx: AuditContext, companyId: string, id: string, reason: string): Promise<{ recordId: string | null }> {
    await requireRole(this.deps.db, ctx.userId, companyId, ['admin']);
    return this.deps.db.asService(async (tx) => {
      const doc = await loadDocument(tx, companyId, id, true);
      if (doc.status !== 'issued') throw conflict('Només es poden anul·lar documents emesos');
      let recordId: string | null = null;
      if (isFiscalKind(doc.kind)) {
        const rect = await tx.query(`select 1 from public.documents where rectified_document_id = $1 and status = 'issued'`, [id]);
        if (rect.rowCount) throw conflict('La factura té rectificatives emeses i no es pot anul·lar');
        const company = await loadCompany(tx, companyId);
        // Si l'alta va ser rebutjada, la factura no consta a l'AEAT: anul·lació sense registre previ (SWeb, 9.2).
        const alta = (await tx.query<{ state: string | null }>(
          `select s.state from public.verifactu_records r join public.verifactu_record_status s on s.record_id = r.id
            where r.document_id = $1 and r.record_type = 'alta' order by r.chain_seq desc limit 1`, [id])).rows[0];
        const r = await this.deps.records.anulacion(tx, {
          company: { id: company.id, nif: company.nif, legalName: company.legal_name, aeatEnv: company.aeat_env },
          document: { id, number: doc.number!, issueDate: doc.issue_date! },
          sinRegistroPrevio: alta?.state === 'Incorrecto',
        });
        recordId = r.recordId;
      }
      await tx.query(`update public.documents set status = 'cancelled', cancelled_at = now() where id = $1`, [id]);
      await audit(tx, ctx, { companyId, action: 'document.cancel', entity: 'documents', entityId: id, details: { reason, recordId } });
      return { recordId };
    });
  }

  /** Crea l'esborrany d'una factura rectificativa a partir d'una factura emesa. */
  async rectify(ctx: AuditContext, companyId: string, id: string, input: { type: 'S' | 'I'; reasonCode: RectificationReason; reason: string; seriesId?: string | undefined; lines?: LineInput[] | undefined }): Promise<string> {
    await requireRole(this.deps.db, ctx.userId, companyId, ['admin', 'billing']);
    return this.deps.db.asUser(ctx.userId, async (tx) => {
      const original = await loadDocument(tx, companyId, id);
      if (!isFiscalKind(original.kind) || original.status !== 'issued') throw conflict('Només es poden rectificar factures emeses');
      const seriesId = input.seriesId ?? (await tx.query<{ id: string }>(
        `select id from public.invoice_series where company_id = $1 and kind = 'rectifying' and active order by is_default desc, code limit 1`, [companyId])).rows[0]?.id;
      if (!seriesId) throw new HttpError(422, 'validation_failed', 'Cal una sèrie de rectificatives (RD 1619/2012, art. 6.1.a)');
      const draft = buildRectification({
        type: input.type,
        original: { lines: (await loadLines(tx, id)).map(lineToInput), withholdingPct: original.withholding_pct },
        ...(input.lines ? { lines: input.lines } : {}),
      });
      const invoiceType = deriveInvoiceType({ kind: 'rectifying', rectificationReason: input.reasonCode, rectifiedKind: original.kind });
      const t = draft.totals;
      const { rows } = await tx.query<{ id: string }>(
        `insert into public.documents (company_id, kind, series_id, customer_id, description, notes, invoice_type, rectification_type,
           rectified_document_id, rectification_reason, source_document_id, base_total, tax_total, surcharge_total, withholding_pct, withholding_total, grand_total)
         values ($1,'rectifying',$2,$3,$4,'',$5,$6,$7,$8,$7,$9,$10,$11,$12,$13,$14) returning id`,
        [companyId, seriesId, original.customer_id, `Rectificació de ${original.number}`, invoiceType, input.type, id, input.reason,
         t.base, t.tax, t.surcharge, t.withholdingPct, t.withholding, t.invoiceTotal],
      );
      const newId = rows[0]!.id;
      await writeLines(tx, companyId, newId, draft.lines);
      await audit(tx, ctx, { companyId, action: 'document.rectify_draft', entity: 'documents', entityId: newId, details: { rectified: id, type: input.type } });
      return newId;
    });
  }

  /** Converteix un pressupost o albarà emès en un esborrany de factura (o d'albarà). */
  async convert(ctx: AuditContext, companyId: string, id: string, target: 'invoice' | 'delivery_note', seriesId?: string): Promise<string> {
    await requireRole(this.deps.db, ctx.userId, companyId, ['admin', 'billing']);
    return this.deps.db.asService(async (tx) => {
      const src = await loadDocument(tx, companyId, id, true);
      if (src.kind !== 'quote' && src.kind !== 'delivery_note') throw conflict('Només es poden convertir pressupostos i albarans');
      if (src.status !== 'issued') throw conflict('El document ha d’estar emès i no convertit');
      if (src.kind === target) throw conflict('El document ja és d’aquest tipus');
      const sid = seriesId ?? (await tx.query<{ id: string }>(
        `select id from public.invoice_series where company_id = $1 and kind = $2 and active order by is_default desc, code limit 1`, [companyId, target])).rows[0]?.id;
      if (!sid) throw new HttpError(422, 'validation_failed', 'No hi ha cap sèrie per al document de destinació');
      const lines = await loadLines(tx, id);
      const t = computeTotals(lines.map(lineToInput), src.withholding_pct);
      const { rows } = await tx.query<{ id: string }>(
        `insert into public.documents (company_id, kind, series_id, customer_id, description, notes, source_document_id,
           base_total, tax_total, surcharge_total, withholding_pct, withholding_total, grand_total, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,
        [companyId, target, sid, src.customer_id, src.description, src.notes, id, t.base, t.tax, t.surcharge, t.withholdingPct, t.withholding, t.invoiceTotal, ctx.userId],
      );
      const newId = rows[0]!.id;
      await writeLines(tx, companyId, newId, lines.map((l) => ({ ...lineToInput(l), productId: l.product_id })));
      await tx.query(`update public.documents set status = 'converted' where id = $1`, [id]);
      await audit(tx, ctx, { companyId, action: 'document.convert', entity: 'documents', entityId: newId, details: { source: id, target } });
      return newId;
    });
  }

  async addPayment(ctx: AuditContext, companyId: string, id: string, p: { paidOn: string; amount: string; method: string; reference?: string | undefined }): Promise<string> {
    await requireRole(this.deps.db, ctx.userId, companyId, ['admin', 'billing']);
    return this.deps.db.asUser(ctx.userId, async (tx) => {
      const doc = await loadDocument(tx, companyId, id);
      if (doc.status !== 'issued' || !isFiscalKind(doc.kind)) throw conflict('Només es poden registrar cobraments de factures emeses');
      const { rows } = await tx.query<{ id: string }>(
        `insert into public.payments (company_id, document_id, paid_on, amount, method, reference) values ($1,$2,$3,$4,$5,$6) returning id`,
        [companyId, id, p.paidOn, p.amount, p.method, p.reference ?? null]);
      await audit(tx, ctx, { companyId, action: 'payment.create', entity: 'payments', entityId: rows[0]!.id, details: { documentId: id, amount: p.amount } });
      return rows[0]!.id;
    });
  }
}
