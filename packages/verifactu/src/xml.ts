/**
 * XML dels registres de facturació segons SuministroInformacion.xsd (versió 1.0).
 * L'ordre dels elements és el de la seqüència de l'esquema; els tests validen el resultat
 * amb l'XSD oficial (xmllint).
 */
import { d, toAeatDate, type TaxBreakdown } from '@verifactu/billing';
import type { AltaContext, AnulacionContext, PreviousRecord, SystemInfo } from './types.js';

export const NS_SF = 'https://www2.agenciatributaria.gob.es/static_files/common/internet/dep/aplicaciones/es/aeat/tike/cont/ws/SuministroInformacion.xsd';
export const NS_LR = 'https://www2.agenciatributaria.gob.es/static_files/common/internet/dep/aplicaciones/es/aeat/tike/cont/ws/SuministroLR.xsd';

/** Límit de DetalleDesglose per registre (DesgloseType, maxOccurs=12). */
export const MAX_DETALLES = 12;

export function esc(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

type Node = [string, Node[] | string | null | undefined];

function render(nodes: Node[], p: string, indent = ''): string {
  let out = '';
  for (const [name, val] of nodes) {
    if (val === null || val === undefined) continue;
    if (typeof val === 'string') out += `${indent}<${p}:${name}>${esc(val)}</${p}:${name}>\n`;
    else out += `${indent}<${p}:${name}>\n${render(val, p, `${indent}  `)}${indent}</${p}:${name}>\n`;
  }
  return out;
}

/** Tipus o percentatge amb el format de Tipo2.2Type (fins a 3 enters i 2 decimals). */
const rate = (v: string) => d(v).toFixed(2);

function detalle(b: TaxBreakdown): Node[] {
  const subject = !b.exemptionCause && b.operationQualification === 'S1';
  const hasSurcharge = subject && !d(b.surchargeRate).isZero();
  return [
    ['Impuesto', b.taxType],
    ['ClaveRegimen', b.taxType === '01' || b.taxType === '03' ? b.regimeKey : null],
    b.exemptionCause ? ['OperacionExenta', b.exemptionCause] : ['CalificacionOperacion', b.operationQualification ?? 'S1'],
    ['TipoImpositivo', subject ? rate(b.taxRate) : null],
    ['BaseImponibleOimporteNoSujeto', b.base],
    ['CuotaRepercutida', subject ? b.tax : null],
    ['TipoRecargoEquivalencia', hasSurcharge ? rate(b.surchargeRate) : null],
    ['CuotaRecargoEquivalencia', hasSurcharge ? b.surcharge : null],
  ];
}

function sistemaInformatico(s: SystemInfo): Node[] {
  return [
    ['NombreRazon', s.producerName],
    ['NIF', s.producerNif],
    ['NombreSistemaInformatico', s.name],
    ['IdSistemaInformatico', s.id],
    ['Version', s.version],
    ['NumeroInstalacion', s.installationNumber],
    ['TipoUsoPosibleSoloVerifactu', s.onlyVerifactu ? 'S' : 'N'],
    ['TipoUsoPosibleMultiOT', s.multiOt ? 'S' : 'N'],
    ['IndicadorMultiplesOT', s.multipleOt ? 'S' : 'N'],
  ];
}

function encadenament(issuerNif: string, prev: PreviousRecord | null): Node[] {
  return prev
    ? [['RegistroAnterior', [
        ['IDEmisorFactura', issuerNif],
        ['NumSerieFactura', prev.invoiceNumber],
        ['FechaExpedicionFactura', toAeatDate(prev.invoiceDate)],
        ['Huella', prev.hash],
      ]]]
    : [['PrimerRegistro', 'S']];
}

export interface AltaAmounts {
  cuotaTotal: string;
  importeTotal: string;
}

/**
 * CuotaTotal i ImporteTotal del registre d'alta.
 *  - ImporteTotal = base + quotes repercutides + recàrrec d'equivalència, sense retencions
 *    (AEAT, FAQ per a desenvolupadors, apartat 20 "Concepto importe total").
 *  - CuotaTotal = quotes repercutides + recàrrec d'equivalència. Pendent de confirmar amb el
 *    document "Validaciones y errores" de l'AEAT; una diferència només genera un avís (±10 €).
 */
export function altaAmounts(ctx: AltaContext): AltaAmounts {
  return { cuotaTotal: ctx.totals.taxAndSurcharge, importeTotal: ctx.totals.invoiceTotal };
}

/** Destinataris: no s'informen en F2 ni R5 (factures simplificades i les seves rectificatives). */
function destinataris(ctx: AltaContext): Node[] | null {
  const t = ctx.document.invoiceType;
  const c = ctx.customer;
  if (t === 'F2' || t === 'R5' || !c) return null;
  const id: Node = c.nif
    ? ['NIF', c.nif]
    : ['IDOtro', [['CodigoPais', c.idCountry ?? null], ['IDType', c.idType ?? '06'], ['ID', c.idNumber ?? '']]];
  return [['IDDestinatario', [['NombreRazon', c.legalName], id]]];
}

export function registroAltaXml(ctx: AltaContext, sys: SystemInfo, prev: PreviousRecord | null, generatedAt: string, hash: string): string {
  const { document: doc, company, totals } = ctx;
  if (totals.breakdown.length > MAX_DETALLES) throw new RangeError(`El desglossament té ${totals.breakdown.length} grups; el màxim és ${MAX_DETALLES}`);
  const amounts = altaAmounts(ctx);
  const rect = ctx.rectification;
  const nodes: Node[] = [
    ['IDVersion', '1.0'],
    ['IDFactura', [
      ['IDEmisorFactura', company.nif],
      ['NumSerieFactura', doc.number],
      ['FechaExpedicionFactura', toAeatDate(doc.issueDate)],
    ]],
    ['NombreRazonEmisor', company.legalName],
    ['Subsanacion', ctx.correction ? 'S' : null],
    ['RechazoPrevio', ctx.correction?.rechazoPrevio ?? null],
    ['TipoFactura', doc.invoiceType],
    ['TipoRectificativa', rect?.type ?? null],
    ['FacturasRectificadas', rect && rect.rectified.length > 0
      ? rect.rectified.map((r): Node => ['IDFacturaRectificada', [
          ['IDEmisorFactura', company.nif], ['NumSerieFactura', r.number], ['FechaExpedicionFactura', toAeatDate(r.issueDate)],
        ]])
      : null],
    ['ImporteRectificacion', rect?.type === 'S' && rect.rectifiedAmounts ? [
      ['BaseRectificada', rect.rectifiedAmounts.base],
      ['CuotaRectificada', rect.rectifiedAmounts.tax],
      ['CuotaRecargoRectificado', d(rect.rectifiedAmounts.surcharge).isZero() ? null : rect.rectifiedAmounts.surcharge],
    ] : null],
    ['FechaOperacion', doc.operationDate && doc.operationDate !== doc.issueDate ? toAeatDate(doc.operationDate) : null],
    ['DescripcionOperacion', (doc.description || 'Venda de béns o prestació de serveis').slice(0, 500)],
    ['Destinatarios', destinataris(ctx)],
    ['Desglose', totals.breakdown.map((b): Node => ['DetalleDesglose', detalle(b)])],
    ['CuotaTotal', amounts.cuotaTotal],
    ['ImporteTotal', amounts.importeTotal],
    ['Encadenamiento', encadenament(company.nif, prev)],
    ['SistemaInformatico', sistemaInformatico(sys)],
    ['FechaHoraHusoGenRegistro', generatedAt],
    ['TipoHuella', '01'],
    ['Huella', hash],
  ];
  return `<sum1:RegistroAlta xmlns:sum1="${NS_SF}">\n${render(nodes, 'sum1', '  ')}</sum1:RegistroAlta>`;
}

export function registroAnulacionXml(ctx: AnulacionContext, sys: SystemInfo, prev: PreviousRecord | null, generatedAt: string, hash: string): string {
  const nodes: Node[] = [
    ['IDVersion', '1.0'],
    ['IDFactura', [
      ['IDEmisorFacturaAnulada', ctx.company.nif],
      ['NumSerieFacturaAnulada', ctx.document.number],
      ['FechaExpedicionFacturaAnulada', toAeatDate(ctx.document.issueDate)],
    ]],
    ['SinRegistroPrevio', ctx.sinRegistroPrevio ? 'S' : null],
    ['RechazoPrevio', ctx.rechazoPrevio ? 'S' : null],
    ['Encadenamiento', encadenament(ctx.company.nif, prev)],
    ['SistemaInformatico', sistemaInformatico(sys)],
    ['FechaHoraHusoGenRegistro', generatedAt],
    ['TipoHuella', '01'],
    ['Huella', hash],
  ];
  return `<sum1:RegistroAnulacion xmlns:sum1="${NS_SF}">\n${render(nodes, 'sum1', '  ')}</sum1:RegistroAnulacion>`;
}
