import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { z, ZodError } from 'zod';
import type { AuditContext } from './audit.js';
import { audit } from './audit.js';
import type { AuthUser, TokenVerifier } from './auth.js';
import type { Db } from './db.js';
import { fromDbError, HttpError, notFound } from './errors.js';
import type { RecordGenerator } from './ports/record-generator.js';
import {
  cancelSchema, convertSchema, draftSchema, draftUpdateSchema, emailSchema, issueSchema, paymentSchema, periodSchema, rectifySchema, vatReportSchema,
} from './schemas.js';
import { DocumentService, loadDocument, loadLines } from './services/documents.js';
import type { Mailer } from './services/mailer.js';
import { requireRole } from './services/membership.js';
import { PrivacyService } from './services/privacy.js';
import { RESOURCES, ResourceService, toCamel } from './services/resources.js';
import { RateLimiter, type RateLimitOptions } from './rate-limit.js';
import { renderDocumentPdf, type PdfExtras } from './services/pdf.js';
import { verifyChain } from '@verifactu/verifactu';
import { VerifactuService } from './services/verifactu.js';
import { documentsWorkbook, quarterRange, vatReport, vatWorkbook } from './services/reports.js';

export interface AppDeps {
  db: Db;
  verifier: TokenVerifier;
  records: RecordGenerator;
  mailer: Mailer;
  /** Afegeix el QR i la llegenda al PDF (motor VERI*FACTU, fase 6). */
  pdfExtras?: (companyId: string, documentId: string) => Promise<Pick<PdfExtras, 'qr'>>;
  /** Clau mestra (base64, 32 bytes) per xifrar els certificats electrònics. */
  certMasterKey?: string | undefined;
  corsOrigin?: string;
  logger?: boolean;
  /** Límit de peticions per usuari (per defecte 600/minut). false el desactiva. */
  rateLimit?: RateLimitOptions | false;
  /** Intents d'autenticació fallits per IP abans de bloquejar-la (per defecte 100/minut). */
  authFailLimit?: RateLimitOptions;
}

declare module 'fastify' {
  interface FastifyRequest { user: AuthUser }
}

const params = z.object({ companyId: z.string().uuid(), id: z.string().uuid().optional() });
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: 1_048_576, trustProxy: true });
  const docs = new DocumentService({ db: deps.db, records: deps.records });
  const vf = new VerifactuService({ db: deps.db, records: deps.records, masterKey: deps.certMasterKey });
  const privacy = new PrivacyService(deps.db);
  const resources = new ResourceService(deps.db);
  const userLimiter = deps.rateLimit === false ? null : new RateLimiter(deps.rateLimit ?? { max: 600, windowMs: 60_000 });
  const authFails = new RateLimiter(deps.authFailLimit ?? { max: 100, windowMs: 60_000 });
  const tooMany = (s: number) => new HttpError(429, 'too_many_requests', `Massa peticions. Torna-ho a provar d’aquí a ${s} s.`, { retryAfter: s });

  app.decorateRequest('user', null as unknown as AuthUser);

  // Capçaleres de seguretat bàsiques i CORS estricte
  app.addHook('onSend', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cache-Control', 'no-store');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    reply.header('Cross-Origin-Resource-Policy', 'same-site');
    reply.removeHeader('X-Powered-By');
    const origin = req.headers.origin;
    if (origin && deps.corsOrigin && origin === deps.corsOrigin) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Vary', 'Origin');
    }
  });
  app.options('/*', async (req, reply) => {
    if (req.headers.origin === deps.corsOrigin) {
      reply.header('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE');
      reply.header('Access-Control-Allow-Headers', 'authorization,content-type');
      reply.header('Access-Control-Max-Age', '600');
    }
    return reply.code(204).send();
  });

  app.addHook('onRequest', async (req) => {
    if (req.method === 'OPTIONS' || req.url === '/health') return;
    const h = req.headers.authorization;
    const ipBlocked = authFails.blocked(req.ip);
    if (ipBlocked) throw tooMany(ipBlocked);
    try {
      if (!h?.startsWith('Bearer ')) throw new HttpError(401, 'unauthorized', 'Cal iniciar sessió');
      req.user = await deps.verifier.verify(h.slice(7));
    } catch (e) {
      authFails.hit(req.ip);
      throw e;
    }
    const wait = userLimiter?.hit(req.user.id) ?? 0;
    if (wait) throw tooMany(wait);
  });

  // Primera barrera de permisos, abans de validar res: cal ser membre de l'empresa, i per escriure,
  // administrador o facturació. Cada servei torna a comprovar el rol exacte que necessita.
  app.addHook('preHandler', async (req) => {
    const companyId = (req.params as { companyId?: string } | undefined)?.companyId;
    if (companyId === undefined) return;
    await requireRole(deps.db, req.user.id, companyId, req.method === 'GET' ? ['admin', 'billing', 'viewer'] : ['admin', 'billing']);
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: 'bad_request', message: 'Dades no vàlides', details: err.issues });
    }
    const http = err instanceof HttpError ? err : fromDbError(err);
    if (http?.status === 429) reply.header('Retry-After', String((http.details as { retryAfter: number }).retryAfter));
    if (http) return reply.code(http.status).send({ error: http.code, message: http.message, ...(http.details ? { details: http.details } : {}) });
    const e = err as { statusCode?: number; message?: string };
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: 'bad_request', message: e.message });
    req.log.error(err);
    return reply.code(500).send({ error: 'internal', message: 'Error intern' });
  });

  const ctx = (req: FastifyRequest): AuditContext => ({ userId: req.user.id, ip: req.ip, userAgent: req.headers['user-agent'] });
  const p = (req: FastifyRequest) => params.parse(req.params) as { companyId: string; id: string };

  app.get('/health', async () => ({ ok: true }));

  app.get('/v1/me', async (req) => {
    const { rows } = await deps.db.pool.query(
      `select m.company_id, m.role, c.legal_name, c.nif from public.company_members m join public.companies c on c.id = m.company_id where m.user_id = $1`, [req.user.id]);
    return { user: req.user, companies: rows };
  });

  // --- Documents -----------------------------------------------------------
  app.post('/v1/companies/:companyId/documents', async (req, reply) => {
    const { companyId } = p(req);
    const id = await docs.createDraft(ctx(req), companyId, draftSchema.parse(req.body));
    return reply.code(201).send({ id });
  });

  app.put('/v1/companies/:companyId/documents/:id', async (req) => {
    const { companyId, id } = p(req);
    await docs.updateDraft(ctx(req), companyId, id, draftUpdateSchema.parse(req.body));
    return { id };
  });

  app.delete('/v1/companies/:companyId/documents/:id', async (req, reply) => {
    const { companyId, id } = p(req);
    await docs.deleteDraft(ctx(req), companyId, id);
    return reply.code(204).send();
  });

  app.get('/v1/companies/:companyId/documents/:id', async (req) => {
    const { companyId, id } = p(req);
    await requireRole(deps.db, req.user.id, companyId, ['admin', 'billing', 'viewer']);
    return deps.db.asUser(req.user.id, async (tx) => ({ document: await loadDocument(tx, companyId, id), lines: await loadLines(tx, id) }));
  });

  app.post('/v1/companies/:companyId/documents/:id/issue', async (req) => {
    const { companyId, id } = p(req);
    return docs.issue(ctx(req), companyId, id, issueSchema.parse(req.body ?? {}));
  });

  app.post('/v1/companies/:companyId/documents/:id/cancel', async (req) => {
    const { companyId, id } = p(req);
    return docs.cancel(ctx(req), companyId, id, cancelSchema.parse(req.body).reason);
  });

  app.post('/v1/companies/:companyId/documents/:id/rectify', async (req, reply) => {
    const { companyId, id } = p(req);
    const newId = await docs.rectify(ctx(req), companyId, id, rectifySchema.parse(req.body));
    return reply.code(201).send({ id: newId });
  });

  app.post('/v1/companies/:companyId/documents/:id/convert', async (req, reply) => {
    const { companyId, id } = p(req);
    const b = convertSchema.parse(req.body);
    const newId = await docs.convert(ctx(req), companyId, id, b.target, b.seriesId);
    return reply.code(201).send({ id: newId });
  });

  app.post('/v1/companies/:companyId/documents/:id/payments', async (req, reply) => {
    const { companyId, id } = p(req);
    const payId = await docs.addPayment(ctx(req), companyId, id, paymentSchema.parse(req.body));
    return reply.code(201).send({ id: payId });
  });

  const pdfFor = async (userId: string, companyId: string, id: string) => {
    const { doc, lines, extras } = await deps.db.asUser(userId, async (tx) => {
      const doc = await loadDocument(tx, companyId, id);
      const lines = await loadLines(tx, id);
      const extras: PdfExtras = {};
      if (doc.rectified_document_id) {
        const r = await loadDocument(tx, companyId, doc.rectified_document_id);
        extras.rectifiedNumber = r.number; extras.rectifiedDate = r.issue_date;
      }
      const bank = (await tx.query<{ iban: string }>('select iban from public.bank_accounts where company_id = $1 order by is_default desc limit 1', [companyId])).rows[0];
      if (bank) extras.bank = bank;
      if (!doc.issuer_snapshot) {
        const c = (await tx.query('select nif, legal_name, trade_name, address_line, postal_code, city from public.companies where id = $1', [companyId])).rows[0];
        doc.issuer_snapshot = c;
      }
      return { doc, lines, extras };
    });
    if (deps.pdfExtras && doc.status !== 'draft') Object.assign(extras, await deps.pdfExtras(companyId, id));
    return { doc, bytes: await renderDocumentPdf(doc, lines, extras) };
  };

  app.get('/v1/companies/:companyId/documents/:id/pdf', async (req, reply) => {
    const { companyId, id } = p(req);
    await requireRole(deps.db, req.user.id, companyId, ['admin', 'billing', 'viewer']);
    const { doc, bytes } = await pdfFor(req.user.id, companyId, id);
    return reply.type('application/pdf')
      .header('Content-Disposition', `inline; filename="${(doc.number ?? 'esborrany').replace(/[^A-Za-z0-9-]/g, '_')}.pdf"`)
      .send(Buffer.from(bytes));
  });

  app.post('/v1/companies/:companyId/documents/:id/email', async (req) => {
    const { companyId, id } = p(req);
    await requireRole(deps.db, req.user.id, companyId, ['admin', 'billing']);
    const body = emailSchema.parse(req.body);
    const { doc, bytes } = await pdfFor(req.user.id, companyId, id);
    if (doc.status === 'draft') throw new HttpError(409, 'conflict', 'No es pot enviar un esborrany');
    const issuer = doc.issuer_snapshot ?? {};
    const name = String(issuer.trade_name || issuer.legal_name || '');
    const info = await deps.mailer.send({
      to: body.to, cc: body.cc,
      subject: body.subject ?? `${name}: document ${doc.number}`,
      text: body.message ?? `Bon dia,\n\nUs adjuntem el document ${doc.number}.\n\nSalutacions,\n${name}`,
      attachments: [{ filename: `${doc.number}.pdf`, content: Buffer.from(bytes), contentType: 'application/pdf' }],
    });
    await deps.db.asUser(req.user.id, async (tx) => {
      await tx.query('update public.documents set emailed_at = now() where id = $1 and company_id = $2', [id, companyId]);
      await audit(tx, ctx(req), { companyId, action: 'document.email', entity: 'documents', entityId: id, details: { to: body.to, messageId: info.messageId } });
    });
    return { sent: true, messageId: info.messageId };
  });

  // --- VERI*FACTU: registres, historial i integritat -----------------------
  app.get('/v1/companies/:companyId/verifactu/records', async (req) => {
    const { companyId } = p(req);
    await requireRole(deps.db, req.user.id, companyId, ['admin', 'billing', 'viewer']);
    const q = z.object({ documentId: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(500).default(100), before: z.coerce.number().int().optional() }).parse(req.query);
    return deps.db.asUser(req.user.id, async (tx) => {
      const { rows } = await tx.query(
        `select r.id, r.chain_seq, r.record_type, r.document_id, r.invoice_number, r.invoice_date::text, r.invoice_type, r.tax_total, r.grand_total,
                r.previous_hash, r.hash, r.generated_at_text, r.subsanacion, r.environment, r.qr_url, r.created_at,
                s.state, s.error_code, s.error_description, s.received_at
           from public.verifactu_records r left join public.verifactu_record_status s on s.record_id = r.id
          where r.company_id = $1 and ($2::uuid is null or r.document_id = $2) and ($3::bigint is null or r.chain_seq < $3)
          order by r.chain_seq desc limit $4`, [companyId, q.documentId ?? null, q.before ?? null, q.limit]);
      return { records: rows };
    });
  });

  app.get('/v1/companies/:companyId/verifactu/records/:id', async (req) => {
    const { companyId, id } = p(req);
    await requireRole(deps.db, req.user.id, companyId, ['admin', 'billing', 'viewer']);
    return deps.db.asUser(req.user.id, async (tx) => {
      const r = (await tx.query('select * from public.verifactu_records where id = $1 and company_id = $2', [id, companyId])).rows[0];
      if (!r) throw notFound('Registre');
      const responses = (await tx.query('select * from public.verifactu_record_responses where record_id = $1 order by received_at', [id])).rows;
      return { record: r, responses };
    });
  });

  app.get('/v1/companies/:companyId/verifactu/integrity', async (req) => {
    const { companyId } = p(req);
    await requireRole(deps.db, req.user.id, companyId, ['admin', 'billing', 'viewer']);
    return deps.db.asUser(req.user.id, async (tx) => {
      const { rows } = await tx.query<{ id: string; chain_seq: string; hash: string; previous_hash: string | null; hash_input: string; xml: string }>(
        `select r.id, r.chain_seq, r.hash, r.previous_hash, r.hash_input, r.xml from public.verifactu_records r
           join public.companies c on c.id = r.company_id and c.nif = r.issuer_nif where r.company_id = $1 order by r.chain_seq`, [companyId]);
      return verifyChain(rows.map((r) => ({ id: r.id, chainSeq: Number(r.chain_seq), hash: r.hash, previousHash: r.previous_hash, hashInput: r.hash_input, xml: r.xml })));
    });
  });

  app.post('/v1/companies/:companyId/verifactu/records/:id/correct', async (req, reply) => {
    const { companyId, id } = p(req);
    return reply.code(201).send(await vf.correct(ctx(req), companyId, id));
  });

  app.get('/v1/companies/:companyId/verifactu/submissions', async (req) => {
    const { companyId } = p(req);
    await requireRole(deps.db, req.user.id, companyId, ['admin', 'billing', 'viewer']);
    return deps.db.asUser(req.user.id, async (tx) => ({
      submissions: (await tx.query(
        `select id, environment, record_count, sent_at, finished_at, http_status, global_state, csv, wait_seconds, fault_code, fault_message, transport_error
           from public.verifactu_submissions where company_id = $1 order by sent_at desc limit 100`, [companyId])).rows,
    }));
  });

  // --- Certificat electrònic (només administradors) ------------------------
  app.get('/v1/companies/:companyId/certificate', async (req) => {
    const { companyId } = p(req);
    await requireRole(deps.db, req.user.id, companyId, ['admin']);
    return deps.db.asUser(req.user.id, async (tx) => ({
      certificate: (await tx.query(
        `select id, label, subject_cn, holder_nif, serial_number, valid_from, valid_to, created_at from public.company_certificates
          where company_id = $1 and revoked_at is null`, [companyId])).rows[0] ?? null,
    }));
  });

  app.put('/v1/companies/:companyId/certificate', { bodyLimit: 200_000 }, async (req) => {
    const { companyId } = p(req);
    const body = z.object({ pfxBase64: z.string().min(100).max(100_000), password: z.string().max(200), isSeal: z.boolean().default(false), label: z.string().max(100).optional() }).parse(req.body);
    return vf.uploadCertificate(ctx(req), companyId, body);
  });

  app.delete('/v1/companies/:companyId/certificate', async (req, reply) => {
    const { companyId } = p(req);
    await vf.revokeCertificate(ctx(req), companyId);
    return reply.code(204).send();
  });

  // --- Informes i exportacions --------------------------------------------
  app.get('/v1/companies/:companyId/exports/documents.xlsx', async (req, reply) => {
    const { companyId } = p(req);
    await requireRole(deps.db, req.user.id, companyId, ['admin', 'billing', 'viewer']);
    const { from, to } = periodSchema.parse(req.query);
    const buf = await deps.db.asUser(req.user.id, (tx) => documentsWorkbook(tx, companyId, from, to));
    return reply.type(XLSX).header('Content-Disposition', `attachment; filename="documents_${from}_${to}.xlsx"`).send(buf);
  });

  app.get('/v1/companies/:companyId/reports/vat', async (req, reply) => {
    const { companyId } = p(req);
    await requireRole(deps.db, req.user.id, companyId, ['admin', 'billing', 'viewer']);
    const q = vatReportSchema.parse(req.query);
    const { from, to } = quarterRange(q.year, q.quarter);
    const report = await deps.db.asUser(req.user.id, (tx) => vatReport(tx, companyId, from, to));
    if (q.format === 'xlsx') {
      return reply.type(XLSX).header('Content-Disposition', `attachment; filename="iva_${q.year}${q.quarter ? `_T${q.quarter}` : ''}.xlsx"`).send(await vatWorkbook(report));
    }
    return report;
  });

  // --- Empresa i dades mestres ----------------------------------------------
  app.post('/v1/companies', async (req, reply) => reply.code(201).send(await resources.createCompany(ctx(req), req.body)));
  app.get('/v1/companies/:companyId', async (req) => resources.getCompany(ctx(req), p(req).companyId));
  app.put('/v1/companies/:companyId', async (req) => resources.updateCompany(ctx(req), p(req).companyId, req.body));
  for (const def of RESOURCES) {
    app.get(`/v1/companies/:companyId/${def.path}`, async (req) => ({ items: await resources.list(ctx(req), p(req).companyId, def) }));
    app.post(`/v1/companies/:companyId/${def.path}`, async (req, reply) => reply.code(201).send(await resources.create(ctx(req), p(req).companyId, def, req.body)));
    app.put(`/v1/companies/:companyId/${def.path}/:id`, async (req) => {
      const { companyId, id } = p(req);
      return resources.update(ctx(req), companyId, def, id, req.body);
    });
  }

  // Llistat de documents (amb línies) i de cobraments
  app.get('/v1/companies/:companyId/documents', async (req) => {
    const { companyId } = p(req);
    const q = z.object({ kinds: z.string().regex(/^[a-z_,]+$/).optional(), limit: z.coerce.number().int().min(1).max(2000).default(1000) }).parse(req.query);
    const kinds = q.kinds ? q.kinds.split(',') : null;
    return deps.db.asUser(req.user.id, async (tx) => {
      const { rows } = await tx.query(
        `select d.*, d.issue_date::text as issue_date, d.operation_date::text as operation_date, d.due_date::text as due_date,
                coalesce((select json_agg(l order by l.position) from public.document_lines l where l.document_id = d.id), '[]') as lines
           from public.documents d where d.company_id = $1 and ($2::text[] is null or d.kind::text = any($2))
          order by d.created_at desc limit $3`, [companyId, kinds, q.limit]);
      return { items: rows.map(toCamel) };
    });
  });

  app.get('/v1/companies/:companyId/payments', async (req) => {
    const { companyId } = p(req);
    const q = z.object({ documentId: z.string().uuid().optional() }).parse(req.query);
    return deps.db.asUser(req.user.id, async (tx) => ({
      items: (await tx.query(
        `select id, document_id, paid_on::text as paid_on, amount, method, reference, created_at from public.payments
          where company_id = $1 and ($2::uuid is null or document_id = $2) order by paid_on desc, created_at desc`, [companyId, q.documentId ?? null])).rows.map(toCamel),
    }));
  });

  // --- Membres i permisos (només administradors) ---------------------------
  const roleSchema = z.enum(['admin', 'billing', 'viewer']);
  const memberParams = z.object({ companyId: z.string().uuid(), userId: z.string().uuid() });

  app.get('/v1/companies/:companyId/members', async (req) => ({ members: await privacy.listMembers(ctx(req), p(req).companyId) }));

  app.post('/v1/companies/:companyId/members', async (req, reply) => {
    const b = z.object({ email: z.string().email().max(254), role: roleSchema }).parse(req.body);
    return reply.code(201).send(await privacy.addMember(ctx(req), p(req).companyId, b.email, b.role));
  });

  app.put('/v1/companies/:companyId/members/:userId', async (req) => {
    const { companyId, userId } = memberParams.parse(req.params);
    return privacy.setRole(ctx(req), companyId, userId, z.object({ role: roleSchema }).parse(req.body).role);
  });

  app.delete('/v1/companies/:companyId/members/:userId', async (req, reply) => {
    const { companyId, userId } = memberParams.parse(req.params);
    await privacy.removeMember(ctx(req), companyId, userId);
    return reply.code(204).send();
  });

  // --- Registre d'activitat (només administradors) -------------------------
  app.get('/v1/companies/:companyId/audit', async (req) => {
    const q = z.object({
      limit: z.coerce.number().int().min(1).max(500).default(100), before: z.coerce.number().int().positive().optional(),
      entity: z.string().max(50).optional(), entityId: z.string().uuid().optional(),
    }).parse(req.query);
    return { entries: await privacy.auditLog(ctx(req), p(req).companyId, q) };
  });

  // --- RGPD: accés/portabilitat i supressió de dades de clients --------------
  app.get('/v1/companies/:companyId/customers/:id/export', async (req, reply) => {
    const { companyId, id } = p(req);
    const data = await privacy.exportCustomer(ctx(req), companyId, id);
    return reply.header('Content-Disposition', `attachment; filename="client_${id}.json"`).send(data);
  });

  app.post('/v1/companies/:companyId/customers/:id/anonymize', async (req) => {
    const { companyId, id } = p(req);
    return privacy.anonymizeCustomer(ctx(req), companyId, id);
  });

  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not_found', message: notFound('Ruta').message }));

  return app;
}
