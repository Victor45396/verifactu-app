const eur = new Intl.NumberFormat('ca-ES', { style: 'currency', currency: 'EUR' });
const num = new Intl.NumberFormat('ca-ES', { maximumFractionDigits: 2 });
const dateFmt = new Intl.DateTimeFormat('ca-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
const monthFmt = new Intl.DateTimeFormat('ca-ES', { month: 'short' });

export const money = (v: number) => eur.format(v);
export const number = (v: number) => num.format(v);
/** Data ISO (AAAA-MM-DD) a format català DD/MM/AAAA. */
export const date = (iso: string | null | undefined) => (iso ? dateFmt.format(new Date(`${iso}T12:00:00`)) : '—');
export const monthShort = (monthIndex: number) => monthFmt.format(new Date(2026, monthIndex, 15)).replace('.', '');
export const today = () => new Date().toISOString().slice(0, 10);
export const pct = (v: number) => `${num.format(v)} %`;
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
