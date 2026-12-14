import { Plus, Trash2, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Navigate } from 'react-router';
import { ROLE_LABELS, useAuth } from '../auth/AuthProvider';
import { Badge, Button, Card, Field, Input, Notice, PageHeader, Select, Table, Tabs } from '../components/ui';
import { live, repo } from '../data';
import type { CertificateInfo } from '../data/live';
import { uid } from '../data/demo';
import { useQuery } from '@tanstack/react-query';
import { useAction, useBankAccounts, useCompany, useMembers, useSeries, useTaxRates } from '../data/hooks';
import { KIND_LABELS, type MemberRole, type BankAccount, type Company, type DocumentKind, type Series, type TaxRate } from '../data/types';
import { pct } from '../lib/format';
import { isValidNif } from '../lib/nif';

type TabKey = 'empresa' | 'series' | 'iva' | 'bancs' | 'usuaris' | 'certificat' | 'declaracio';

function CompanyTab() {
  const { data } = useCompany();
  const [c, setC] = useState<Company | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useAction((x: Company) => repo.saveCompany(x));
  useEffect(() => { if (data && !c) setC(data); }, [data, c]);
  if (!c) return null;
  const nifError = c.nif && !isValidNif(c.nif) ? 'NIF no vàlid' : undefined;
  const set = (p: Partial<Company>) => { setSaved(false); setC({ ...c, ...p }); };
  const onLogo = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => set({ logoDataUrl: String(reader.result) });
    reader.readAsDataURL(file);
  };
  return (
    <div className="flex flex-col gap-6">
      {(c.isSii || c.isForal) && (
        <Notice tone="amber">
          {c.isSii ? 'Les empreses acollides al SII queden fora de VERI*FACTU. ' : ''}
          {c.isForal ? 'Els contribuents dels territoris forals del País Basc i Navarra tenen sistemes propis (TicketBAI, etc.) i queden fora de VERI*FACTU.' : ''}
        </Notice>
      )}
      <Card title="Dades fiscals">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="NIF" error={nifError}>{(id) => <Input id={id} value={c.nif} onChange={(e) => set({ nif: e.target.value.toUpperCase() })} />}</Field>
          <Field label="Raó social">{(id) => <Input id={id} value={c.legalName} onChange={(e) => set({ legalName: e.target.value })} />}</Field>
          <Field label="Nom comercial">{(id) => <Input id={id} value={c.tradeName} onChange={(e) => set({ tradeName: e.target.value })} />}</Field>
          <Field label="Règim d'IVA (ClaveRegimen)" hint="01: règim general">{(id) => (
            <Select id={id} value={c.vatRegimeKey} onChange={(e) => set({ vatRegimeKey: e.target.value })}>
              <option value="01">01 · Règim general</option>
              <option value="03">03 · Béns usats, art i antiguitats</option>
              <option value="05">05 · Agències de viatges</option>
              <option value="18">18 · Recàrrec d'equivalència</option>
              <option value="20">20 · Règim simplificat</option>
            </Select>
          )}</Field>
          <Field label="Domicili fiscal" className="sm:col-span-2">{(id) => <Input id={id} value={c.addressLine} onChange={(e) => set({ addressLine: e.target.value })} />}</Field>
          <Field label="Codi postal">{(id) => <Input id={id} value={c.postalCode} onChange={(e) => set({ postalCode: e.target.value })} />}</Field>
          <Field label="Població">{(id) => <Input id={id} value={c.city} onChange={(e) => set({ city: e.target.value })} />}</Field>
          <Field label="Correu electrònic">{(id) => <Input id={id} type="email" value={c.email} onChange={(e) => set({ email: e.target.value })} />}</Field>
          <Field label="Telèfon">{(id) => <Input id={id} value={c.phone} onChange={(e) => set({ phone: e.target.value })} />}</Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={c.isSii} onChange={(e) => set({ isSii: e.target.checked })} /> Acollida al SII</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={c.isForal} onChange={(e) => set({ isForal: e.target.checked })} /> Domicili fiscal al País Basc o Navarra</label>
        </div>
      </Card>
      <Card title="Logotip">
        <div className="flex items-center gap-4">
          {c.logoDataUrl ? <img src={c.logoDataUrl} alt="Logotip actual" className="h-14 rounded border border-slate-200 p-1" /> : <div className="flex h-14 w-24 items-center justify-center rounded border border-dashed border-slate-300 text-xs text-slate-400">Sense logo</div>}
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-50">
            <Upload size={16} /> Pujar imatge
            <input type="file" accept="image/png,image/jpeg,image/svg+xml" className="sr-only" onChange={(e) => onLogo(e.target.files?.[0])} />
          </label>
        </div>
      </Card>
      <div className="flex items-center justify-end gap-3">
        {saved && <span className="text-sm text-emerald-700">Desat</span>}
        <Button variant="primary" disabled={!!nifError} onClick={async () => { await save.mutateAsync(c); setSaved(true); }}>Desar canvis</Button>
      </div>
    </div>
  );
}

function SeriesTab() {
  const { data: series = [] } = useSeries();
  const save = useAction((s: Series) => repo.saveSeries(s));
  const [code, setCode] = useState('');
  const [kind, setKind] = useState<DocumentKind>('invoice');
  return (
    <Card title="Sèries de numeració">
      <p className="mb-4 text-sm text-slate-500">La numeració és correlativa dins de cada sèrie i es reinicia cada any. Les rectificatives van en una sèrie pròpia (RD 1619/2012 art. 15).</p>
      <Table head={['Codi', 'Tipus', 'Descripció', 'Pròxim número', 'Estat']}>
        {series.map((s) => (
          <tr key={s.id}>
            <td className="px-5 py-2.5 font-mono font-medium">{s.code}</td><td className="px-5 py-2.5">{KIND_LABELS[s.kind].singular}</td>
            <td className="px-5 py-2.5">{s.description}</td><td className="px-5 py-2.5 tabular-nums">{s.nextNumber}</td>
            <td className="px-5 py-2.5">{s.isDefault ? <Badge tone="blue">Per defecte</Badge> : <Badge>{s.active ? 'Activa' : 'Inactiva'}</Badge>}</td>
          </tr>
        ))}
      </Table>
      <div className="mt-5 flex flex-wrap items-end gap-3">
        <Field label="Codi nou" hint="Lletres i números, fins a 10">{(id) => <Input id={id} value={code} maxLength={10} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} />}</Field>
        <Field label="Tipus">{(id) => (
          <Select id={id} value={kind} onChange={(e) => setKind(e.target.value as DocumentKind)}>
            {(Object.keys(KIND_LABELS) as DocumentKind[]).map((k) => <option key={k} value={k}>{KIND_LABELS[k].singular}</option>)}
          </Select>
        )}</Field>
        <Button disabled={!code || series.some((s) => s.code === code)} onClick={async () => {
          await save.mutateAsync({ id: uid(), code, kind, description: KIND_LABELS[kind].plural, nextNumber: 1, resetYearly: true, isDefault: false, active: true });
          setCode('');
        }}><Plus size={16} /> Afegir sèrie</Button>
      </div>
    </Card>
  );
}

function TaxTab() {
  const { data: rates = [] } = useTaxRates();
  const save = useAction((t: TaxRate) => repo.saveTaxRate(t));
  return (
    <Card title="Tipus d'IVA">
      <Table head={['Nom', 'Tipus', 'Recàrrec', 'Exempció', 'Estat']}>
        {rates.map((r) => (
          <tr key={r.id}>
            <td className="px-5 py-2.5 font-medium">{r.name}</td><td className="px-5 py-2.5">{pct(r.rate)}</td>
            <td className="px-5 py-2.5">{r.surchargeRate ? pct(r.surchargeRate) : '—'}</td><td className="px-5 py-2.5">{r.exemptionCause ?? '—'}</td>
            <td className="px-5 py-2.5">
              <button type="button" className="text-sm text-brand-700 hover:underline" onClick={() => save.mutate({ ...r, active: !r.active })}>
                {r.active ? 'Actiu · desactivar' : 'Inactiu · activar'}
              </button>
            </td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

function BanksTab() {
  const { data: banks = [] } = useBankAccounts();
  const save = useAction((b: BankAccount) => repo.saveBankAccount(b));
  const [iban, setIban] = useState('');
  const clean = iban.replace(/\s/g, '').toUpperCase();
  const valid = /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(clean);
  return (
    <Card title="Comptes bancaris">
      <Table head={['Nom', 'IBAN', 'BIC', '']}>
        {banks.map((b) => (
          <tr key={b.id}><td className="px-5 py-2.5 font-medium">{b.label}</td><td className="px-5 py-2.5 font-mono text-xs">{b.iban.replace(/(.{4})/g, '$1 ')}</td>
            <td className="px-5 py-2.5">{b.bic}</td><td className="px-5 py-2.5">{b.isDefault && <Badge tone="blue">Per defecte</Badge>}</td></tr>
        ))}
      </Table>
      <div className="mt-5 flex flex-wrap items-end gap-3">
        <Field label="IBAN nou" error={iban && !valid ? 'Format d\'IBAN no vàlid' : undefined}>{(id) => <Input id={id} value={iban} onChange={(e) => setIban(e.target.value)} className="w-72" />}</Field>
        <Button disabled={!valid} onClick={async () => { await save.mutateAsync({ id: uid(), label: 'Compte', iban: clean, bic: '', isDefault: banks.length === 0 }); setIban(''); }}><Plus size={16} /> Afegir</Button>
      </div>
    </Card>
  );
}

function UsersTab() {
  const { data: members = [] } = useMembers();
  const { session } = useAuth();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<MemberRole>('billing');
  const [error, setError] = useState<string | null>(null);
  const run = useAction(async (fn: () => Promise<void>) => fn());
  const act = async (fn: () => Promise<void>) => { setError(null); try { await run.mutateAsync(fn); } catch (e) { setError((e as Error).message); } };
  return (
    <Card title="Usuaris i permisos">
      {error && <div className="mb-4"><Notice tone="red">{error}</Notice></div>}
      <Table head={['Correu', 'Rol', '']}>
        {members.map((m) => (
          <tr key={m.userId}>
            <td className="px-5 py-2.5 font-medium">{m.email}</td>
            <td className="px-5 py-2.5">
              {live && m.userId !== session?.userId
                ? <Select aria-label={`Rol de ${m.email}`} value={m.role} onChange={(e) => act(() => live!.setMemberRole(m.userId, e.target.value as MemberRole))}>
                    {(['admin', 'billing', 'viewer'] as MemberRole[]).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                  </Select>
                : <Badge tone={m.role === 'admin' ? 'blue' : 'slate'}>{ROLE_LABELS[m.role]}</Badge>}
            </td>
            <td className="px-5 py-2.5 text-right">
              {live && m.userId !== session?.userId && (
                <Button size="sm" variant="ghost" aria-label={`Treure ${m.email}`} onClick={() => act(() => live!.removeMember(m.userId))}><Trash2 size={14} /></Button>
              )}
            </td>
          </tr>
        ))}
      </Table>
      {live && (
        <form className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); void act(async () => { await live!.addMember(email.trim(), role); setEmail(''); }); }}>
          <Field label="Afegir una persona (ha de tenir compte)" className="flex-1">{(id) => <Input id={id} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="correu@exemple.cat" />}</Field>
          <Field label="Rol">{(id) => <Select id={id} value={role} onChange={(e) => setRole(e.target.value as MemberRole)}>
            {(['admin', 'billing', 'viewer'] as MemberRole[]).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </Select>}</Field>
          <Button type="submit" variant="primary"><Plus size={16} /> Afegir</Button>
        </form>
      )}
      <ul className="mt-5 flex flex-col gap-1 text-sm text-slate-600">
        <li><strong>Administrador:</strong> configuració, usuaris, certificat, anul·lacions i tota la facturació.</li>
        <li><strong>Facturació:</strong> clients, productes, esborranys, emissió, rectificació i cobraments.</li>
        <li><strong>Consulta:</strong> només lectura de documents i informes.</li>
      </ul>
      {!live && <p className="mt-4 text-xs text-slate-500">En mode demostració els usuaris són fixos.</p>}
    </Card>
  );
}

function CertificateTab() {
  const { data: cert, refetch } = useQuery<CertificateInfo | null>({ queryKey: ['certificate'], queryFn: () => live!.getCertificate(), enabled: !!live });
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [isSeal, setIsSeal] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'red' | 'green' | 'amber'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const upload = async () => {
    if (!file || !live) return;
    setBusy(true); setMsg(null);
    try {
      const r = await live.uploadCertificate(await file.arrayBuffer(), password, isSeal);
      setMsg(r.warnings.length ? { tone: 'amber', text: r.warnings.join(' ') } : { tone: 'green', text: 'Certificat desat i xifrat.' });
      setFile(null); setPassword(''); await refetch();
    } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <Card title="Certificat electrònic">
      <div className="flex flex-col gap-3 text-sm text-slate-700">
        <p>Per enviar registres a l'AEAT cal un certificat electrònic qualificat (persona física, representant d'entitat o segell d'empresa) en format .p12 o .pfx.</p>
        <p>El certificat es xifra al servidor i només el servei d'enviaments el pot fer servir. No es guarda mai al navegador.</p>
        {!live && <Notice tone="amber">En mode demostració no es pot pujar cap certificat.</Notice>}
        {live && (cert
          ? <Notice tone="green">Certificat actiu: {cert.subject} · NIF {cert.holderNif} · caduca el {cert.validTo ? new Date(cert.validTo).toLocaleDateString('ca-ES') : '—'}</Notice>
          : <Notice tone="amber">Encara no hi ha cap certificat: les factures s'expedeixen però no s'envien a l'AEAT.</Notice>)}
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        {live && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Fitxer .p12 o .pfx">{(id) => <Input id={id} type="file" accept=".p12,.pfx,application/x-pkcs12" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />}</Field>
            <Field label="Contrasenya del certificat">{(id) => <Input id={id} type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
            <label className="flex items-center gap-2"><input type="checkbox" checked={isSeal} onChange={(e) => setIsSeal(e.target.checked)} /> És un segell electrònic d'empresa</label>
            <div className="flex gap-2 sm:justify-end">
              {cert && <Button variant="ghost" onClick={async () => { await live!.revokeCertificate(); await refetch(); }}>Revocar</Button>}
              <Button variant="primary" disabled={!file || busy} onClick={upload}><Upload size={16} /> {cert ? 'Substituir' : 'Pujar'} certificat</Button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

function DeclarationTab() {
  const { data: c } = useCompany();
  return (
    <Card title="Declaració responsable del sistema">
      <Notice tone="amber">Esborrany. Cal completar les dades del productor del programari i l'ha de signar el productor del programari abans de distribuir-lo (RD 1007/2023, art. 13).</Notice>
      <div className="mt-5 flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50 p-5 text-sm leading-relaxed">
        <p className="text-center font-semibold uppercase tracking-wide">Declaración responsable del sistema informático de facturación</p>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-[14rem_1fr]">
          <dt className="text-slate-500">a) Nom del sistema</dt><dd>Factura VERI*FACTU</dd>
          <dt className="text-slate-500">b) Codi identificador</dt><dd>(pendent d'assignar)</dd>
          <dt className="text-slate-500">c) Versió</dt><dd>0.1.0</dd>
          <dt className="text-slate-500">d) Components</dt><dd>Aplicació web, API, servei d'enviaments, base de dades</dd>
          <dt className="text-slate-500">e) Només VERI*FACTU</dt><dd>Sí</dd>
          <dt className="text-slate-500">f) Diversos obligats tributaris</dt><dd>Sí, amb una cadena de registres per NIF</dd>
          <dt className="text-slate-500">g) Tipus de signatura</dt><dd>No aplicable (mode VERI*FACTU)</dd>
          <dt className="text-slate-500">h–j) Productor</dt><dd>(pendent: nom, NIF i adreça del productor)</dd>
          <dt className="text-slate-500">k) Declaració de compliment</dt><dd>Compleix el RD 1007/2023 i l'Orden HAC/1177/2024 (pendent de verificació)</dd>
          <dt className="text-slate-500">l) Data i lloc</dt><dd>(pendent)</dd>
        </dl>
        <p className="text-xs text-slate-500">Usuari del sistema: {c?.legalName} ({c?.nif}). Contingut segons l'art. 15 de l'Orden HAC/1177/2024.</p>
      </div>
    </Card>
  );
}

export function SettingsPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState<TabKey>('empresa');
  if (!can('settings')) return <Navigate to="/" replace />;
  return (
    <>
      <PageHeader title="Configuració" description="Dades de l'empresa, numeració, impostos, usuaris i compliment." />
      <Tabs value={tab} onChange={setTab} items={[
        { value: 'empresa', label: 'Empresa' }, { value: 'series', label: 'Sèries' }, { value: 'iva', label: 'Tipus d\'IVA' },
        { value: 'bancs', label: 'Comptes bancaris' }, { value: 'usuaris', label: 'Usuaris' }, { value: 'certificat', label: 'Certificat' },
        { value: 'declaracio', label: 'Declaració responsable' },
      ]} />
      {tab === 'empresa' && <CompanyTab />}
      {tab === 'series' && <SeriesTab />}
      {tab === 'iva' && <TaxTab />}
      {tab === 'bancs' && <BanksTab />}
      {tab === 'usuaris' && <UsersTab />}
      {tab === 'certificat' && <CertificateTab />}
      {tab === 'declaracio' && <DeclarationTab />}
    </>
  );
}
