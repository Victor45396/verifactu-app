import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { DemoRepository } from './demo';
import { LiveRepository } from './live';
import type { Repository } from './repository';

/**
 * Amb VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY i VITE_API_URL configurats, l'aplicació treballa amb
 * dades reals (Supabase Auth + API). Sense, arrenca en mode demostració amb dades locals.
 */
const env = import.meta.env;
const url = env.VITE_SUPABASE_URL as string | undefined;
const anonKey = env.VITE_SUPABASE_ANON_KEY as string | undefined;
const apiUrl = (env.VITE_API_URL as string | undefined)?.replace(/\/$/, '');

export const supabase: SupabaseClient | null = url && anonKey && apiUrl ? createClient(url, anonKey) : null;
export const live: LiveRepository | null = supabase && apiUrl
  ? new LiveRepository({ apiUrl, getToken: async () => (await supabase.auth.getSession()).data.session?.access_token ?? null })
  : null;
export const isDemo = live === null;
export const repo: Repository & { simulateSubmission?: () => Promise<void>; cancelDocument(id: string, reason?: string): Promise<import('./types').Document> } =
  live ?? new DemoRepository();
