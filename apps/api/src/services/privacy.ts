/**
 * Membres, registre d'activitat i drets RGPD dels clients.
 *
 * Anonimització: s'esborren les dades personals de la fitxa del client. Les factures emeses i els
 * registres de facturació conserven les dades del client (customer_snapshot, XML del registre)
 * perquè hi ha obligació legal de conservar-les (RGPD art. 17.3.b; Llei 58/2003, art. 66 i 70;
 * RD 1619/2012, art. 19). Els esborranys i pressupostos no emesos del client s'han d'esborrar abans.
 */
import type { AuditContext } from '../audit.js';
import { audit } from '../audit.js';
import type { Db } from '../db.js';
import { conflict, HttpError, notFound } from '../errors.js';
import { requireRole, type Role } from './membership.js';

export class PrivacyService {
  constructor(private readonly db: Db) {}

  // --- Membres ---------------------------------------------------------------
  async listMembers(ctx: AuditContext, companyId: string) {
    await requireRole(this.db, ctx.userId, companyId, ['admin']);
    return this.db.asService(async (tx) => (await tx.query('select * from app.member_emails($1)', [companyId])).rows);
  }

  /** Afegeix un usuari ja registrat (Supabase Auth) a l'empresa. */
  async addMember(ctx: AuditContext, companyId: string, email: string, role: Role) {
    await requireRole(this.db, ctx.userId, companyId, ['admin']);
    const user = await this.db.asService(async (tx) => (await tx.query<{ id: string | null }>(
      'select app.user_id_by_email($1) as id', [email])).rows[0]);
    if (!user?.id) throw new HttpError(404, 'not_found', 'No hi ha cap usuari registrat amb aquest correu. Primer s’ha de registrar.');
    return this.db.asUser(ctx.userId, async (tx) => {
      await tx.query('insert into public.company_members (company_id, user_id, role) values ($1, $2, $3)', [companyId, user.id, role]);
      await audit(tx, ctx, { companyId, action: 'member.add', entity: 'company_members', entityId: user.id, details: { role } });
      return { userId: user.id, role };
    });
  }

  async setRole(ctx: AuditContext, companyId: string, userId: string, role: Role) {
    await requireRole(this.db, ctx.userId, companyId, ['admin']);
    return this.db.asUser(ctx.userId, async (tx) => {
      const r = await tx.query<{ old: Role }>(
        `update public.company_members m set role = $3 from (select role as old from public.company_members where company_id = $1 and user_id = $2) o
          where m.company_id = $1 and m.user_id = $2 returning o.old`, [companyId, userId, role]);
      if (!r.rows[0]) throw notFound('Membre');
      await audit(tx, ctx, { companyId, action: 'member.role', entity: 'company_members', entityId: userId, details: { from: r.rows[0].old, to: role } });
      return { userId, role };
    });
  }

  async removeMember(ctx: AuditContext, companyId: string, userId: string) {
    await requireRole(this.db, ctx.userId, companyId, ['admin']);
    await this.db.asUser(ctx.userId, async (tx) => {
      const r = await tx.query('delete from public.company_members where company_id = $1 and user_id = $2', [companyId, userId]);
      if (!r.rowCount) throw notFound('Membre');
      await audit(tx, ctx, { companyId, action: 'member.remove', entity: 'company_members', entityId: userId });
    });
  }

  // --- Registre d'activitat ----------------------------------------------------
  async auditLog(ctx: AuditContext, companyId: string, q: { limit: number; before?: number | undefined; entity?: string | undefined; entityId?: string | undefined }) {
    await requireRole(this.db, ctx.userId, companyId, ['admin']);
    return this.db.asUser(ctx.userId, async (tx) => (await tx.query(
      `select id, created_at, user_id, action, entity, entity_id, details, ip, user_agent from public.audit_log
        where company_id = $1 and ($2::bigint is null or id < $2) and ($3::text is null or entity = $3) and ($4::uuid is null or entity_id = $4)
        order by id desc limit $5`, [companyId, q.before ?? null, q.entity ?? null, q.entityId ?? null, q.limit])).rows);
  }

  // --- RGPD ---------------------------------------------------------------------
  /** Dret d'accés i portabilitat (RGPD art. 15 i 20): totes les dades del client en JSON. */
  async exportCustomer(ctx: AuditContext, companyId: string, customerId: string) {
    await requireRole(this.db, ctx.userId, companyId, ['admin']);
    return this.db.asUser(ctx.userId, async (tx) => {
      const customer = (await tx.query('select * from public.customers where id = $1 and company_id = $2', [customerId, companyId])).rows[0];
      if (!customer) throw notFound('Client');
      const documents = (await tx.query(
        `select id, kind, status, number, issue_date::text, customer_snapshot, grand_total, withholding_total, currency
           from public.documents where customer_id = $1 and company_id = $2 order by issue_date nulls last, number`, [customerId, companyId])).rows;
      await audit(tx, ctx, { companyId, action: 'gdpr.export', entity: 'customers', entityId: customerId });
      return { exportedAt: new Date().toISOString(), customer, documents };
    });
  }

  /** Dret de supressió (RGPD art. 17) amb l'excepció de conservació legal de les factures. */
  async anonymizeCustomer(ctx: AuditContext, companyId: string, customerId: string) {
    await requireRole(this.db, ctx.userId, companyId, ['admin']);
    return this.db.asUser(ctx.userId, async (tx) => {
      const c = (await tx.query<{ anonymized_at: string | null }>(
        'select anonymized_at from public.customers where id = $1 and company_id = $2 for update', [customerId, companyId])).rows[0];
      if (!c) throw notFound('Client');
      if (c.anonymized_at) throw conflict('El client ja està anonimitzat');
      const drafts = (await tx.query<{ n: number }>(
        `select count(*)::int as n from public.documents where customer_id = $1 and company_id = $2 and status = 'draft'`, [customerId, companyId])).rows[0]!.n;
      if (drafts > 0) throw conflict(`El client té ${drafts} esborrany(s). Esborra’ls o emet-los abans d’anonimitzar-lo.`);
      const kept = (await tx.query<{ n: number }>(
        `select count(*)::int as n from public.documents where customer_id = $1 and company_id = $2 and status <> 'draft'`, [customerId, companyId])).rows[0]!.n;
      await tx.query(
        `update public.customers set legal_name = 'Client anonimitzat', trade_name = null, nif = null, id_country = null, id_type = null,
            id_number = null, address_line = null, postal_code = null, city = null, province = null, email = null, phone = null,
            notes = null, archived = true, anonymized_at = now()
          where id = $1 and company_id = $2`, [customerId, companyId]);
      await audit(tx, ctx, { companyId, action: 'gdpr.anonymize', entity: 'customers', entityId: customerId, details: { documentsKept: kept } });
      return { anonymized: true, documentsKept: kept };
    });
  }
}
