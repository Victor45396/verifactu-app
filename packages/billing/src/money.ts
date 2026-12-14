/**
 * Aritmètica monetària exacta.
 *
 * Tots els imports es calculen amb decimal.js (base 10, sense errors de coma flotant)
 * i s'arrodoneixen al cèntim amb el criteri "meitat cap amunt" (0,005 → 0,01), que és
 * el criteri de l'art. 11 de la Llei 46/1998, sobre la introducció de l'euro.
 * Els valors negatius s'arrodoneixen de manera simètrica (-0,005 → -0,01).
 */
import Decimal from 'decimal.js';

export const Dec = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof Dec>;

export type Amount = string | number | Dec;

export function d(v: Amount): Dec {
  if (v instanceof Dec) return v;
  if (typeof v === 'number' && !Number.isFinite(v)) throw new RangeError(`Import no vàlid: ${v}`);
  const s = typeof v === 'number' ? String(v) : v.trim().replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s) && !/^-?\d+(\.\d+)?e[+-]?\d+$/i.test(s)) {
    throw new RangeError(`Import no vàlid: ${String(v)}`);
  }
  return new Dec(s);
}

/** Arrodoniment al cèntim, meitat lluny de zero (simètric per a negatius). */
export function cents(v: Amount): Dec {
  return d(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** Format canònic de dos decimals amb punt, el que fan servir la BD i l'XSD de l'AEAT. */
export function fmt2(v: Amount): string {
  const r = cents(v);
  return r.isZero() ? '0.00' : r.toFixed(2);
}

export function toNumber(v: Amount): number {
  return cents(v).toNumber();
}

export function sum(values: Amount[]): Dec {
  return values.reduce<Dec>((acc, v) => acc.plus(d(v)), new Dec(0));
}

export const ZERO = new Dec(0);
