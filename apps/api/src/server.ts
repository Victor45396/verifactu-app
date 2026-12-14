import { buildApp } from './app.js';
import { supabaseVerifier } from './auth.js';
import { loadConfig } from './config.js';
import { Db } from './db.js';
import { PgRecordGenerator } from '@verifactu/verifactu';
import { type RecordGenerator, UnavailableRecordGenerator } from './ports/record-generator.js';
import { createMailer } from './services/mailer.js';
import { qrExtras } from './services/qr-extras.js';

const config = loadConfig();
const db = Db.fromUrl(config.DATABASE_URL);

// Sense identitat del productor i número d'instal·lació no es poden generar registres vàlids.
const records: RecordGenerator = config.VF_PRODUCER_NAME && config.VF_PRODUCER_NIF && config.VF_INSTALLATION_NUMBER
  ? new PgRecordGenerator({ system: {
      producerName: config.VF_PRODUCER_NAME, producerNif: config.VF_PRODUCER_NIF, name: config.VF_SYSTEM_NAME,
      id: config.VF_SYSTEM_ID, version: config.VF_SYSTEM_VERSION, installationNumber: config.VF_INSTALLATION_NUMBER,
      onlyVerifactu: true, multiOt: config.VF_MULTI_OT === 'S', multipleOt: false,
    } })
  : new UnavailableRecordGenerator();

const app = buildApp({
  db,
  verifier: supabaseVerifier({ secret: config.SUPABASE_JWT_SECRET, jwksUrl: config.SUPABASE_JWKS_URL, audience: config.JWT_AUDIENCE, issuer: config.JWT_ISSUER }),
  records,
  pdfExtras: (companyId, documentId) => qrExtras(db, companyId, documentId),
  mailer: createMailer({ smtpUrl: config.SMTP_URL, from: config.MAIL_FROM }),
  corsOrigin: config.CORS_ORIGIN,
  certMasterKey: config.CERT_MASTER_KEY,
  logger: true,
});
await app.listen({ port: config.PORT, host: config.HOST });
