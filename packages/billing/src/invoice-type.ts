/**
 * Determinació del TipoFactura (llista L2 de l'XSD de VERI*FACTU):
 *  F1 factura (art. 6, 7.2 i 7.3 del RD 1619/2012)
 *  F2 factura simplificada i factures sense identificació del destinatari (art. 6.1.d)
 *  F3 factura emesa en substitució de factures simplificades facturades i declarades
 *  R1 rectificativa per error fonamentat en dret i art. 80 u, dos i sis LIVA
 *  R2 rectificativa art. 80.3 LIVA (concurs)
 *  R3 rectificativa art. 80.4 LIVA (crèdits incobrables)
 *  R4 rectificativa (resta de casos)
 *  R5 rectificativa de factures simplificades
 */
import type { DocumentKind, InvoiceType } from './types.js';

export type RectificationReason = 'R1' | 'R2' | 'R3' | 'R4';

export const RECTIFICATION_REASONS: Record<RectificationReason, string> = {
  R1: 'Error fonamentat en dret o causes de l’art. 80.u, dos i sis de la LIVA',
  R2: 'Concurs del destinatari (art. 80.tres LIVA)',
  R3: 'Crèdit incobrable (art. 80.quatre LIVA)',
  R4: 'Altres causes',
};

export function deriveInvoiceType(params: {
  kind: DocumentKind;
  replacesSimplified?: boolean;
  rectificationReason?: RectificationReason;
  rectifiedKind?: DocumentKind;
}): InvoiceType | null {
  switch (params.kind) {
    case 'invoice':
      return params.replacesSimplified ? 'F3' : 'F1';
    case 'simplified':
      return 'F2';
    case 'rectifying':
      // Les rectificatives de simplificades fan servir R5 sigui quina sigui la causa.
      if (params.rectifiedKind === 'simplified') return 'R5';
      return params.rectificationReason ?? 'R4';
    default:
      return null; // Pressupostos i albarans no són factures: no generen registre.
  }
}

export function isFiscalKind(kind: DocumentKind): boolean {
  return kind === 'invoice' || kind === 'simplified' || kind === 'rectifying';
}

export function isRectifyingType(t: InvoiceType): boolean {
  return t.startsWith('R');
}
