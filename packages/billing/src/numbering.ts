/**
 * Format del número de factura. Ha de coincidir exactament amb app.next_document_number
 * (supabase/migrations/20261213000001_base.sql): CODI-AAAA-00001 si la sèrie es reinicia
 * cada any, CODI-00001 si no. L'XSD limita NumSerieFactura a 60 caràcters.
 */
export interface SeriesFormat {
  code: string;
  padding: number;
  resetYearly: boolean;
}

export function formatDocumentNumber(series: SeriesFormat, year: number, n: number): string {
  if (!/^[A-Z0-9]{1,10}$/.test(series.code)) throw new RangeError(`Codi de sèrie no vàlid: ${series.code}`);
  if (!Number.isInteger(n) || n < 1) throw new RangeError('El número ha de ser un enter ≥ 1');
  const num = String(n).padStart(series.padding, '0');
  return series.resetYearly ? `${series.code}-${year}-${num}` : `${series.code}-${num}`;
}

export function parseDocumentNumber(value: string): { code: string; year: number | null; n: number } | null {
  const m = /^([A-Z0-9]{1,10})-(?:(\d{4})-)?(\d+)$/.exec(value);
  if (!m) return null;
  return { code: m[1]!, year: m[2] ? Number(m[2]) : null, n: Number(m[3]) };
}
