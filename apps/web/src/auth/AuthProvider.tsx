import { createContext, useContext, useState, type ReactNode } from 'react';
import type { MemberRole, Session } from '../data/types';

/** Accions controlades per rol (reflecteixen les polítiques RLS de supabase/migrations/…_rls.sql). */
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

interface AuthContextValue {
  session: Session | null;
  signInDemo: (role: MemberRole) => void;
  signOut: () => void;
  can: (action: Action) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const KEY = 'vf-session';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(() => {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  });

  const value: AuthContextValue = {
    session,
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
    signOut() {
      sessionStorage.removeItem(KEY);
      setSession(null);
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
