import pg from 'pg';
import { z } from 'zod';
import { companiesWithPending, sendPending } from './sender.js';

const env = z.object({
  DATABASE_URL: z.string().url(),
  CERT_MASTER_KEY: z.string().min(40),
  POLL_SECONDS: z.coerce.number().int().min(5).default(30),
  // L'entorn de producció de l'AEAT queda bloquejat fins a la fase 9.
  AEAT_ALLOW_PROD: z.enum(['true', 'false']).default('false'),
}).parse(process.env);

const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 4 });
let stopping = false;
const log = (msg: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));

async function tick(): Promise<void> {
  for (const companyId of await companiesWithPending(pool)) {
    if (stopping) return;
    try {
      const r = await sendPending({ pool, masterKey: env.CERT_MASTER_KEY, allowProd: env.AEAT_ALLOW_PROD === 'true' }, companyId);
      if (r.status !== 'idle' && r.status !== 'waiting') log('aeat', { companyId, ...r });
    } catch (e) {
      log('error', { companyId, error: (e as Error).message });
    }
  }
}

process.on('SIGTERM', () => { stopping = true; });
process.on('SIGINT', () => { stopping = true; });
log('worker iniciat', { pollSeconds: env.POLL_SECONDS });
while (!stopping) {
  await tick();
  for (let i = 0; i < env.POLL_SECONDS && !stopping; i++) await new Promise((r) => setTimeout(r, 1000));
}
await pool.end();
log('worker aturat');
