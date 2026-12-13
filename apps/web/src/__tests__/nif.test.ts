import { describe, expect, it } from 'vitest';
import { isValidNif, nifKind } from '../lib/nif';

describe('validació de NIF', () => {
  it.each(['12345678Z', '00000000T', 'X1234567L', 'Y1234567X', 'B12345674', 'A08123457', 'Q0818002H'])('accepta %s', (v) => {
    expect(isValidNif(v)).toBe(true);
  });
  it.each(['12345678A', 'X1234567A', 'B12345675', 'Q08180028', 'ABC', ''])('rebutja %s', (v) => {
    expect(isValidNif(v)).toBe(false);
  });
  it('normalitza espais, punts i guions', () => {
    expect(isValidNif('b-1234567.4')).toBe(true);
  });
  it('identifica el tipus', () => {
    expect(nifKind('12345678Z')).toBe('DNI');
    expect(nifKind('X1234567L')).toBe('NIE');
    expect(nifKind('B12345674')).toBe('CIF');
  });
});
