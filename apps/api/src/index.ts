export { buildApp, type AppDeps } from './app.js';
export { supabaseVerifier, type TokenVerifier, type AuthUser } from './auth.js';
export { Db, type Tx } from './db.js';
export * from './ports/record-generator.js';
export { createMailer, type Mailer } from './services/mailer.js';
