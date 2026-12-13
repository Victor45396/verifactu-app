import { zodResolver } from '@hookform/resolvers/zod';
import { Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import { useAuth } from '../auth/AuthProvider';
import { DocumentStatusBadge } from '../components/badges';
import { Button, Card, EmptyState, Field, Input, Modal, PageHeader, Table, Textarea } from '../components/ui';
import { uid } from '../data/demo';
import { repo } from '../data';
import { useAction, useCustomers, useDocuments } from '../data/hooks';
import { isFiscalKind, type Customer } from '../data/types';
import { date, money } from '../lib/format';
import { isValidNif, normalizeNif } from '../lib/nif';

const schema = z.object({
  foreign: z.boolean(),
  nif: z.string(),
  idCountry: z.string(),
  idNumber: z.string(),
  legalName: z.string().trim().min(1, 'La raó social és obligatòria').max(120, 'Màxim 120 caràcters'),
  tradeName: z.string(),
  addressLine: z.string().trim().min(1, 'L\'adreça fiscal és obligatòria'),
  postalCode: z.string().trim().min(1, 'Obligatori'),
  city: z.string().trim().min(1, 'Obligatori'),
  province: z.string(),
  email: z.union([z.literal(''), z.email('Correu no vàlid')]),
  phone: z.string(),
  notes: z.string(),
}).superRefine((v, ctx) => {
  if (!v.foreign && !isValidNif(v.nif)) ctx.addIssue({ code: 'custom', path: ['nif'], message: 'NIF no vàlid: revisa la lletra o el dígit de control' });
  if (v.foreign && !/^[A-Z]{2}$/.test(v.idCountry)) ctx.addIssue({ code: 'custom', path: ['idCountry'], message: 'Codi de país de 2 lletres (ex.: FR)' });
  if (v.foreign && !v.idNumber.trim()) ctx.addIssue({ code: 'custom', path: ['idNumber'], message: 'Número d\'identificació obligatori' });
});
type FormValues = z.infer<typeof schema>;

export function CustomerForm({ customer, onDone }: { customer: Customer | null; onDone: () => void }) {
  const save = useAction((c: Customer) => repo.saveCustomer(c));
  const { register, handleSubmit, watch, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      foreign: !!customer && !customer.nif,
      nif: customer?.nif ?? '', idCountry: customer?.idCountry ?? '', idNumber: customer?.idNumber ?? '',
      legalName: customer?.legalName ?? '', tradeName: customer?.tradeName ?? '', addressLine: customer?.addressLine ?? '',
      postalCode: customer?.postalCode ?? '', city: customer?.city ?? '', province: customer?.province ?? '',
      email: customer?.email ?? '', phone: customer?.phone ?? '', notes: customer?.notes ?? '',
    },
  });
  const foreign = watch('foreign');

  const onSubmit = handleSubmit(async (v) => {
    await save.mutateAsync({
      id: customer?.id ?? uid(),
      nif: v.foreign ? null : normalizeNif(v.nif),
      idCountry: v.foreign ? v.idCountry.toUpperCase() : null,
      idType: v.foreign ? '02' : null,
      idNumber: v.foreign ? v.idNumber : null,
      legalName: v.legalName, tradeName: v.tradeName, addressLine: v.addressLine, postalCode: v.postalCode, city: v.city,
      province: v.province, countryCode: v.foreign ? v.idCountry.toUpperCase() : 'ES', email: v.email, phone: v.phone,
      notes: v.notes, archived: customer?.archived ?? false, createdAt: customer?.createdAt ?? new Date().toISOString(),
    });
    onDone();
  });

  return (
    <form id="customer-form" onSubmit={onSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2" noValidate>
      <label className="flex items-center gap-2 text-sm sm:col-span-2">
        <input type="checkbox" {...register('foreign')} className="h-4 w-4 rounded border-slate-300" /> Client estranger (sense NIF espanyol)
      </label>
      {!foreign ? (
        <Field label="NIF / CIF" error={errors.nif?.message} className="sm:col-span-2">
          {(id) => <Input id={id} {...register('nif')} placeholder="B12345674" autoComplete="off" />}
        </Field>
      ) : (
        <>
          <Field label="País (ISO)" error={errors.idCountry?.message}>{(id) => <Input id={id} {...register('idCountry')} placeholder="FR" maxLength={2} />}</Field>
          <Field label="NIF-IVA o identificador" error={errors.idNumber?.message}>{(id) => <Input id={id} {...register('idNumber')} />}</Field>
        </>
      )}
      <Field label="Raó social" error={errors.legalName?.message} className="sm:col-span-2">{(id) => <Input id={id} {...register('legalName')} />}</Field>
      <Field label="Nom comercial" className="sm:col-span-2">{(id) => <Input id={id} {...register('tradeName')} />}</Field>
      <Field label="Adreça fiscal" error={errors.addressLine?.message} className="sm:col-span-2">{(id) => <Input id={id} {...register('addressLine')} />}</Field>
      <Field label="Codi postal" error={errors.postalCode?.message}>{(id) => <Input id={id} {...register('postalCode')} inputMode="numeric" />}</Field>
      <Field label="Població" error={errors.city?.message}>{(id) => <Input id={id} {...register('city')} />}</Field>
      <Field label="Província">{(id) => <Input id={id} {...register('province')} />}</Field>
      <Field label="Telèfon">{(id) => <Input id={id} {...register('phone')} type="tel" />}</Field>
      <Field label="Correu electrònic" error={errors.email?.message} className="sm:col-span-2">{(id) => <Input id={id} {...register('email')} type="email" />}</Field>
      <Field label="Notes" className="sm:col-span-2">{(id) => <Textarea id={id} {...register('notes')} />}</Field>
    </form>
  );
}

export function CustomersPage() {
  const { data: customers = [], isLoading } = useCustomers();
  const { data: docs = [] } = useDocuments();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Customer | null | 'new'>(null);
  const [selected, setSelected] = useState<Customer | null>(null);

  const term = q.trim().toLowerCase();
  const list = customers.filter((c) => !c.archived && (!term ||
    c.legalName.toLowerCase().includes(term) || (c.nif ?? c.idNumber ?? '').toLowerCase().includes(term) || c.city.toLowerCase().includes(term)));
  const billed = (id: string) => docs.filter((d) => d.customerId === id && isFiscalKind(d.kind) && d.status === 'issued')
    .reduce((a, d) => a + d.baseTotal, 0);
  const history = selected ? docs.filter((d) => d.customerId === selected.id) : [];

  return (
    <>
      <PageHeader title="Clients" description={`${list.length} clients actius`}
        actions={can('write') && <Button variant="primary" onClick={() => setEditing('new')}><Plus size={16} /> Nou client</Button>} />
      <Card>
        <div className="relative mb-4 max-w-sm">
          <Search size={16} className="absolute left-3 top-3 text-slate-400" />
          <Input aria-label="Cerca clients" placeholder="Cerca per nom, NIF o població" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
        </div>
        {isLoading ? <p className="text-sm text-slate-500">Carregant…</p> : list.length === 0 ? (
          <EmptyState title="Cap client" description={term ? 'Cap client coincideix amb la cerca.' : 'Dona d\'alta el primer client per començar a facturar.'} />
        ) : (
          <Table head={['Raó social', 'NIF', 'Població', 'Correu', 'Facturat']}>
            {list.map((c) => (
              <tr key={c.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setSelected(c)}>
                <td className="px-5 py-3 font-medium text-ink">{c.legalName}</td>
                <td className="px-5 py-3 font-mono text-xs">{c.nif ?? `${c.idCountry} ${c.idNumber}`}</td>
                <td className="px-5 py-3">{c.city}</td>
                <td className="px-5 py-3 text-slate-500">{c.email}</td>
                <td className="px-5 py-3 tabular-nums">{money(billed(c.id))}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'Nou client' : 'Editar client'}
        footer={<><Button onClick={() => setEditing(null)}>Cancel·lar</Button><Button variant="primary" type="submit" form="customer-form">Desar</Button></>}>
        {editing !== null && <CustomerForm customer={editing === 'new' ? null : editing} onDone={() => { setEditing(null); setSelected(null); }} />}
      </Modal>

      <Modal open={!!selected} onClose={() => setSelected(null)} title={selected?.legalName ?? ''}
        footer={can('write') && selected ? <Button onClick={() => { setEditing(selected); setSelected(null); }}>Editar dades</Button> : undefined}>
        {selected && (
          <div className="flex flex-col gap-4 text-sm">
            <dl className="grid grid-cols-2 gap-3">
              <div><dt className="text-slate-500">NIF</dt><dd className="font-mono">{selected.nif ?? `${selected.idCountry} ${selected.idNumber}`}</dd></div>
              <div><dt className="text-slate-500">Correu</dt><dd>{selected.email || '—'}</dd></div>
              <div className="col-span-2"><dt className="text-slate-500">Adreça fiscal</dt><dd>{selected.addressLine}, {selected.postalCode} {selected.city}</dd></div>
            </dl>
            <div>
              <h3 className="mb-2 font-semibold text-ink">Historial de documents</h3>
              {history.length === 0 ? <p className="text-slate-500">Encara no hi ha documents.</p> : (
                <ul className="divide-y divide-slate-100">
                  {history.map((d) => (
                    <li key={d.id}>
                      <button type="button" className="flex w-full items-center justify-between gap-2 py-2 text-left hover:bg-slate-50"
                        onClick={() => navigate(`/factures/${d.id}`)}>
                        <span><span className="font-medium">{d.number ?? 'Esborrany'}</span> <span className="text-slate-500">· {date(d.issueDate)}</span></span>
                        <span className="flex items-center gap-2"><span className="tabular-nums">{money(d.grandTotal)}</span><DocumentStatusBadge doc={d} /></span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
