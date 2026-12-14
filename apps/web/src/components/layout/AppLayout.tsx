import {
  BarChart3, Building2, FileCheck2, FileText, LayoutDashboard, LogOut, Menu, Package, Receipt, Settings, ShieldCheck,
  Truck, Users, X,
} from 'lucide-react';
import { useState, type ComponentType } from 'react';
import { NavLink, Outlet } from 'react-router';
import { ROLE_LABELS, useAuth } from '../../auth/AuthProvider';
import { isDemo } from '../../data';
import { useCompany, useRecords } from '../../data/hooks';
import { cn } from '../../lib/cn';

interface NavItem { to: string; label: string; icon: ComponentType<{ size?: number }>; adminOnly?: boolean }

const NAV: { section: string; items: NavItem[] }[] = [
  { section: '', items: [{ to: '/', label: 'Inici', icon: LayoutDashboard }] },
  {
    section: 'Vendes',
    items: [
      { to: '/factures', label: 'Factures', icon: FileText },
      { to: '/pressupostos', label: 'Pressupostos', icon: FileCheck2 },
      { to: '/albarans', label: 'Albarans', icon: Truck },
    ],
  },
  { section: 'Compres', items: [{ to: '/despeses', label: 'Despeses', icon: Receipt }] },
  {
    section: 'Dades',
    items: [
      { to: '/clients', label: 'Clients', icon: Users },
      { to: '/productes', label: 'Productes i serveis', icon: Package },
      { to: '/informes', label: 'Informes', icon: BarChart3 },
    ],
  },
  {
    section: 'Compliment',
    items: [
      { to: '/verifactu', label: 'VERI*FACTU', icon: ShieldCheck },
      { to: '/configuracio', label: 'Configuració', icon: Settings, adminOnly: true },
    ],
  },
];

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { can } = useAuth();
  const { data: records } = useRecords();
  const pending = records?.filter((r) => r.state === 'pending' || r.state === 'Incorrecto').length ?? 0;
  return (
    <nav aria-label="Navegació principal" className="flex h-full flex-col gap-5 overflow-y-auto px-3 py-5">
      <div className="flex items-center gap-2 px-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-white"><Building2 size={18} /></div>
        <span className="font-semibold text-white">Factura</span>
        <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-brand-100">VERI*FACTU</span>
      </div>
      {NAV.map((group) => (
        <div key={group.section || 'main'}>
          {group.section && <p className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{group.section}</p>}
          <ul className="flex flex-col gap-0.5">
            {group.items.filter((it) => !it.adminOnly || can('settings')).map((it) => (
              <li key={it.to}>
                <NavLink
                  to={it.to}
                  end={it.to === '/'}
                  onClick={onNavigate}
                  className={({ isActive }) => cn(
                    'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                    isActive ? 'bg-white/10 text-white' : 'text-slate-300 hover:bg-white/5 hover:text-white',
                  )}
                >
                  <it.icon size={18} />
                  <span className="flex-1">{it.label}</span>
                  {it.to === '/verifactu' && pending > 0 && (
                    <span className="rounded-full bg-amber-400 px-1.5 text-xs font-semibold text-amber-950" aria-label={`${pending} registres pendents`}>{pending}</span>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function AppLayout() {
  const [open, setOpen] = useState(false);
  const { session, signOut } = useAuth();
  const { data: company } = useCompany();

  return (
    <div className="min-h-screen lg:pl-64">
      <aside className="fixed inset-y-0 left-0 hidden w-64 bg-ink lg:block no-print"><Sidebar /></aside>

      {open && (
        <div className="fixed inset-0 z-40 lg:hidden no-print">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 bg-ink">
            <button type="button" className="absolute right-3 top-4 rounded p-1 text-slate-300" onClick={() => setOpen(false)} aria-label="Tancar el menú"><X size={20} /></button>
            <Sidebar onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-6 no-print">
        <button type="button" className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden" onClick={() => setOpen(true)} aria-label="Obrir el menú"><Menu size={20} /></button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-ink">{company?.tradeName || company?.legalName}</p>
          <p className="truncate text-xs text-slate-500">{company?.nif} · AEAT: {company?.aeatEnv === 'prod' ? 'producció' : 'entorn de proves'}</p>
        </div>
        {isDemo && <span className="hidden rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800 sm:inline">Mode demostració</span>}
        <div className="hidden text-right sm:block">
          <p className="text-sm font-medium text-slate-800">{session?.name}</p>
          <p className="text-xs text-slate-500">{session && ROLE_LABELS[session.role]}</p>
        </div>
        <button type="button" onClick={signOut} className="rounded-md p-2 text-slate-500 hover:bg-slate-100" aria-label="Tancar la sessió" title="Tancar la sessió"><LogOut size={18} /></button>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <Outlet />
      </main>
    </div>
  );
}
