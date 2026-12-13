import type { Db } from '../db.js';
import { forbidden } from '../errors.js';

export type Role = 'admin' | 'billing' | 'viewer';

/** Comprova que l'usuari és membre de l'empresa amb algun dels rols indicats. Retorna el rol. */
export async function requireRole(db: Db, userId: string, companyId: string, roles: Role[]): Promise<Role> {
  if (!/^[0-9a-f-]{36}$/i.test(companyId)) throw forbidden();
  const { rows } = await db.pool.query<{ role: Role }>(
    'select role from public.company_members where company_id = $1 and user_id = $2', [companyId, userId]);
  const role = rows[0]?.role;
  if (!role || !roles.includes(role)) throw forbidden();
  return role;
}
