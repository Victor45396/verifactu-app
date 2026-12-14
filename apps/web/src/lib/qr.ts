/**
 * URL del QR tributari (OM HAC/1177/2024, art. 21). Mateixa regla que packages/verifactu/src/qr.ts,
 * que és la que fa servir el servidor; aquí només serveix per dibuixar-lo al navegador.
 */
export const QR_BASE_URL = {
  test: 'https://prewww2.aeat.es/wlpl/TIKE-CONT/ValidarQR',
  prod: 'https://www2.agenciatributaria.gob.es/wlpl/TIKE-CONT/ValidarQR',
} as const;

export function qrUrl(env: 'test' | 'prod', p: { nif: string; number: string; isoDate: string; importeTotal: number }): string {
  const [y, m, d] = p.isoDate.split('-');
  const q = new URLSearchParams({ nif: p.nif, numserie: p.number, fecha: `${d}-${m}-${y}`, importe: p.importeTotal.toFixed(2) });
  return `${QR_BASE_URL[env]}?${q.toString().replace(/\+/g, '%20')}`;
}
