import { Building2, ShieldCheck } from 'lucide-react';
import { Navigate } from 'react-router';
import { ROLE_LABELS, useAuth } from '../auth/AuthProvider';
import { Button, Notice } from '../components/ui';
import type { MemberRole } from '../data/types';

const DESCRIPTIONS: Record<MemberRole, string> = {
  admin: 'Accés complet: configuració, usuaris, certificat i facturació.',
  billing: 'Crea i emet factures, gestiona clients i productes.',
  viewer: 'Només consulta, per exemple per a la gestoria.',
};

export function LoginPage() {
  const { session, signInDemo } = useAuth();
  if (session) return <Navigate to="/" replace />;
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-ink via-brand-900 to-ink px-4 py-10">
      <div className="w-full max-w-md rounded-2xl bg-white p-8 shadow-2xl">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-white"><Building2 size={22} /></div>
          <div>
            <h1 className="text-xl font-semibold text-ink">Factura</h1>
            <p className="flex items-center gap-1 text-xs text-slate-500"><ShieldCheck size={14} /> Preparat per a VERI*FACTU</p>
          </div>
        </div>
        <Notice tone="amber">
          Mode demostració: les dades són fictícies, es guarden només en aquest navegador i no s'envia res a l'AEAT.
          L'inici de sessió amb usuari i contrasenya s'activa quan es connecti Supabase.
        </Notice>
        <p className="mb-3 mt-6 text-sm font-medium text-slate-700">Entra amb un rol per provar-ne els permisos:</p>
        <div className="flex flex-col gap-2">
          {(['admin', 'billing', 'viewer'] as MemberRole[]).map((role) => (
            <Button key={role} variant={role === 'admin' ? 'primary' : 'secondary'} className="h-auto justify-start py-3 text-left" onClick={() => signInDemo(role)}>
              <span className="flex flex-col items-start">
                <span>{ROLE_LABELS[role]}</span>
                <span className={role === 'admin' ? 'text-xs font-normal text-brand-100' : 'text-xs font-normal text-slate-500'}>{DESCRIPTIONS[role]}</span>
              </span>
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}
