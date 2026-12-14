/**
 * FechaHoraHusoGenRegistro: data, hora i zona horària (ISO 8601, tipus dateTime de l'XSD),
 * p. ex. 2024-01-01T19:20:30+01:00. S'expressa en l'hora oficial peninsular (Europe/Madrid).
 * L'OM HAC/1177/2024 exigeix que no difereixi més d'un minut de l'hora oficial.
 */
export function madridTimestamp(d: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset',
  }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const offset = g('timeZoneName').replace('GMT', '') || '+00:00';
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}:${g('second')}${offset}`;
}
