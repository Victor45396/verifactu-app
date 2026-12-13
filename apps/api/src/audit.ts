import type { Tx } from './db.js';

export interface AuditContext {
  userId: string;
  ip?: string | undefined;
  userAgent?: string | undefined;
}

/**
 * Afegeix una entrada al registre d'activitat (taula append-only). Els usuaris no hi poden
 * escriure directament (RLS), així que, dins d'una transacció d'usuari, l'API canvia
 * temporalment a service_role per inserir-la i després torna al rol de l'usuari.
 */
export async function audit(tx: Tx, ctx: AuditContext, e: { companyId: string; action: string; entity: string; entityId?: string | null; details?: unknown }): Promise<void> {
  const role = (await tx.query<{ r: string }>('select current_user as r')).rows[0]!.r;
  if (role !== 'service_role') await tx.query('set local role service_role');
  await tx.query(
    `insert into public.audit_log (company_id, user_id, action, entity, entity_id, details, ip, user_agent)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [e.companyId, ctx.userId, e.action, e.entity, e.entityId ?? null, e.details === undefined ? null : JSON.stringify(e.details), ctx.ip ?? null, ctx.userAgent?.slice(0, 300) ?? null],
  );
  if (role === 'authenticated') await tx.query('set local role authenticated');
}
