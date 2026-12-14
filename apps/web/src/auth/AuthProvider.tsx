import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { isDemo, live, supabase } from '../data';
import type { MemberRole, Session } from '../data/types';

/** Accions controlades per rol (reflecteixen les polítiques RLS i els permisos de l'API). */
export type Action = 'settings' | 'members' | 'write' | 'issue' | 'audit';

const PERMISSIONS: Record<MemberRole, Action[]> = {
  admin: ['settings', 'members', 'write', 'issue', 'audit'],
  billing: ['write', 'issue'],
  viewer: [],
};

export const ROLE_LABELS: Record<MemberRole, string> = {
  admin: 'Administrador',
  billing: 'Facturació',
  viewer: 'Consulta',
};

export interface NewCompany {
  nif: string; legalName: string; addressLine: string; postalCode: string; city: string; province?: string;
}

interface AuthContextValue {
  session: Session | null;
  /** Hi ha usuari autenticat però encara no pertany a cap empresa (cal donar-ne d'alta una). */
  needsCompany: boolean;
  loading: boolean;
  signInDemo: (role: MemberRole) => void;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<'signed_in' | 'confirm_email'>;
  createCompany: (c: NewCompany) => Promise<void>;
  signOut: () => void;
  can: (action: Action) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const KEY = 'vf-session';
const COMPANY_KEY = 'vf-company';

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [session, setSession] = useState<Session | null>(() => {
    if (!isDemo) return null;
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  });
  const [needsCompany, setNeedsCompany] = useState(false);
  const [loading, setLoading] = useState(!isDemo);

  /** Carrega l'usuari i la seva empresa des de l'API. */
  const loadMe = useCallback(async () => {
    if (!live) return;
    try {
      const me = await live.request<{ user: { id: string; email: string | null }; companies: { company_id: string; role: MemberRole }[] }>('GET', '/v1/me');
      const preferred = localStorage.getItem(COMPANY_KEY);
      const m = me.companies.find((c) => c.company_id === preferred) ?? me.companies[0];
      if (!m) { setNeedsCompany(true); setSession(null); return; }
      live.companyId = m.company_id;
      localStorage.setItem(COMPANY_KEY, m.company_id);
      setNeedsCompany(false);
      setSession({ userId: me.user.id, email: me.user.email ?? '', name: me.user.email ?? '', role: m.role, demo: false });
      void qc.invalidateQueries();
    } finally {
      setLoading(false);
    }
  }, [qc]);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getSession().then(({ data }) => (data.session ? loadMe() : setLoading(false)));
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') { setSession(null); setNeedsCompany(false); qc.clear(); }
    });
    return () => data.subscription.unsubscribe();
  }, [loadMe, qc]);

  const value: AuthContextValue = {
    session,
    needsCompany,
    loading,
    signInDemo(role) {
      const s: Session = {
        userId: `demo-${role}`,
        email: `${role}@estudidemo.exemple`,
        name: role === 'admin' ? 'Usuari de demostració' : ROLE_LABELS[role],
        role,
        demo: true,
      };
      sessionStorage.setItem(KEY, JSON.stringify(s));
      setSession(s);
    },
    async signIn(email, password) {
      const { error } = await supabase!.auth.signInWithPassword({ email, password });
      if (error) throw new Error(error.message === 'Invalid login credentials' ? 'Correu o contrasenya incorrectes' : error.message);
      await loadMe();
    },
    async signUp(email, password) {
      const { data, error } = await supabase!.auth.signUp({ email, password });
      if (error) throw new Error(error.message);
      if (!data.session) return 'confirm_email';
      await loadMe();
      return 'signed_in';
    },
    async createCompany(c) {
      await live!.request('POST', '/v1/companies', c);
      await loadMe();
    },
    signOut() {
      sessionStorage.removeItem(KEY);
      setSession(null);
      setNeedsCompany(false);
      if (supabase) void supabase.auth.signOut();
      qc.clear();
    },
    can: (action) => (session ? PERMISSIONS[session.role].includes(action) : false),
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth fora d\'AuthProvider');
  return ctx;
}
