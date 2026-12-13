import type { ValidationIssue } from '@verifactu/billing';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export const notFound = (what = 'Recurs') => new HttpError(404, 'not_found', `${what} no trobat`);
export const forbidden = (msg = 'No tens permís per fer aquesta acció') => new HttpError(403, 'forbidden', msg);
export const conflict = (msg: string) => new HttpError(409, 'conflict', msg);
export const invalid = (issues: ValidationIssue[]) =>
  new HttpError(422, 'validation_failed', 'El document no compleix els requisits per expedir-se', issues);

/** Converteix els errors de la base de dades (VFxxx dels triggers, unicitat) en respostes HTTP. */
export function fromDbError(err: unknown): HttpError | null {
  const e = err as { code?: string; message?: string };
  if (typeof e?.message === 'string') {
    const m = /^(VF\d{3}): (.*)$/s.exec(e.message);
    if (m) return new HttpError(409, m[1]!, m[2]!);
  }
  if (e?.code === '23505') return conflict('Ja existeix un registre amb aquestes dades');
  if (e?.code === '42501') return forbidden();
  if (e?.code === '22P02') return new HttpError(400, 'bad_request', 'Identificador no vàlid');
  return null;
}
