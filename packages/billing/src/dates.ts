/** Dates de calendari en format ISO (AAAA-MM-DD), sense zona horària. */

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDate(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const m = ISO.exec(v);
  if (!m) return false;
  const [y, mo, da] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, da));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === da;
}

export function addDays(iso: string, days: number): string {
  if (!isIsoDate(iso)) throw new RangeError(`Data no vàlida: ${iso}`);
  const [y, m, da] = iso.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, da + days));
  return dt.toISOString().slice(0, 10);
}

/** Format de data de l'XSD de VERI*FACTU (FechaExpedicionFactura): DD-MM-AAAA. */
export function toAeatDate(iso: string): string {
  if (!isIsoDate(iso)) throw new RangeError(`Data no vàlida: ${iso}`);
  const [y, m, da] = iso.split('-');
  return `${da}-${m}-${y}`;
}

/** Data d'avui a Madrid (la data d'expedició es refereix a l'hora oficial peninsular). */
export function todayMadrid(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/**
 * Venciment: data d'expedició + dies de termini. La Llei 3/2004 (art. 4) fixa un termini
 * legal de 30 dies, ampliable per pacte fins a 60 dies; validateDocument avisa si es supera.
 */
export function dueDateFor(issueDate: string, termDays: number): string {
  if (!Number.isInteger(termDays) || termDays < 0) throw new RangeError('El termini ha de ser un enter positiu');
  return addDays(issueDate, termDays);
}
