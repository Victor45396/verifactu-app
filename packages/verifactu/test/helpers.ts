import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { computeTotals, type LineInput } from '@verifactu/billing';
import type { AltaContext, SystemInfo } from '../src/index.js';
import { NS_LR, NS_SF } from '../src/index.js';

export const XSD_DIR = resolve(import.meta.dirname, '../xsd');

export const system: SystemInfo = {
  producerName: 'Productor de Prova SL', producerNif: 'B12345674', name: 'VerifactuApp', id: 'VA',
  version: '0.6.0', installationNumber: 'INST-0001', onlyVerifactu: true, multiOt: true, multipleOt: false,
};

export function altaCtx(over: Partial<AltaContext['document']> = {}, lines: LineInput[] = [
  { description: 'Servei', quantity: 1, unitPrice: 100, taxRate: 21 },
], extra: Partial<AltaContext> = {}): AltaContext {
  return {
    company: { id: 'c', nif: '89890001K', legalName: 'Empresa de Prova SL', aeatEnv: 'test' },
    document: { id: 'd', kind: 'invoice', number: 'F-2026-00001', issueDate: '2026-12-13', operationDate: null, invoiceType: 'F1', description: 'Serveis professionals', ...over },
    customer: { nif: '12345678Z', idCountry: null, idType: null, idNumber: null, legalName: 'Client SA' },
    totals: computeTotals(lines),
    rectification: null,
    ...extra,
  };
}

/** Embolcalla registres en RegFactuSistemaFacturacion i els valida amb l'XSD oficial (xmllint). */
export function validateAgainstXsd(records: string[]): { ok: boolean; output: string } {
  const body = records.map((r) => `<sfLR:RegistroFactura>${r.replace(/ xmlns:sum1="[^"]+"/, '')}</sfLR:RegistroFactura>`).join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<sfLR:RegFactuSistemaFacturacion xmlns:sfLR="${NS_LR}" xmlns:sum1="${NS_SF}">
<sfLR:Cabecera><sum1:ObligadoEmision><sum1:NombreRazon>Empresa de Prova SL</sum1:NombreRazon><sum1:NIF>89890001K</sum1:NIF></sum1:ObligadoEmision></sfLR:Cabecera>
${body}
</sfLR:RegFactuSistemaFacturacion>`;
  const dir = mkdtempSync(join(tmpdir(), 'vf-'));
  const file = join(dir, 'doc.xml');
  writeFileSync(file, xml);
  try {
    const out = execFileSync('xmllint', ['--noout', '--nonet', '--schema', join(XSD_DIR, 'SuministroLR.xsd'), file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, output: out };
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string };
    return { ok: false, output: `${err.stderr ?? ''}${err.stdout ?? ''}\n${xml}` };
  }
}
