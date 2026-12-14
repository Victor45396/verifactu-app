import { DemoRepository } from './demo';
import type { Repository } from './repository';

/**
 * Fase 4: la interfície funciona amb el repositori de demostració.
 * A la fase 5 s'hi afegeix el repositori de Supabase + API, que es triarà quan hi hagi
 * VITE_SUPABASE_URL configurat.
 */
export const repo: Repository & { simulateSubmission?: () => Promise<void> } = new DemoRepository();
export const isDemo = true;
