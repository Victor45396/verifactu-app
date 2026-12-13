/**
 * Verificació d'integritat d'una cadena de registres: cada empremta es recalcula a partir de la
 * cadena d'entrada desada, i cada registre ha d'apuntar a l'empremta de l'anterior. Detecta
 * qualsevol alteració o forat (RD 1007/2023, art. 8: integritat i traçabilitat).
 */
import { sha256Hex } from './hash.js';

export interface ChainRecord {
  id: string;
  chainSeq: number;
  hash: string;
  previousHash: string | null;
  hashInput: string;
  xml: string;
}

export interface ChainIssue {
  recordId: string;
  chainSeq: number;
  problem: 'hash_mismatch' | 'broken_link' | 'sequence_gap' | 'xml_hash_mismatch';
}

export function verifyChain(records: ChainRecord[]): { ok: boolean; checked: number; issues: ChainIssue[] } {
  const sorted = [...records].sort((a, b) => a.chainSeq - b.chainSeq);
  const issues: ChainIssue[] = [];
  let prev: ChainRecord | null = null;
  for (const r of sorted) {
    if (sha256Hex(r.hashInput) !== r.hash) issues.push({ recordId: r.id, chainSeq: r.chainSeq, problem: 'hash_mismatch' });
    const m = /<sum1:Huella>([0-9A-F]{64})<\/sum1:Huella>\s*<\/sum1:Registro(?:Alta|Anulacion)>$/.exec(r.xml.trim());
    if (!m || m[1] !== r.hash) issues.push({ recordId: r.id, chainSeq: r.chainSeq, problem: 'xml_hash_mismatch' });
    const expectedSeq = prev ? prev.chainSeq + 1 : 1;
    if (r.chainSeq !== expectedSeq) issues.push({ recordId: r.id, chainSeq: r.chainSeq, problem: 'sequence_gap' });
    if ((prev?.hash ?? null) !== r.previousHash) issues.push({ recordId: r.id, chainSeq: r.chainSeq, problem: 'broken_link' });
    prev = r;
  }
  return { ok: issues.length === 0, checked: sorted.length, issues };
}
