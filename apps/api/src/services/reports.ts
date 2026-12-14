/**
 * Informes i exportacions. L'IVA repercutit es calcula a partir del desglossament de cada factura
 * (el mateix que consta al document i al registre VERI*FACTU), no reagrupant línies entre factures.
 */
import { computeBreakdown, d, fmt2, type ComputedLine } from '@verifactu/billing';
import ExcelJS from 'exceljs';
import type { Tx } from '../db.js';
import type { LineRow } from './documents.js';

export interface VatRow { taxType: string; taxRate: string; surchargeRate: string; exemptionCause: string | null; base: string; tax: string; surcharge: string; invoices: number }
export interface VatReport { from: string; to: string; rows: VatRow[]; totals: { base: string; tax: string; surcharge: string; withholding: string; invoices: number } }

export function quarterRange(year: number, quarter?: number): { from: string; to: string } {
  if (!quarter) return { from: `${year}-01-01`, to: `${year}-12-31` };
  const startMonth = (quarter - 1) * 3 + 1;
  const endMonth = startMonth + 2;
  const lastDay = new Date(Date.UTC(year, endMonth, 0)).getUTCDate();
  return { from: `${year}-${String(startMonth).padStart(2, '0')}-01`, to: `${year}-${String(endMonth).padStart(2, '0')}-${lastDay}` };
}

const toComputed = (l: LineRow): ComputedLine => ({
  description: l.description, quantity: l.quantity, unitPrice: l.unit_price, discountPct: l.discount_pct, taxType: l.tax_type,
  taxRate: d(l.tax_rate).toFixed(2), surchargeRate: d(l.surcharge_rate).toFixed(2),
  operationQualification: l.exemption_cause ? null : l.operation_qualification, exemptionCause: l.exemption_cause,
  regimeKey: l.regime_key, lineBase: l.line_base, lineTax: l.line_tax, lineSurcharge: l.line_surcharge,
});

/** IVA repercutit del període: factures emeses (no anul·lades), per data d'expedició. */
export async function vatReport(tx: Tx, companyId: string, from: string, to: string): Promise<VatReport> {
  const { rows } = await tx.query<LineRow & { document_id: string; withholding_total: string }>(
    `select l.*, d.withholding_total from public.document_lines l join public.documents d on d.id = l.document_id
      where d.company_id = $1 and d.status = 'issued' and d.kind in ('invoice','simplified','rectifying')
        and d.issue_date between $2 and $3 order by l.document_id, l.position`, [companyId, from, to]);
  const byDoc = new Map<string, { lines: ComputedLine[]; withholding: string }>();
  for (const r of rows) {
    const e = byDoc.get(r.document_id) ?? { lines: [], withholding: r.withholding_total };
    e.lines.push(toComputed(r));
    byDoc.set(r.document_id, e);
  }
  const agg = new Map<string, VatRow & { docs: Set<string> }>();
  let withholding = d(0);
  for (const [docId, e] of byDoc) {
    withholding = withholding.plus(e.withholding);
    for (const b of computeBreakdown(e.lines)) {
      const k = [b.taxType, b.taxRate, b.surchargeRate, b.exemptionCause ?? ''].join('|');
      const a = agg.get(k) ?? { taxType: b.taxType, taxRate: b.taxRate, surchargeRate: b.surchargeRate, exemptionCause: b.exemptionCause, base: '0', tax: '0', surcharge: '0', invoices: 0, docs: new Set<string>() };
      a.base = fmt2(d(a.base).plus(b.base)); a.tax = fmt2(d(a.tax).plus(b.tax)); a.surcharge = fmt2(d(a.surcharge).plus(b.surcharge));
      a.docs.add(docId); a.invoices = a.docs.size;
      agg.set(k, a);
    }
  }
  const out = [...agg.values()].map(({ docs: _docs, ...r }) => r).sort((a, b) => d(b.taxRate).comparedTo(d(a.taxRate)));
  return {
    from, to, rows: out,
    totals: {
      base: fmt2(out.reduce((s, r) => s.plus(r.base), d(0))),
      tax: fmt2(out.reduce((s, r) => s.plus(r.tax), d(0))),
      surcharge: fmt2(out.reduce((s, r) => s.plus(r.surcharge), d(0))),
      withholding: fmt2(withholding),
      invoices: byDoc.size,
    },
  };
}

const KIND_LABEL: Record<string, string> = { invoice: 'Factura', simplified: 'Simplificada', rectifying: 'Rectificativa', quote: 'Pressupost', delivery_note: 'Albarà' };
const STATUS_LABEL: Record<string, string> = { draft: 'Esborrany', issued: 'Emès', cancelled: 'Anul·lat', converted: 'Convertit' };

/** Llibre de factures emeses en Excel, amb el resum d'IVA en un segon full. */
export async function documentsWorkbook(tx: Tx, companyId: string, from: string, to: string): Promise<Buffer> {
  const { rows } = await tx.query<Record<string, string | null>>(
    `select number, kind, status, issue_date::text, invoice_type, customer_snapshot->>'legal_name' as customer, customer_snapshot->>'nif' as nif,
            base_total, tax_total, surcharge_total, withholding_total, grand_total, payment_status, paid_amount
       from public.documents where company_id = $1 and status <> 'draft' and issue_date between $2 and $3
      order by issue_date, number`, [companyId, from, to]);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'VERI*FACTU App';
  const ws = wb.addWorksheet('Documents');
  ws.columns = [
    { header: 'Número', key: 'number', width: 16 }, { header: 'Tipus', key: 'kind', width: 14 }, { header: 'Estat', key: 'status', width: 11 },
    { header: 'Data', key: 'issue_date', width: 12 }, { header: 'Tipus AEAT', key: 'invoice_type', width: 10 },
    { header: 'Client', key: 'customer', width: 32 }, { header: 'NIF', key: 'nif', width: 12 },
    { header: 'Base', key: 'base_total', width: 13 }, { header: 'IVA', key: 'tax_total', width: 12 }, { header: 'Recàrrec', key: 'surcharge_total', width: 11 },
    { header: 'Retenció', key: 'withholding_total', width: 11 }, { header: 'Total', key: 'grand_total', width: 13 },
    { header: 'Cobrament', key: 'payment_status', width: 11 }, { header: 'Cobrat', key: 'paid_amount', width: 12 },
  ];
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  const num = ['base_total', 'tax_total', 'surcharge_total', 'withholding_total', 'grand_total', 'paid_amount'];
  for (const r of rows) {
    ws.addRow({
      ...r, kind: KIND_LABEL[r.kind!] ?? r.kind, status: STATUS_LABEL[r.status!] ?? r.status,
      issue_date: r.issue_date ? new Date(`${r.issue_date}T00:00:00Z`) : null,
      ...Object.fromEntries(num.map((k) => [k, Number(r[k] ?? 0)])),
    });
  }
  for (const k of num) ws.getColumn(k).numFmt = '#,##0.00 €';
  ws.getColumn('issue_date').numFmt = 'dd/mm/yyyy';

  const vat = await vatReport(tx, companyId, from, to);
  const vs = wb.addWorksheet('Resum IVA');
  vs.columns = [
    { header: 'Impost', key: 'taxType', width: 8 }, { header: 'Tipus %', key: 'taxRate', width: 9 }, { header: 'Recàrrec %', key: 'surchargeRate', width: 11 },
    { header: 'Exempció', key: 'exemptionCause', width: 10 }, { header: 'Base', key: 'base', width: 14 }, { header: 'Quota', key: 'tax', width: 13 },
    { header: 'Recàrrec', key: 'surcharge', width: 12 }, { header: 'Factures', key: 'invoices', width: 9 },
  ];
  vs.getRow(1).font = { bold: true };
  for (const r of vat.rows) vs.addRow({ ...r, taxRate: Number(r.taxRate), surchargeRate: Number(r.surchargeRate), base: Number(r.base), tax: Number(r.tax), surcharge: Number(r.surcharge) });
  const t = vs.addRow({ taxType: 'Total', base: Number(vat.totals.base), tax: Number(vat.totals.tax), surcharge: Number(vat.totals.surcharge), invoices: vat.totals.invoices });
  t.font = { bold: true };
  for (const k of ['base', 'tax', 'surcharge']) vs.getColumn(k).numFmt = '#,##0.00 €';
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function vatWorkbook(report: VatReport): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('IVA repercutit');
  ws.addRow([`IVA repercutit del ${report.from} al ${report.to}`]).font = { bold: true };
  ws.addRow([]);
  ws.addRow(['Impost', 'Tipus %', 'Recàrrec %', 'Exempció', 'Base', 'Quota', 'Recàrrec', 'Factures']).font = { bold: true };
  for (const r of report.rows) ws.addRow([r.taxType, Number(r.taxRate), Number(r.surchargeRate), r.exemptionCause ?? '', Number(r.base), Number(r.tax), Number(r.surcharge), r.invoices]);
  ws.addRow(['Total', '', '', '', Number(report.totals.base), Number(report.totals.tax), Number(report.totals.surcharge), report.totals.invoices]).font = { bold: true };
  ws.addRow(['Retencions practicades pels clients', '', '', '', '', Number(report.totals.withholding)]);
  [5, 6, 7].forEach((c) => { ws.getColumn(c).numFmt = '#,##0.00 €'; ws.getColumn(c).width = 14; });
  ws.getColumn(1).width = 12;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
