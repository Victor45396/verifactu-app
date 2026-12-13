/**
 * Preparació de factures rectificatives (RD 1619/2012, art. 15).
 *
 *  - Per diferències ("I", TipoRectificativa=I): la rectificativa conté només la variació.
 *    Una anul·lació comercial total s'expressa amb totes les línies en negatiu.
 *  - Per substitució ("S", TipoRectificativa=S): la rectificativa conté els imports correctes
 *    i ha d'informar dels imports de la factura original (ImporteRectificacion: BaseRectificada,
 *    CuotaRectificada i, si escau, CuotaRecargoRectificado).
 */
import { computeTotals } from './calculate.js';
import { d } from './money.js';
import type { DocumentTotals, LineInput, RectificationType } from './types.js';

export interface RectifiedAmounts {
  base: string;
  tax: string;
  surcharge: string;
}

export interface RectificationDraft {
  type: RectificationType;
  lines: LineInput[];
  /** Només per substitució. */
  rectifiedAmounts: RectifiedAmounts | null;
  totals: DocumentTotals;
}

/** Línies amb la quantitat canviada de signe: anul·la totalment l'original per diferències. */
export function negateLines(lines: LineInput[]): LineInput[] {
  return lines.map((l) => ({ ...l, quantity: d(l.quantity).neg().toString() }));
}

export function buildRectification(params: {
  type: RectificationType;
  original: { lines: LineInput[]; withholdingPct?: string | number };
  /** Línies correctes (substitució) o diferències (per diferències). Si s'ometen: per diferències, anul·lació total; per substitució, còpia de l'original. */
  lines?: LineInput[];
}): RectificationDraft {
  const wPct = params.original.withholdingPct ?? 0;
  if (params.type === 'I') {
    const lines = params.lines ?? negateLines(params.original.lines);
    return { type: 'I', lines, rectifiedAmounts: null, totals: computeTotals(lines, wPct) };
  }
  const original = computeTotals(params.original.lines, wPct);
  // Sense línies noves, es parteix d'una còpia de l'original perquè l'usuari la corregeixi.
  const lines = params.lines ?? params.original.lines.map((l) => ({ ...l }));
  return {
    type: 'S',
    lines,
    rectifiedAmounts: { base: original.base, tax: original.tax, surcharge: original.surcharge },
    totals: computeTotals(lines, wPct),
  };
}

/**
 * Efecte net d'una rectificació sobre els totals: per diferències és el total de la
 * rectificativa; per substitució és el nou import menys l'original.
 */
export function netEffect(draft: RectificationDraft): RectifiedAmounts {
  if (draft.type === 'I' || !draft.rectifiedAmounts) {
    return { base: draft.totals.base, tax: draft.totals.tax, surcharge: draft.totals.surcharge };
  }
  const r = draft.rectifiedAmounts;
  return {
    base: d(draft.totals.base).minus(r.base).toFixed(2),
    tax: d(draft.totals.tax).minus(r.tax).toFixed(2),
    surcharge: d(draft.totals.surcharge).minus(r.surcharge).toFixed(2),
  };
}
