/**
 * Dades mestres i de configuració (clients, productes, tipus d'IVA, sèries, comptes, despeses, empresa).
 * Totes les operacions es fan com l'usuari (rol authenticated), de manera que RLS i els triggers
 * de la BD s'apliquen igualment. Les columnes es limiten a una llista blanca (esquema zod).
 */
import { z } from 'zod';
import type { AuditContext } from '../audit.js';
import { audit } from '../audit.js';
import type { Db, Tx } from '../db.js';
import { notFound } from '../errors.js';
import { requireRole, type Role } from './membership.js';

const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
export const toCamel = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).map(([k, v]) => [camel(k), v]));

const text = (max: number) => z.string().trim().max(max);
const optText = (max: number) => text(max).nullish().transform((v) => (v ? v : null));
const num = z.union([z.number().finite(), z.string().regex(/^-?\d+(\.\d+)?$/)]).transform(String);
const nif = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{9}$/, 'NIF no vàlid');

export interface ResourceDef {
  path: string;
  table: string;
  /** Camps que es poden crear (i modificar, si no hi ha `updateSchema`). */
  schema: z.ZodObject;
  updateSchema?: z.ZodObject;
  readRoles: Role[];
  writeRoles: Role[];
  order: string;
  /** Si el registre pot ser "per defecte", columna(es) que defineixen el grup on només n'hi pot haver un. */
  defaultScope?: string[];
}

const customer = z.object({
  nif: nif.nullish().or(z.literal('').transform(() => null)),
  idCountry: optText(2), idType: z.enum(['02', '03', '04', '05', '06', '07']).nullish(), idNumber: optText(20),
  legalName: text(120).min(1), tradeName: optText(120), addressLine: optText(200), postalCode: optText(10), city: optText(80),
  province: optText(80), countryCode: z.string().length(2).default('ES'), email: z.string().email().max(254).nullish().or(z.literal('').transform(() => null)),
  phone: optText(30), notes: optText(2000), archived: z.boolean().default(false),
});

const series = z.object({
  code: z.string().regex(/^[A-Z0-9]{1,10}$/), kind: z.enum(['invoice', 'simplified', 'rectifying', 'quote', 'delivery_note']),
  description: optText(200), nextNumber: z.number().int().min(1).default(1), resetYearly: z.boolean().default(true),
  isDefault: z.boolean().default(false), active: z.boolean().default(true),
});

export const RESOURCES: ResourceDef[] = [
  { path: 'customers', table: 'customers', schema: customer, readRoles: ['admin', 'billing', 'viewer'], writeRoles: ['admin', 'billing'], order: 'legal_name' },
  {
    path: 'products', table: 'products', readRoles: ['admin', 'billing', 'viewer'], writeRoles: ['admin', 'billing'], order: 'name',
    schema: z.object({
      reference: optText(50), name: text(200).min(1), description: optText(2000), unitPrice: num, taxRateId: z.string().uuid().nullish(),
      discountPct: num.default('0'), isService: z.boolean().default(false), active: z.boolean().default(true),
    }),
  },
  {
    path: 'tax-rates', table: 'tax_rates', readRoles: ['admin', 'billing', 'viewer'], writeRoles: ['admin'], order: 'rate desc, name', defaultScope: [],
    schema: z.object({
      name: text(60).min(1), taxType: z.enum(['01', '02', '03', '05']).default('01'), rate: num, surchargeRate: num.default('0'),
      operationQualification: z.enum(['S1', 'S2', 'N1', 'N2']).default('S1'), exemptionCause: z.enum(['E1', 'E2', 'E3', 'E4', 'E5', 'E6']).nullish(),
      isDefault: z.boolean().default(false), active: z.boolean().default(true),
    }),
  },
  {
    path: 'series', table: 'invoice_series', readRoles: ['admin', 'billing', 'viewer'], writeRoles: ['admin'], order: 'kind, code', defaultScope: ['kind'],
    schema: series,
    // Un cop creada, el codi, el tipus i el comptador no es toquen (numeració correlativa, RD 1619/2012 art. 6)
    updateSchema: series.pick({ description: true, resetYearly: true, isDefault: true, active: true }),
  },
  {
    path: 'bank-accounts', table: 'bank_accounts', readRoles: ['admin', 'billing', 'viewer'], writeRoles: ['admin'], order: 'label', defaultScope: [],
    schema: z.object({
      label: text(60).min(1), iban: z.string().transform((s) => s.replace(/\s+/g, '').toUpperCase()).pipe(z.string().regex(/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/, 'IBAN no vàlid')),
      bic: optText(11), isDefault: z.boolean().default(false),
    }),
  },
  {
    path: 'expenses', table: 'expenses', readRoles: ['admin', 'billing', 'viewer'], writeRoles: ['admin', 'billing'], order: 'issue_date desc',
    schema: z.object({
      supplierName: text(120).min(1), supplierNif: optText(20), invoiceNumber: optText(60), issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      category: optText(60), baseTotal: num, taxTotal: num, grandTotal: num, deductible: z.boolean().default(true), notes: optText(2000),
    }),
  },
];

export const companySchema = z.object({
  legalName: text(120).min(1), tradeName: optText(120), addressLine: text(200).min(1), postalCode: text(10).min(1), city: text(80).min(1),
  province: optText(80), countryCode: z.string().length(2).default('ES'), email: z.string().email().nullish().or(z.literal('').transform(() => null)),
  phone: optText(30), website: optText(200), vatRegimeKey: z.string().regex(/^\d{2}$/).default('01'),
  isSii: z.boolean().default(false), isForal: z.boolean().default(false),
});
export const newCompanySchema = companySchema.extend({ nif });

const COMPANY_COLS = 'id, nif, legal_name, trade_name, address_line, postal_code, city, province, country_code, email, phone, website, vat_regime_key, is_sii, is_foral, aeat_env';

export class ResourceService {
  constructor(private readonly db: Db) {}

  async list(ctx: AuditContext, companyId: string, def: ResourceDef) {
    await requireRole(this.db, ctx.userId, companyId, def.readRoles);
    return this.db.asUser(ctx.userId, async (tx) =>
      (await tx.query(`select * from public.${def.table} where company_id = $1 order by ${def.order}`, [companyId])).rows.map(toCamel));
  }

  async create(ctx: AuditContext, companyId: string, def: ResourceDef, body: unknown) {
    await requireRole(this.db, ctx.userId, companyId, def.writeRoles);
    const data = def.schema.parse(body) as Record<string, unknown>;
    return this.db.asUser(ctx.userId, async (tx) => {
      await this.clearDefault(tx, companyId, def, data, null);
      const cols = Object.keys(data);
      const { rows } = await tx.query(
        `insert into public.${def.table} (company_id, ${cols.map(snake).join(', ')}) values ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')}) returning *`,
        [companyId, ...cols.map((c) => data[c])]);
      await audit(tx, ctx, { companyId, action: `${def.path}.create`, entity: def.table, entityId: rows[0].id });
      return toCamel(rows[0]);
    });
  }

  async update(ctx: AuditContext, companyId: string, def: ResourceDef, id: string, body: unknown) {
    await requireRole(this.db, ctx.userId, companyId, def.writeRoles);
    const data = (def.updateSchema ?? def.schema).parse(body) as Record<string, unknown>;
    return this.db.asUser(ctx.userId, async (tx) => {
      const current = (await tx.query(`select * from public.${def.table} where id = $1 and company_id = $2 for update`, [id, companyId])).rows[0];
      if (!current) throw notFound();
      await this.clearDefault(tx, companyId, def, { ...toCamel(current), ...data }, id);
      const cols = Object.keys(data);
      const { rows } = await tx.query(
        `update public.${def.table} set ${cols.map((c, i) => `${snake(c)} = $${i + 3}`).join(', ')} where id = $1 and company_id = $2 returning *`,
        [id, companyId, ...cols.map((c) => data[c])]);
      await audit(tx, ctx, { companyId, action: `${def.path}.update`, entity: def.table, entityId: id });
      return toCamel(rows[0]);
    });
  }

  /** Només un element per defecte per grup: es desmarca l'anterior a la mateixa transacció. */
  private async clearDefault(tx: Tx, companyId: string, def: ResourceDef, data: Record<string, unknown>, exceptId: string | null) {
    if (!def.defaultScope || data.isDefault !== true) return;
    const scope = def.defaultScope.map((c, i) => ` and ${snake(c)} = $${i + 3}`).join('');
    await tx.query(`update public.${def.table} set is_default = false where company_id = $1 and is_default and id is distinct from $2${scope}`,
      [companyId, exceptId, ...def.defaultScope.map((c) => data[c])]);
  }

  // --- Empresa --------------------------------------------------------------------
  async getCompany(ctx: AuditContext, companyId: string) {
    await requireRole(this.db, ctx.userId, companyId, ['admin', 'billing', 'viewer']);
    return this.db.asUser(ctx.userId, async (tx) => toCamel((await tx.query(`select ${COMPANY_COLS} from public.companies where id = $1`, [companyId])).rows[0]));
  }

  async updateCompany(ctx: AuditContext, companyId: string, body: unknown) {
    await requireRole(this.db, ctx.userId, companyId, ['admin']);
    const data = companySchema.parse(body) as Record<string, unknown>;
    const cols = Object.keys(data);
    return this.db.asUser(ctx.userId, async (tx) => {
      const { rows } = await tx.query(
        `update public.companies set ${cols.map((c, i) => `${snake(c)} = $${i + 2}`).join(', ')} where id = $1 returning ${COMPANY_COLS}`,
        [companyId, ...cols.map((c) => data[c])]);
      await audit(tx, ctx, { companyId, action: 'company.update', entity: 'companies', entityId: companyId });
      return toCamel(rows[0]);
    });
  }

  /**
   * Alta d'una empresa nova: l'usuari en queda administrador i es creen les sèries i els tipus d'IVA
   * habituals (Llei 37/1992, art. 90 i 91: 21 %, 10 %, 4 % i 0 %). L'entorn de l'AEAT és sempre el de proves.
   */
  async createCompany(ctx: AuditContext, body: unknown) {
    const data = newCompanySchema.parse(body) as Record<string, unknown>;
    const cols = Object.keys(data);
    return this.db.asService(async (tx) => {
      const { rows } = await tx.query(
        `insert into public.companies (${cols.map(snake).join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning ${COMPANY_COLS}`,
        cols.map((c) => data[c]));
      const id = rows[0].id as string;
      await tx.query(`insert into public.company_members (company_id, user_id, role) values ($1, $2, 'admin')`, [id, ctx.userId]);
      await tx.query(
        `insert into public.invoice_series (company_id, code, kind, description, is_default) values
           ($1, 'F', 'invoice', 'Factures', true), ($1, 'T', 'simplified', 'Factures simplificades', true),
           ($1, 'R', 'rectifying', 'Factures rectificatives', true), ($1, 'P', 'quote', 'Pressupostos', true),
           ($1, 'A', 'delivery_note', 'Albarans', true)`, [id]);
      await tx.query(
        `insert into public.tax_rates (company_id, name, rate, is_default) values
           ($1, 'IVA general 21 %', 21, true), ($1, 'IVA reduït 10 %', 10, false), ($1, 'IVA superreduït 4 %', 4, false)`, [id]);
      await tx.query(
        `insert into public.tax_rates (company_id, name, rate, operation_qualification, exemption_cause) values ($1, 'Exempt (art. 20 LIVA)', 0, 'S1', 'E1')`, [id]);
      await audit(tx, ctx, { companyId: id, action: 'company.create', entity: 'companies', entityId: id });
      return toCamel(rows[0]);
    });
  }
}
