import { afterAll, describe, expect, it } from 'vitest';
import { pool, sha256Hex } from '../src/db.js';

// Vector oficial: AEAT, "Especificaciones técnicas para la generación de la huella o hash
// de los registros de facturación", apartat 6.1 (registre d'alta, primer de la cadena).
const OFFICIAL_INPUT =
  'IDEmisorFactura=89890001K&NumSerieFactura=12345678/G33&FechaExpedicionFactura=01-01-2024' +
  '&TipoFactura=F1&CuotaTotal=12.35&ImporteTotal=123.45&Huella=&FechaHoraHusoGenRegistro=2024-01-01T19:20:30+01:00';
const OFFICIAL_HASH = '3C464DAF61ACB827C65FDA19F352A4E3BDC2C640E9E9FC4CC058073F38F12F60';

afterAll(() => pool.end());

describe('empremta SHA-256 (L-03)', () => {
  it('la funció de la base de dades reprodueix el vector oficial de l\'AEAT', async () => {
    const { rows } = await pool.query<{ h: string }>('select app.sha256_hex($1) as h', [OFFICIAL_INPUT]);
    expect(rows[0]!.h).toBe(OFFICIAL_HASH);
  });

  it('el càlcul de Node coincideix amb el de la base de dades', () => {
    expect(sha256Hex(OFFICIAL_INPUT)).toBe(OFFICIAL_HASH);
  });

  it('codifica en UTF-8 els caràcters no ASCII', async () => {
    const input = 'NumSerieFactura=FAC-Ñ-ç-1';
    const { rows } = await pool.query<{ h: string }>('select app.sha256_hex($1) as h', [input]);
    expect(rows[0]!.h).toBe(sha256Hex(input));
  });
});
