import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().url(),
  PORT: z.coerce.number().int().positive().default(8787),
  HOST: z.string().default('0.0.0.0'),
  /** Secret JWT de Supabase (claus HS256 heretades). */
  SUPABASE_JWT_SECRET: z.string().min(32).optional(),
  /** JWKS de Supabase (claus asimètriques): https://<projecte>.supabase.co/auth/v1/.well-known/jwks.json */
  SUPABASE_JWKS_URL: z.string().url().optional(),
  JWT_AUDIENCE: z.string().default('authenticated'),
  JWT_ISSUER: z.string().optional(),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  /** smtp://usuari:contrasenya@servidor:587. Sense valor, els correus no s'envien (es desen en JSON). */
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default('Facturació <no-reply@localhost>'),
}).refine((c) => c.SUPABASE_JWT_SECRET || c.SUPABASE_JWKS_URL, {
  message: 'Cal SUPABASE_JWT_SECRET o SUPABASE_JWKS_URL',
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return schema.parse(env);
}
