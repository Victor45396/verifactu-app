import { qrPng, VERIFACTU_LEGEND } from '@verifactu/verifactu';
import type { Db } from '../db.js';
import type { PdfExtras } from './pdf.js';

/** QR i llegenda VERI*FACTU del document, a partir de la URL desada al registre d'alta. */
export async function qrExtras(db: Db, companyId: string, documentId: string): Promise<Pick<PdfExtras, 'qr'>> {
  const { rows } = await db.pool.query<{ qr_url: string | null }>(
    `select qr_url from public.verifactu_records
      where company_id = $1 and document_id = $2 and record_type = 'alta' order by chain_seq desc limit 1`, [companyId, documentId]);
  const url = rows[0]?.qr_url;
  return url ? { qr: { png: await qrPng(url), legend: VERIFACTU_LEGEND } } : { qr: null };
}
