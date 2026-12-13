/**
 * Codi QR tributari (OM HAC/1177/2024, art. 20 i 21): mida entre 30×30 i 40×40 mm, norma
 * ISO/IEC 18004, nivell de correcció d'errors M. Conté l'URL del servei de cotejament de
 * l'AEAT amb el NIF de l'emissor, el número i sèrie, la data d'expedició i l'import total.
 *
 * URL i noms dels paràmetres: document de l'AEAT "Detalle de las especificaciones técnicas para
 * generación del código QR de la factura". No s'ha pogut descarregar des de l'entorn de
 * desenvolupament; els valors coincideixen en dues implementacions independents (Microsoft
 * Business Central ES i invopop/gobl.es.verifactu). Cal confirmar-los amb el PDF oficial (fase 9).
 */
import QRCode from 'qrcode';
import type { AeatEnv } from './types.js';

export const QR_BASE_URL: Record<AeatEnv, string> = {
  test: 'https://prewww2.aeat.es/wlpl/TIKE-CONT/ValidarQR',
  prod: 'https://www2.agenciatributaria.gob.es/wlpl/TIKE-CONT/ValidarQR',
};

/** Llegenda obligatòria en factures de sistemes VERI*FACTU (OM art. 20). */
export const VERIFACTU_LEGEND = 'VERI*FACTU';
export const VERIFACTU_LEGEND_LONG = 'Factura verificable en la sede electrónica de la AEAT';

export function qrUrl(env: AeatEnv, p: { nif: string; number: string; date: string; importeTotal: string }): string {
  const q = new URLSearchParams({ nif: p.nif, numserie: p.number, fecha: p.date, importe: p.importeTotal });
  // URLSearchParams codifica l'espai com a "+"; s'usa %20, com encodeURIComponent.
  return `${QR_BASE_URL[env]}?${q.toString().replace(/\+/g, '%20')}`;
}

/** PNG del QR. A 300 ppp, 35 mm són ~413 píxels. */
export async function qrPng(url: string, sizePx = 413): Promise<Uint8Array> {
  const buf = await QRCode.toBuffer(url, { errorCorrectionLevel: 'M', type: 'png', margin: 2, width: sizePx });
  return new Uint8Array(buf);
}

export async function qrSvg(url: string): Promise<string> {
  return QRCode.toString(url, { errorCorrectionLevel: 'M', type: 'svg', margin: 2 });
}
