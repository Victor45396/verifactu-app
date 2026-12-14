/**
 * PDF de factura amb pdf-lib (sense navegador). Inclou les mencions obligatòries de
 * l’art. 6 del RD 1619/2012. El codi QR i la llegenda VERI*FACTU (Ordre HAC/1177/2024)
 * s'afegeixen quan el document té registre de facturació (fase 6); aquí es reserva l'espai.
 */
import { computeBreakdown, type ComputedLine, isFiscalKind } from '@verifactu/billing';
import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from 'pdf-lib';
import type { DocumentRow, LineRow } from './documents.js';

const KIND_TITLE: Record<string, string> = {
  invoice: 'FACTURA', simplified: 'FACTURA SIMPLIFICADA', rectifying: 'FACTURA RECTIFICATIVA',
  quote: 'PRESSUPOST', delivery_note: 'ALBARÀ',
};
const EXEMPTION: Record<string, string> = {
  E1: 'Exempta per l’art. 20 de la Llei 37/1992', E2: 'Exempta per l’art. 21 de la Llei 37/1992',
  E3: 'Exempta per l’art. 22 de la Llei 37/1992', E4: 'Exempta per l’art. 23 i 24 de la Llei 37/1992',
  E5: 'Exempta per l’art. 25 de la Llei 37/1992', E6: 'Exempta per altres causes',
};

export interface PdfExtras {
  qr?: { png: Uint8Array; legend: string } | null;
  rectifiedNumber?: string | null;
  rectifiedDate?: string | null;
  bank?: { iban: string } | null;
}

const money = (v: string) => new Intl.NumberFormat('ca-ES', { style: 'currency', currency: 'EUR' }).format(Number(v));
const date = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '');

/** Substitueix caràcters fora de WinAnsi (codificació de les fonts estàndard del PDF). */
function safe(s: string): string {
  return s.replace(/[‐-―]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF€’‘“”•·…]/g, '?');
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of safe(text).split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const t = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(t, size) > width && line) { out.push(line); line = word; } else line = t;
    }
    out.push(line);
  }
  return out;
}

export async function renderDocumentPdf(doc: DocumentRow, lines: LineRow[], extras: PdfExtras = {}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${KIND_TITLE[doc.kind] ?? 'Document'} ${doc.number ?? 'esborrany'}`);
  pdf.setCreator('VERI*FACTU App');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const A4: [number, number] = [595.28, 841.89];
  const M = 42;
  let page: PDFPage = pdf.addPage(A4);
  let y = A4[1] - M;
  const grey = rgb(0.4, 0.4, 0.45);
  const text = (s: string, x: number, yy: number, o: { size?: number; f?: PDFFont; color?: ReturnType<typeof rgb>; right?: boolean } = {}) => {
    const size = o.size ?? 9; const f = o.f ?? font; const str = safe(s);
    const xx = o.right ? x - f.widthOfTextAtSize(str, size) : x;
    page.drawText(str, { x: xx, y: yy, size, font: f, color: o.color ?? rgb(0.1, 0.1, 0.12) });
  };
  const ensure = (h: number) => { if (y - h < M + 60) { page = pdf.addPage(A4); y = A4[1] - M; } };

  const issuer = doc.issuer_snapshot ?? {};
  const cust = doc.customer_snapshot;
  // Capçalera
  text(String(issuer.trade_name || issuer.legal_name || ''), M, y, { size: 14, f: bold });
  text(KIND_TITLE[doc.kind] ?? '', A4[0] - M, y, { size: 14, f: bold, right: true });
  y -= 16;
  for (const l of [issuer.legal_name, `NIF: ${issuer.nif ?? ''}`, issuer.address_line, [issuer.postal_code, issuer.city].filter(Boolean).join(' ')]) {
    if (l) { text(String(l), M, y, { color: grey }); y -= 11; }
  }
  let ry = A4[1] - M - 16;
  text(`Número: ${doc.number ?? 'ESBORRANY'}`, A4[0] - M, ry, { right: true, f: bold }); ry -= 11;
  text(`Data d’expedició: ${date(doc.issue_date)}`, A4[0] - M, ry, { right: true }); ry -= 11;
  if (doc.operation_date && doc.operation_date !== doc.issue_date) { text(`Data de l’operació: ${date(doc.operation_date)}`, A4[0] - M, ry, { right: true }); ry -= 11; }
  if (doc.due_date) { text(`Venciment: ${date(doc.due_date)}`, A4[0] - M, ry, { right: true }); ry -= 11; }
  y = Math.min(y, ry) - 14;

  // QR tributari i llegenda VERI*FACTU a la part superior (OM HAC/1177/2024, art. 20 i 21):
  // 35 mm (dins del rang de 30 a 40 mm), nivell de correcció M.
  if (extras.qr && isFiscalKind(doc.kind) && doc.status !== 'draft') {
    const img = await pdf.embedPng(extras.qr.png);
    const size = 99.2;
    const top = A4[1] - M + 4;
    const x = (A4[0] - size) / 2 + 20;
    page.drawImage(img, { x, y: top - size, width: size, height: size });
    const legend = safe(extras.qr.legend);
    page.drawText(legend, { x: x + (size - bold.widthOfTextAtSize(legend, 8)) / 2, y: top - size - 10, size: 8, font: bold });
    y = Math.min(y, top - size - 26);
  }

  if (cust) {
    text('DESTINATARI', M, y, { size: 8, f: bold, color: grey }); y -= 12;
    const ident = cust.nif ? `NIF: ${cust.nif}` : cust.id_number ? `${cust.id_country ?? ''} ${cust.id_number}` : '';
    for (const l of [cust.legal_name, ident, cust.address_line, [cust.postal_code, cust.city].filter(Boolean).join(' ')]) {
      if (l) { text(String(l), M, y); y -= 11; }
    }
    y -= 8;
  }
  if (doc.kind === 'rectifying' && extras.rectifiedNumber) {
    text(`Rectifica la factura ${extras.rectifiedNumber} de ${date(extras.rectifiedDate ?? null)} (${doc.rectification_type === 'S' ? 'per substitució' : 'per diferències'}).`, M, y, { f: bold }); y -= 11;
    if (doc.rectification_reason) { for (const l of wrap(`Motiu: ${doc.rectification_reason}`, font, 9, A4[0] - 2 * M)) { text(l, M, y); y -= 11; } }
    y -= 6;
  }

  // Taula de línies
  const cols = { desc: M, qty: 330, price: 395, disc: 440, vat: 480, amount: A4[0] - M };
  const header = () => {
    page.drawRectangle({ x: M - 4, y: y - 4, width: A4[0] - 2 * M + 8, height: 16, color: rgb(0.94, 0.95, 0.97) });
    text('Descripció', cols.desc, y, { f: bold, size: 8 });
    text('Quant.', cols.qty + 30, y, { f: bold, size: 8, right: true });
    text('Preu', cols.price + 35, y, { f: bold, size: 8, right: true });
    text('Dte.', cols.disc + 28, y, { f: bold, size: 8, right: true });
    text('IVA', cols.vat + 25, y, { f: bold, size: 8, right: true });
    text('Import', cols.amount, y, { f: bold, size: 8, right: true });
    y -= 18;
  };
  header();
  for (const l of lines) {
    const desc = wrap(l.description, font, 9, cols.qty - cols.desc - 30);
    ensure(desc.length * 11 + 4);
    if (y > A4[1] - M - 5) header();
    text(desc[0] ?? '', cols.desc, y);
    text(Number(l.quantity).toLocaleString('ca-ES'), cols.qty + 30, y, { right: true });
    text(money(l.unit_price), cols.price + 35, y, { right: true });
    text(Number(l.discount_pct) ? `${Number(l.discount_pct)}%` : '', cols.disc + 28, y, { right: true });
    text(l.exemption_cause ? 'Exempt' : `${Number(l.tax_rate)}%`, cols.vat + 25, y, { right: true });
    text(money(l.line_base), cols.amount, y, { right: true });
    y -= 11;
    for (const extra of desc.slice(1)) { text(extra, cols.desc, y); y -= 11; }
    y -= 3;
  }

  // Desglossament per tipus (RD 1619/2012, art. 6.1)
  const computed: ComputedLine[] = lines.map((l) => ({
    description: l.description, quantity: l.quantity, unitPrice: l.unit_price, discountPct: l.discount_pct, taxType: l.tax_type,
    taxRate: Number(l.tax_rate).toFixed(2), surchargeRate: Number(l.surcharge_rate).toFixed(2),
    operationQualification: l.exemption_cause ? null : l.operation_qualification, exemptionCause: l.exemption_cause,
    regimeKey: l.regime_key, lineBase: l.line_base, lineTax: l.line_tax, lineSurcharge: l.line_surcharge,
  }));
  const breakdown = computeBreakdown(computed);
  ensure(30 + breakdown.length * 11 + 70);
  page.drawLine({ start: { x: M, y: y + 4 }, end: { x: A4[0] - M, y: y + 4 }, thickness: 0.5, color: grey });
  y -= 10;
  text('Base', 300, y, { f: bold, size: 8, right: true }); text('Tipus', 360, y, { f: bold, size: 8, right: true });
  text('Quota', 430, y, { f: bold, size: 8, right: true }); text('Recàrrec', A4[0] - M, y, { f: bold, size: 8, right: true });
  y -= 12;
  const notes: string[] = [];
  for (const b of breakdown) {
    text(money(b.base), 300, y, { right: true });
    text(b.exemptionCause ? b.exemptionCause : b.operationQualification === 'S2' ? 'ISP' : b.operationQualification?.startsWith('N') ? 'No subj.' : `${Number(b.taxRate)}%`, 360, y, { right: true });
    text(money(b.tax), 430, y, { right: true });
    text(Number(b.surchargeRate) ? `${Number(b.surchargeRate)}% · ${money(b.surcharge)}` : '', A4[0] - M, y, { right: true });
    if (b.exemptionCause) notes.push(EXEMPTION[b.exemptionCause]!);
    if (b.operationQualification === 'S2') notes.push('Inversió del subjecte passiu');
    if (b.operationQualification === 'N1' || b.operationQualification === 'N2') notes.push('Operació no subjecta');
    y -= 11;
  }
  y -= 6;
  const tot = (label: string, v: string, b = false) => { text(label, 430, y, { f: b ? bold : font, right: true }); text(money(v), A4[0] - M, y, { f: b ? bold : font, right: true }); y -= 12; };
  tot('Base imposable', doc.base_total);
  tot('Quota d’IVA', doc.tax_total);
  if (Number(doc.surcharge_total)) tot('Recàrrec d’equivalència', doc.surcharge_total);
  tot('Total factura', doc.grand_total, true);
  if (Number(doc.withholding_total)) {
    tot(`Retenció IRPF (${Number(doc.withholding_pct)}%)`, `-${doc.withholding_total}`);
    tot('Total a pagar', (Number(doc.grand_total) - Number(doc.withholding_total)).toFixed(2), true);
  }

  y -= 6;
  for (const n of [...new Set(notes)]) { ensure(12); text(n, M, y, { size: 8, color: grey }); y -= 10; }
  if (extras.bank?.iban) { ensure(12); text(`Pagament per transferència: ${extras.bank.iban}`, M, y, { size: 8 }); y -= 10; }
  if (doc.notes) { for (const l of wrap(doc.notes, font, 8, A4[0] - 2 * M)) { ensure(10); text(l, M, y, { size: 8, color: grey }); y -= 10; } }

  if (doc.status === 'draft') {
    for (const p of pdf.getPages()) p.drawText('ESBORRANY', { x: 150, y: 400, size: 70, font: bold, color: rgb(0.85, 0.85, 0.88), opacity: 0.5 });
  }
  return pdf.save();
}
