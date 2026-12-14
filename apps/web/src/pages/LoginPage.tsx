import { Building2, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Navigate } from 'react-router';
import { ROLE_LABELS, useAuth } from '../auth/AuthProvider';
import { Button, Field, Input, Notice } from '../components/ui';
import { isDemo } from '../data';
import type { MemberRole } from '../data/types';
import { isValidNif } from '../lib/nif';

const DESCRIPTIONS: Record<MemberRole, string> = {
  admin: 'Accés complet: configuració, usuaris, certificat i facturació.',
  billing: 'Crea i emet factures, gestiona clients i productes.',
  viewer: 'Només consulta, per exemple per a la gestoria.',
};

function Shell({ children }: { children: ReactNode }) {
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
        {children}
      </div>
    </div>
  );
}

export function LoginPage() {
  const { session, needsCompany } = useAuth();
  if (session) return <Navigate to="/" replace />;
  if (needsCompany) return <Shell><CompanyOnboarding /></Shell>;
  return <Shell>{isDemo ? <DemoLogin /> : <PasswordLogin />}</Shell>;
}

function PasswordLogin() {
  const { signIn, signUp } = useAuth();
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null); setInfo(null); setBusy(true);
    try {
      if (mode === 'in') await signIn(email, password);
      else if ((await signUp(email, password)) === 'confirm_email') setInfo('T’hem enviat un correu per confirmar el compte. Després, entra amb la contrasenya.');
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <h2 className="text-base font-semibold text-ink">{mode === 'in' ? 'Inicia la sessió' : 'Crea un compte'}</h2>
      {error && <Notice tone="red">{error}</Notice>}
      {info && <Notice tone="green">{info}</Notice>}
      <Field label="Correu electrònic">{(id) => <Input id={id} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
      <Field label="Contrasenya" hint={mode === 'up' ? 'Mínim 12 caràcters.' : undefined}>
        {(id) => <Input id={id} type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} required minLength={mode === 'up' ? 12 : 1} value={password} onChange={(e) => setPassword(e.target.value)} />}
      </Field>
      <Button type="submit" variant="primary" disabled={busy}>{mode === 'in' ? 'Entra' : 'Crea el compte'}</Button>
      <button type="button" className="text-sm text-brand-700 hover:underline" onClick={() => setMode(mode === 'in' ? 'up' : 'in')}>
        {mode === 'in' ? 'No tens compte? Crea’n un' : 'Ja tens compte? Entra'}
      </button>
    </form>
  );
}

function CompanyOnboarding() {
  const { createCompany, signOut } = useAuth();
  const [f, setF] = useState({ nif: '', legalName: '', addressLine: '', postalCode: '', city: '', province: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const nifOk = isValidNif(f.nif.trim().toUpperCase());
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null); setBusy(true);
    try { await createCompany({ ...f, nif: f.nif.trim().toUpperCase() }); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <h2 className="text-base font-semibold text-ink">Dades de la teva empresa</h2>
      <p className="text-sm text-slate-600">Seran les dades de l’emissor a les factures. En quedaràs administrador i podràs convidar altres persones.</p>
      {error && <Notice tone="red">{error}</Notice>}
      <Field label="NIF" error={f.nif && !nifOk ? 'NIF no vàlid' : undefined}>{(id) => <Input id={id} required value={f.nif} onChange={set('nif')} />}</Field>
      <Field label="Nom o raó social">{(id) => <Input id={id} required maxLength={120} value={f.legalName} onChange={set('legalName')} />}</Field>
      <Field label="Adreça">{(id) => <Input id={id} required value={f.addressLine} onChange={set('addressLine')} />}</Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Codi postal">{(id) => <Input id={id} required value={f.postalCode} onChange={set('postalCode')} />}</Field>
        <Field label="Població">{(id) => <Input id={id} required value={f.city} onChange={set('city')} />}</Field>
      </div>
      <Field label="Província">{(id) => <Input id={id} value={f.province} onChange={set('province')} />}</Field>
      <Button type="submit" variant="primary" disabled={busy || !nifOk}>Dona d’alta l’empresa</Button>
      <button type="button" className="text-sm text-slate-500 hover:underline" onClick={signOut}>Surt</button>
    </form>
  );
}

function DemoLogin() {
  const { signInDemo } = useAuth();
  return (
    <>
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
    </>
  );
}
