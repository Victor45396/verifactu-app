/**
 * Empremta (huella) dels registres de facturació.
 * Font: AEAT, "Especificaciones técnicas para generación de la huella o hash de los registros
 * de facturación" (TipoHuella 01 = SHA-256). Cadena d'entrada: camp=valor units per "&", amb
 * els valors sense espais als extrems, codificada en UTF-8; resultat en hexadecimal majúscules.
 * Vector oficial de l'apartat 6.1 verificat a test/hash.test.ts.
 */
import { createHash } from 'node:crypto';

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex').toUpperCase();
}

const join = (pairs: [string, string][]) => pairs.map(([k, v]) => `${k}=${v.trim()}`).join('&');

export interface AltaHashFields {
  issuerNif: string;
  invoiceNumber: string;
  /** DD-MM-AAAA */
  invoiceDate: string;
  invoiceType: string;
  cuotaTotal: string;
  importeTotal: string;
  previousHash: string | null;
  generatedAt: string;
}

export function altaHashInput(f: AltaHashFields): string {
  return join([
    ['IDEmisorFactura', f.issuerNif],
    ['NumSerieFactura', f.invoiceNumber],
    ['FechaExpedicionFactura', f.invoiceDate],
    ['TipoFactura', f.invoiceType],
    ['CuotaTotal', f.cuotaTotal],
    ['ImporteTotal', f.importeTotal],
    ['Huella', f.previousHash ?? ''],
    ['FechaHoraHusoGenRegistro', f.generatedAt],
  ]);
}

export interface AnulacionHashFields {
  issuerNif: string;
  invoiceNumber: string;
  invoiceDate: string;
  previousHash: string | null;
  generatedAt: string;
}

export function anulacionHashInput(f: AnulacionHashFields): string {
  return join([
    ['IDEmisorFacturaAnulada', f.issuerNif],
    ['NumSerieFacturaAnulada', f.invoiceNumber],
    ['FechaExpedicionFacturaAnulada', f.invoiceDate],
    ['Huella', f.previousHash ?? ''],
    ['FechaHoraHusoGenRegistro', f.generatedAt],
  ]);
}
