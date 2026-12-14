import { buildApp } from './app.js';
import { supabaseVerifier } from './auth.js';
import { loadConfig } from './config.js';
import { Db } from './db.js';
import { UnavailableRecordGenerator } from './ports/record-generator.js';
import { createMailer } from './services/mailer.js';

const config = loadConfig();
const app = buildApp({
  db: Db.fromUrl(config.DATABASE_URL),
  verifier: supabaseVerifier({ secret: config.SUPABASE_JWT_SECRET, jwksUrl: config.SUPABASE_JWKS_URL, audience: config.JWT_AUDIENCE, issuer: config.JWT_ISSUER }),
  // El generador real de registres VERI*FACTU s'hi connecta a la fase 6.
  records: new UnavailableRecordGenerator(),
  mailer: createMailer({ smtpUrl: config.SMTP_URL, from: config.MAIL_FROM }),
  corsOrigin: config.CORS_ORIGIN,
  logger: true,
});
await app.listen({ port: config.PORT, host: config.HOST });
