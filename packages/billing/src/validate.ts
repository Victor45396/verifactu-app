/**
 * Validacions legals abans d'expedir un document.
 * Cada regla indica el precepte que la fonamenta. Les marcades "política de l'aplicació"
 * no són obligacions legals literals sinó decisions per garantir que el registre VERI*FACTU
 * es pugui generar i que l'AEAT no el rebutgi.
 */
import { computeTotals } from './calculate.js';
import { addDays, isIsoDate, todayMadrid } from './dates.js';
import { isFiscalKind } from './invoice-type.js';
import { d } from './money.js';
import { isValidNif, normalizeNif } from './nif.js';
import type { DocumentInput, DocumentTotals, ValidationIssue } from './types.js';

/** Tipus d'IVA vigents a la península i Balears (art. 90 i 91 LIVA). El 5 % va ser transitori. */
const KNOWN_VAT_RATES = ['0', '4', '5', '10', '21'];
/** Límit de NombreRazon a l'XSD (TextMax120Type). */
const NAME_MAX = 120;
/** ImporteSgn12.2Type de l'XSD: fins a 12 xifres enteres. */
const AMOUNT_MAX = d('999999999999.99');

export interface ValidateOptions {
  today?: string;
}

export interface ValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
  totals: DocumentTotals | null;
}

export function validateDocument(doc: DocumentInput, opts: ValidateOptions = {}): ValidationResult {
  const issues: ValidationIssue[] = [];
  const err = (code: string, field: string, message: string, legalBasis?: string) =>
    issues.push({ code, severity: 'error', field, message, ...(legalBasis ? { legalBasis } : {}) });
  const warn = (code: string, field: string, message: string, legalBasis?: string) =>
    issues.push({ code, severity: 'warning', field, message, ...(legalBasis ? { legalBasis } : {}) });

  const fiscal = isFiscalKind(doc.kind);
  const today = opts.today ?? todayMadrid();

  // --- Dates -------------------------------------------------------------
  if (!isIsoDate(doc.issueDate)) {
    err('B001', 'issueDate', 'La data d’expedició no és vàlida.', 'RD 1619/2012, art. 6.1.b');
  } else if (fiscal && doc.issueDate > today) {
    err('B002', 'issueDate', 'No es pot expedir una factura amb data futura.', 'Política de l’aplicació: el registre de facturació es genera en el moment de l’expedició');
  }
  if (doc.operationDate != null && doc.operationDate !== '' && !isIsoDate(doc.operationDate)) {
    err('B003', 'operationDate', 'La data de l’operació no és vàlida.', 'RD 1619/2012, art. 6.1');
  }
  if (doc.dueDate) {
    if (!isIsoDate(doc.dueDate)) err('B004', 'dueDate', 'La data de venciment no és vàlida.');
    else if (isIsoDate(doc.issueDate)) {
      if (doc.dueDate < doc.issueDate) err('B005', 'dueDate', 'El venciment no pot ser anterior a la data d’expedició.');
      else if (doc.dueDate > addDays(doc.issueDate, 60)) warn('B006', 'dueDate', 'El termini de pagament supera els 60 dies permesos entre empreses.', 'Llei 3/2004, art. 4');
    }
  }

  // --- Emissor -----------------------------------------------------------
  if (fiscal) {
    const nif = doc.issuer.nif ? normalizeNif(doc.issuer.nif) : '';
    if (!nif || !isValidNif(nif)) err('B010', 'issuer.nif', 'El NIF de l’emissor no és vàlid.', 'RD 1619/2012, art. 6.1.d');
    if (!doc.issuer.legalName?.trim()) err('B011', 'issuer.legalName', 'Falta la raó social de l’emissor.', 'RD 1619/2012, art. 6.1.c');
    else if (doc.issuer.legalName.length > NAME_MAX) err('B012', 'issuer.legalName', `La raó social no pot superar ${NAME_MAX} caràcters.`, 'XSD VERI*FACTU, NombreRazon');
    if (doc.kind !== 'simplified' && !doc.issuer.addressLine?.trim()) {
      err('B013', 'issuer.addressLine', 'Falta el domicili de l’emissor.', 'RD 1619/2012, art. 6.1.e');
    }
  }

  // --- Destinatari -------------------------------------------------------
  const c = doc.customer;
  const needsCustomer = doc.kind === 'invoice' || (doc.kind === 'rectifying' && doc.rectification?.rectified.kind !== 'simplified');
  if (needsCustomer) {
    if (!c) {
      err('B020', 'customer', 'Una factura completa ha d’identificar el destinatari.', 'RD 1619/2012, art. 6.1.c i 6.1.d');
    } else {
      if (!c.legalName?.trim()) err('B021', 'customer.legalName', 'Falta el nom o la raó social del destinatari.', 'RD 1619/2012, art. 6.1.c');
      else if (c.legalName.length > NAME_MAX) err('B022', 'customer.legalName', `El nom del destinatari no pot superar ${NAME_MAX} caràcters.`, 'XSD VERI*FACTU, NombreRazon');
      const hasNif = !!c.nif?.trim();
      const hasOther = !!(c.idCountry && c.idType && c.idNumber);
      if (!hasNif && !hasOther) {
        err('B023', 'customer.nif', 'Falta el NIF o la identificació estrangera del destinatari.', 'RD 1619/2012, art. 6.1.d');
      } else if (hasNif && !isValidNif(c.nif!)) {
        err('B024', 'customer.nif', 'El NIF del destinatari no és vàlid.', 'RD 1619/2012, art. 6.1.d');
      }
      if (!c.addressLine?.trim()) warn('B025', 'customer.addressLine', 'Falta el domicili del destinatari; és obligatori si és empresari o professional.', 'RD 1619/2012, art. 6.1.e');
    }
  } else if (c?.nif && !isValidNif(c.nif)) {
    err('B024', 'customer.nif', 'El NIF del destinatari no és vàlid.', 'RD 1619/2012, art. 6.1.d');
  }

  // --- Línies ------------------------------------------------------------
  if (doc.lines.length === 0) err('B030', 'lines', 'El document ha de tenir com a mínim una línia.', 'RD 1619/2012, art. 6.1.f');
  doc.lines.forEach((l, i) => {
    const f = `lines.${i}`;
    if (!l.description?.trim()) err('B031', `${f}.description`, `La línia ${i + 1} no té descripció.`, 'RD 1619/2012, art. 6.1.f');
    let q, disc, rate, sRate;
    try {
      q = d(l.quantity); d(l.unitPrice); disc = d(l.discountPct ?? 0); rate = d(l.taxRate); sRate = d(l.surchargeRate ?? 0);
    } catch {
      err('B032', f, `La línia ${i + 1} té un import no numèric.`);
      return;
    }
    if (q.isZero()) err('B033', `${f}.quantity`, `La quantitat de la línia ${i + 1} no pot ser zero.`);
    if (disc.lt(0) || disc.gt(100)) err('B034', `${f}.discountPct`, `El descompte de la línia ${i + 1} ha d’estar entre 0 i 100.`);
    if (rate.lt(0) || rate.gte(100) || sRate.lt(0) || sRate.gte(100)) err('B035', `${f}.taxRate`, `El tipus de la línia ${i + 1} no és vàlid.`);
    const noTax = !!l.exemptionCause || ['N1', 'N2', 'S2'].includes(l.operationQualification ?? 'S1');
    if (noTax && (!rate.isZero() || !sRate.isZero())) {
      err('B036', `${f}.taxRate`, `La línia ${i + 1} és exempta, no subjecta o amb inversió del subjecte passiu i no pot tenir quota.`, 'RD 1619/2012, art. 6.1');
    }
    if (!sRate.isZero() && ((l.taxType ?? '01') !== '01' || (l.operationQualification ?? 'S1') !== 'S1')) {
      err('B037', `${f}.surchargeRate`, `El recàrrec d’equivalència només s’aplica a operacions subjectes a IVA.`, 'LIVA, títol IX, capítol VII (recàrrec d’equivalència)');
    }
    if (!noTax && (l.taxType ?? '01') === '01' && !KNOWN_VAT_RATES.includes(rate.toString())) {
      warn('B038', `${f}.taxRate`, `El tipus d’IVA ${rate.toString()} % no és cap dels tipus vigents.`, 'LIVA, art. 90 i 91');
    }
    if (l.regimeKey != null && !/^\d{2}$/.test(l.regimeKey)) err('B039', `${f}.regimeKey`, 'La clau de règim ha de tenir dues xifres.', 'XSD VERI*FACTU, llista L8A');
  });

  const wPct = (() => { try { return d(doc.withholdingPct ?? 0); } catch { return null; } })();
  if (!wPct || wPct.lt(0) || wPct.gt(100)) err('B040', 'withholdingPct', 'El percentatge de retenció ha d’estar entre 0 i 100.');
  if (doc.kind === 'simplified' && wPct && !wPct.isZero()) {
    warn('B041', 'withholdingPct', 'Les retencions s’apliquen a factures completes a empresaris o professionals.');
  }

  if (issues.some((i) => i.code === 'B032' || i.code === 'B040')) {
    return { ok: false, issues, totals: null };
  }

  const totals = computeTotals(doc.lines, (wPct ?? d(0)).toString());

  // --- Imports -------------------------------------------------------------
  if (d(totals.invoiceTotal).abs().gt(AMOUNT_MAX)) err('B050', 'lines', 'L’import supera el màxim admès per l’AEAT.', 'XSD VERI*FACTU, ImporteSgn12.2Type');
  if ((doc.kind === 'invoice' || doc.kind === 'simplified') && d(totals.invoiceTotal).lt(0)) {
    err('B051', 'lines', 'Una factura ordinària no pot tenir import negatiu: cal una factura rectificativa.', 'RD 1619/2012, art. 15');
  }

  if (doc.kind === 'simplified') {
    const limit = doc.simplifiedRaisedLimit ? d(3000) : d(400);
    if (d(totals.invoiceTotal).gt(limit)) {
      err('B060', 'lines', `Una factura simplificada no pot superar ${limit.toString()} € (IVA inclòs).`, 'RD 1619/2012, art. 4.1');
    }
  }

  // --- Sèrie -------------------------------------------------------------
  if (fiscal && doc.seriesKind && doc.seriesKind !== doc.kind) {
    err('B070', 'seriesId', 'La sèrie no correspon al tipus de document.', doc.kind === 'rectifying' ? 'RD 1619/2012, art. 6.1.a (sèrie específica per a rectificatives)' : 'RD 1619/2012, art. 6.1.a');
  }

  // --- Rectificatives -----------------------------------------------------
  if (doc.kind === 'rectifying') {
    const r = doc.rectification;
    if (!r) {
      err('B080', 'rectification', 'Cal indicar la factura rectificada.', 'RD 1619/2012, art. 15');
    } else {
      if (!r.reason?.trim()) err('B081', 'rectification.reason', 'Cal indicar el motiu de la rectificació.', 'RD 1619/2012, art. 15');
      if (!r.invoiceType.startsWith('R')) err('B082', 'rectification.invoiceType', 'El tipus de factura ha de ser R1 a R5.', 'XSD VERI*FACTU, llista L2');
      if (r.rectified.kind === 'simplified' && r.invoiceType !== 'R5') err('B083', 'rectification.invoiceType', 'La rectificació d’una simplificada és de tipus R5.', 'XSD VERI*FACTU, llista L2');
      if (r.rectified.kind !== 'simplified' && r.invoiceType === 'R5') err('B083', 'rectification.invoiceType', 'R5 només s’aplica a factures simplificades.', 'XSD VERI*FACTU, llista L2');
      if (isIsoDate(doc.issueDate) && r.rectified.issueDate > doc.issueDate) {
        err('B084', 'issueDate', 'La rectificativa no pot ser anterior a la factura rectificada.');
      }
      if (r.type === 'S' && d(totals.invoiceTotal).lt(0)) {
        err('B085', 'lines', 'En una rectificació per substitució les línies són els imports correctes i no poden sumar negatiu.', 'RD 1619/2012, art. 15');
      }
    }
  }

  return { ok: !issues.some((i) => i.severity === 'error'), issues, totals };
}
