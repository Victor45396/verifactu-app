import { z } from 'zod';

const amount = z.union([z.number().finite(), z.string().regex(/^-?\d+([.,]\d+)?$/)]).transform(String);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const lineSchema = z.object({
  productId: z.string().uuid().nullish(),
  description: z.string().max(500),
  quantity: amount,
  unitPrice: amount,
  discountPct: amount.optional(),
  taxType: z.enum(['01', '02', '03', '05']).optional(),
  taxRate: amount,
  surchargeRate: amount.optional(),
  operationQualification: z.enum(['S1', 'S2', 'N1', 'N2']).optional(),
  exemptionCause: z.enum(['E1', 'E2', 'E3', 'E4', 'E5', 'E6']).nullish(),
  regimeKey: z.string().regex(/^\d{2}$/).optional(),
});

export const draftSchema = z.object({
  kind: z.enum(['invoice', 'simplified', 'quote', 'delivery_note']),
  seriesId: z.string().uuid(),
  customerId: z.string().uuid().nullish(),
  issueDate: isoDate.nullish(),
  operationDate: isoDate.nullish(),
  dueDate: isoDate.nullish(),
  description: z.string().max(500).default(''),
  notes: z.string().max(5000).default(''),
  withholdingPct: amount.default('0'),
  replacesSimplified: z.boolean().default(false),
  lines: z.array(lineSchema).max(500),
});
export type DraftInput = z.infer<typeof draftSchema>;

export const draftUpdateSchema = draftSchema.omit({ kind: true });
export type DraftUpdate = z.infer<typeof draftUpdateSchema>;

export const issueSchema = z.object({ issueDate: isoDate.optional() }).default({});

export const cancelSchema = z.object({ reason: z.string().min(3).max(500) });

export const rectifySchema = z.object({
  type: z.enum(['S', 'I']),
  reasonCode: z.enum(['R1', 'R2', 'R3', 'R4']).default('R4'),
  reason: z.string().min(3).max(500),
  seriesId: z.string().uuid().optional(),
  lines: z.array(lineSchema).max(500).optional(),
});

export const convertSchema = z.object({
  target: z.enum(['invoice', 'delivery_note']),
  seriesId: z.string().uuid().optional(),
});

export const paymentSchema = z.object({
  paidOn: isoDate,
  amount: amount,
  method: z.enum(['transfer', 'card', 'cash', 'direct_debit', 'other']).default('transfer'),
  reference: z.string().max(200).optional(),
});

export const emailSchema = z.object({
  to: z.string().email(),
  cc: z.array(z.string().email()).max(5).optional(),
  subject: z.string().max(200).optional(),
  message: z.string().max(5000).optional(),
});

export const periodSchema = z.object({
  from: isoDate,
  to: isoDate,
});

export const vatReportSchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  quarter: z.coerce.number().int().min(1).max(4).optional(),
  format: z.enum(['json', 'xlsx']).default('json'),
});
