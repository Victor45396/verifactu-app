/**
 * Validació de NIF espanyol: DNI, NIE i NIF de persones jurídiques (antic CIF).
 * Algorismes de dígit de control segons l'Ordre EHA/451/2008 i el RD 1065/2007.
 */
const DNI_LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE';
const CIF_LETTERS = 'JABCDEFGHI';

export type NifKind = 'DNI' | 'NIE' | 'CIF';

export function normalizeNif(value: string): string {
  return value.toUpperCase().replace(/[\s.-]/g, '');
}

function dniControl(digits: string): string {
  return DNI_LETTERS.charAt(Number(digits) % 23);
}

export function nifKind(raw: string): NifKind | null {
  const v = normalizeNif(raw);
  if (/^\d{8}[A-Z]$/.test(v) || /^[KLM]\d{7}[A-Z]$/.test(v)) return 'DNI';
  if (/^[XYZ]\d{7}[A-Z]$/.test(v)) return 'NIE';
  if (/^[ABCDEFGHJNPQRSUVW]\d{7}[0-9A-J]$/.test(v)) return 'CIF';
  return null;
}

export function isValidNif(raw: string): boolean {
  const v = normalizeNif(raw);
  const kind = nifKind(v);
  if (kind === 'DNI') {
    if (/^[KLM]/.test(v)) return dniControl(v.slice(1, 8)) === v.charAt(8);
    return dniControl(v.slice(0, 8)) === v.charAt(8);
  }
  if (kind === 'NIE') {
    const prefix = { X: '0', Y: '1', Z: '2' }[v.charAt(0) as 'X' | 'Y' | 'Z'];
    return dniControl(prefix + v.slice(1, 8)) === v.charAt(8);
  }
  if (kind === 'CIF') {
    const digits = v.slice(1, 8);
    let sum = 0;
    for (let i = 0; i < 7; i++) {
      const d = Number(digits.charAt(i));
      if (i % 2 === 0) {
        const doubled = d * 2;
        sum += Math.floor(doubled / 10) + (doubled % 10);
      } else {
        sum += d;
      }
    }
    const control = (10 - (sum % 10)) % 10;
    const expectedDigit = String(control);
    const expectedLetter = CIF_LETTERS.charAt(control);
    const actual = v.charAt(8);
    const first = v.charAt(0);
    if ('PQRSNW'.includes(first)) return actual === expectedLetter;
    if ('ABEH'.includes(first)) return actual === expectedDigit;
    return actual === expectedDigit || actual === expectedLetter;
  }
  return false;
}
