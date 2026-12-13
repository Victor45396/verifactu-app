/**
 * Enviament de registres a l'AEAT per a una empresa (un NIF emissor).
 *
 * Regles (Veri-Factu_Descripcion_SWeb, control de flux):
 *  - Màxim 1.000 registres per enviament.
 *  - Entre enviaments s'espera el TiempoEsperaEnvio de l'última resposta (60 s inicialment),
 *    llevat que ja hi hagi 1.000 registres pendents.
 *  - Sense resposta (xarxa, HTTP, SOAP Fault): els registres continuen pendents i es reintenta
 *    amb espera creixent (1, 2, 4… minuts, màxim 1 hora).
 * Els registres s'envien en ordre de cadena i cada resposta es desa sense modificar res anterior.
 */
import {
  DEFAULT_WAIT_SECONDS, MAX_RECORDS_PER_SUBMISSION, parseResponse, postSoap, regFactuEnvelope, TransportError, unseal,
  VERIFACTU_ENDPOINTS, type ParsedResponse, type ResponseLine,
} from '@verifactu/aeat-client';
import type pg from 'pg';

export interface SenderDeps {
  pool: pg.Pool;
  masterKey: string;
  now?: () => Date;
  /** Permet l'entorn de producció de l'AEAT. Desactivat fins a la fase 9. */
  allowProd?: boolean;
  /** Proves: substitueix l'URL de l'AEAT i la CA del servidor. */
  endpointOverride?: string;
  ca?: string;
  timeoutMs?: number;
}

export type SendOutcome =
  | { status: 'idle' }
  | { status: 'busy' }
  | { status: 'skipped'; reason: 'no_certificate' | 'prod_disabled' | 'verifactu_disabled' }
  | { status: 'waiting'; until: Date; reason: 'flow_control' | 'backoff' }
  | { status: 'sent'; submissionId: string; records: number; state: string; waitSeconds: number }
  | { status: 'failed'; submissionId: string; records: number; error: string };

interface PendingRecord { id: string; record_type: 'alta' | 'anulacion'; invoice_number: string; subsanacion: boolean; xml: string }

export function backoffSeconds(consecutiveFailures: number): number {
  return Math.min(60 * 2 ** Math.max(0, consecutiveFailures - 1), 3600);
}

export async function sendPending(deps: SenderDeps, companyId: string): Promise<SendOutcome> {
  const now = () => deps.now?.() ?? new Date();
  const client = await deps.pool.connect();
  let lockKey: string | null = null;
  try {
    await client.query('set role service_role');
    const company = (await client.query<{ nif: string; legal_name: string; aeat_env: 'test' | 'prod'; verifactu_enabled: boolean }>(
      'select nif, legal_name, aeat_env, verifactu_enabled from public.companies where id = $1', [companyId])).rows[0];
    if (!company) throw new Error(`Empresa ${companyId} inexistent`);
    if (!company.verifactu_enabled) return { status: 'skipped', reason: 'verifactu_disabled' };
    if (company.aeat_env === 'prod' && !deps.allowProd) return { status: 'skipped', reason: 'prod_disabled' };

    // Un sol enviament simultani per NIF (en tots els processos del worker).
    const key = `aeat:${company.nif}`;
    if (!(await client.query<{ ok: boolean }>('select pg_try_advisory_lock(hashtextextended($1, 1)) as ok', [key])).rows[0]!.ok) return { status: 'busy' };
    lockKey = key;

    const pending = (await client.query<PendingRecord>(
      `select r.id, r.record_type, r.invoice_number, r.subsanacion, r.xml from public.verifactu_records r
        where r.issuer_nif = $1 and r.environment = $2
          and not exists (select 1 from public.verifactu_record_responses x where x.record_id = r.id)
        order by r.chain_seq limit $3`, [company.nif, company.aeat_env, MAX_RECORDS_PER_SUBMISSION])).rows;
    if (pending.length === 0) return { status: 'idle' };

    // Control de flux i reintents a partir de l'historial d'enviaments.
    const history = (await client.query<{ sent_at: Date; finished_at: Date; wait_seconds: number | null; global_state: string | null }>(
      `select sent_at, finished_at, wait_seconds, global_state from public.verifactu_submissions
        where issuer_nif = $1 and environment = $2 order by sent_at desc limit 12`, [company.nif, company.aeat_env])).rows;
    const last = history[0];
    if (last) {
      let failures = 0;
      for (const h of history) { if (h.global_state === null) failures += 1; else break; }
      if (failures > 0) {
        const until = new Date(last.sent_at.getTime() + backoffSeconds(failures) * 1000);
        if (now() < until) return { status: 'waiting', until, reason: 'backoff' };
      } else if (pending.length < MAX_RECORDS_PER_SUBMISSION) {
        const until = new Date(last.sent_at.getTime() + (last.wait_seconds ?? DEFAULT_WAIT_SECONDS) * 1000);
        if (now() < until) return { status: 'waiting', until, reason: 'flow_control' };
      }
    }

    const cert = (await client.query<{ pkcs12_ciphertext: Buffer; password_ciphertext: Buffer; is_seal: boolean }>(
      `select pkcs12_ciphertext, password_ciphertext, is_seal from public.company_certificates
        where company_id = $1 and revoked_at is null and (valid_to is null or valid_to > now()) limit 1`, [companyId])).rows[0];
    if (!cert) return { status: 'skipped', reason: 'no_certificate' };

    const envelope = regFactuEnvelope({ issuer: { name: company.legal_name, nif: company.nif }, records: pending.map((p) => p.xml) });
    const endpoint = deps.endpointOverride ?? VERIFACTU_ENDPOINTS[company.aeat_env][cert.is_seal ? 'seal' : 'personal'];
    const sentAt = now();
    let httpStatus: number | null = null;
    let body: string | null = null;
    let parsed: ParsedResponse | null = null;
    let error: string | null = null;
    try {
      const r = await postSoap({
        endpoint, pfx: unseal(cert.pkcs12_ciphertext, deps.masterKey), passphrase: unseal(cert.password_ciphertext, deps.masterKey).toString('utf8'),
        ...(deps.ca ? { ca: deps.ca } : {}), timeoutMs: deps.timeoutMs ?? 120_000,
      }, envelope);
      httpStatus = r.httpStatus;
      body = r.body;
      try { parsed = parseResponse(r.body); } catch (e) { error = `HTTP ${r.httpStatus}: resposta no interpretable (${(e as Error).message})`; }
    } catch (e) {
      error = e instanceof TransportError ? e.message : `Error inesperat: ${(e as Error).message}`;
    }

    await client.query('begin');
    try {
      const fault = parsed?.kind === 'fault' ? parsed : null;
      const resp = parsed?.kind === 'response' ? parsed : null;
      const sub = (await client.query<{ id: string }>(
        `insert into public.verifactu_submissions (company_id, issuer_nif, environment, record_count, sent_at, request_xml, response_xml,
           http_status, global_state, csv, wait_seconds, fault_code, fault_message, transport_error)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,
        [companyId, company.nif, company.aeat_env, pending.length, sentAt, envelope, body, httpStatus, resp?.state ?? null, resp?.csv ?? null,
         resp?.waitSeconds ?? null, fault?.code ?? null, fault?.message ?? null, resp ? null : (error ?? (fault ? `SOAP Fault: ${fault.message}` : 'Sense resposta'))],
      )).rows[0]!.id;
      if (resp) await saveLines(client, sub, pending, resp.lines);
      await client.query('commit');
      if (resp) return { status: 'sent', submissionId: sub, records: pending.length, state: resp.state, waitSeconds: resp.waitSeconds };
      return { status: 'failed', submissionId: sub, records: pending.length, error: error ?? `SOAP Fault: ${fault?.message}` };
    } catch (e) {
      await client.query('rollback');
      throw e;
    }
  } finally {
    if (lockKey) await client.query('select pg_advisory_unlock(hashtextextended($1, 1))', [lockKey]).catch(() => undefined);
    await client.query('reset role').catch(() => undefined);
    client.release();
  }
}

/** Associa cada línia de resposta al seu registre i en desa l'estat. */
async function saveLines(client: pg.PoolClient, submissionId: string, pending: PendingRecord[], lines: ResponseLine[]): Promise<void> {
  const used = new Set<number>();
  for (const [i, rec] of pending.entries()) {
    const op = rec.record_type === 'alta' ? 'Alta' : 'Anulacion';
    // L'AEAT respon en el mateix ordre; si no, s'aparella per número, operació i esmena.
    let idx = lines[i] && lines[i]!.invoiceNumber === rec.invoice_number && lines[i]!.operation === op && !used.has(i) ? i : -1;
    if (idx < 0) idx = lines.findIndex((l, j) => !used.has(j) && l.invoiceNumber === rec.invoice_number && l.operation === op && l.subsanacion === rec.subsanacion);
    if (idx < 0) continue; // sense línia: el registre continua pendent i es tornarà a enviar
    used.add(idx);
    const l = lines[idx]!;
    let state = l.state;
    let code = l.errorCode;
    let desc = l.errorDescription;
    if (l.duplicate) {
      // Rebutjat per duplicat: l'AEAT ja el té. Es desa l'estat que hi consta.
      state = l.duplicate.state === 'AceptadaConErrores' ? 'AceptadoConErrores' : 'Correcto';
      desc = `Ja registrat a l'AEAT (${l.duplicate.state}). ${l.errorDescription ?? ''}`.trim();
      code = l.errorCode;
    }
    await client.query(
      `insert into public.verifactu_record_responses (record_id, submission_id, state, error_code, error_description) values ($1,$2,$3,$4,$5)`,
      [rec.id, submissionId, state, code, desc]);
  }
}

/** Empreses amb registres pendents d'enviar. */
export async function companiesWithPending(pool: pg.Pool): Promise<string[]> {
  const { rows } = await pool.query<{ company_id: string }>(
    `select distinct r.company_id from public.verifactu_records r
      where not exists (select 1 from public.verifactu_record_responses x where x.record_id = r.id)`);
  return rows.map((r) => r.company_id);
}
