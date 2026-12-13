import { zodResolver } from '@hookform/resolvers/zod';
import { Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { useAuth } from '../auth/AuthProvider';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, Select, Table, Textarea } from '../components/ui';
import { repo } from '../data';
import { uid } from '../data/demo';
import { useAction, useProducts, useTaxRates } from '../data/hooks';
import type { Product } from '../data/types';
import { money, pct } from '../lib/format';

const schema = z.object({
  reference: z.string().max(30, 'Màxim 30 caràcters'),
  name: z.string().trim().min(1, 'El nom és obligatori'),
  description: z.string(),
  unitPrice: z.coerce.number<string>().min(0, 'El preu no pot ser negatiu'),
  taxRateId: z.string().min(1, 'Tria un tipus d\'IVA'),
  discountPct: z.coerce.number<string>().min(0).max(100, 'Entre 0 i 100'),
  isService: z.boolean(),
});
type FormIn = z.input<typeof schema>;
type FormOut = z.output<typeof schema>;

function ProductForm({ product, onDone }: { product: Product | null; onDone: () => void }) {
  const { data: rates = [] } = useTaxRates();
  const save = useAction((p: Product) => repo.saveProduct(p));
  const { register, handleSubmit, formState: { errors } } = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(schema),
    defaultValues: {
      reference: product?.reference ?? '', name: product?.name ?? '', description: product?.description ?? '',
      unitPrice: String(product?.unitPrice ?? ''), taxRateId: product?.taxRateId ?? rates.find((r) => r.isDefault)?.id ?? '',
      discountPct: String(product?.discountPct ?? 0), isService: product?.isService ?? true,
    },
  });
  const onSubmit = handleSubmit(async (v) => {
    await save.mutateAsync({ id: product?.id ?? uid(), active: product?.active ?? true, ...v });
    onDone();
  });
  return (
    <form id="product-form" onSubmit={onSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2" noValidate>
      <Field label="Nom" error={errors.name?.message} className="sm:col-span-2">{(id) => <Input id={id} {...register('name')} />}</Field>
      <Field label="Referència interna" error={errors.reference?.message}>{(id) => <Input id={id} {...register('reference')} />}</Field>
      <Field label="Tipus">{(id) => (
        <Select id={id} {...register('isService', { setValueAs: (v) => v === true || v === 'true' })}>
          <option value="true">Servei</option><option value="false">Producte</option>
        </Select>
      )}</Field>
      <Field label="Preu unitari sense IVA (€)" error={errors.unitPrice?.message}>{(id) => <Input id={id} {...register('unitPrice')} inputMode="decimal" />}</Field>
      <Field label="Tipus d'IVA" error={errors.taxRateId?.message}>{(id) => (
        <Select id={id} {...register('taxRateId')}>
          {rates.filter((r) => r.active).map((r) => <option key={r.id} value={r.id}>{r.name} ({pct(r.rate)})</option>)}
        </Select>
      )}</Field>
      <Field label="Descompte per defecte (%)" error={errors.discountPct?.message}>{(id) => <Input id={id} {...register('discountPct')} inputMode="decimal" />}</Field>
      <Field label="Descripció" className="sm:col-span-2">{(id) => <Textarea id={id} {...register('description')} />}</Field>
    </form>
  );
}

export function ProductsPage() {
  const { data: products = [] } = useProducts();
  const { data: rates = [] } = useTaxRates();
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Product | null | 'new'>(null);
  const term = q.trim().toLowerCase();
  const list = products.filter((p) => !term || p.name.toLowerCase().includes(term) || p.reference.toLowerCase().includes(term));
  const rate = (id: string) => rates.find((r) => r.id === id);

  return (
    <>
      <PageHeader title="Productes i serveis" description="Catàleg amb preus, IVA i descomptes."
        actions={can('write') && <Button variant="primary" onClick={() => setEditing('new')}><Plus size={16} /> Nou producte</Button>} />
      <Card>
        <div className="relative mb-4 max-w-sm">
          <Search size={16} className="absolute left-3 top-3 text-slate-400" />
          <Input aria-label="Cerca productes" placeholder="Cerca per nom o referència" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
        </div>
        {list.length === 0 ? <EmptyState title="Cap producte" description="Afegeix productes o serveis per facturar més ràpid." /> : (
          <Table head={['Referència', 'Nom', 'Tipus', 'Preu', 'IVA', 'Descompte']}>
            {list.map((p) => (
              <tr key={p.id} className={can('write') ? 'cursor-pointer hover:bg-slate-50' : ''} onClick={() => can('write') && setEditing(p)}>
                <td className="px-5 py-3 font-mono text-xs">{p.reference || '—'}</td>
                <td className="px-5 py-3"><p className="font-medium text-ink">{p.name}</p><p className="text-xs text-slate-500">{p.description}</p></td>
                <td className="px-5 py-3"><Badge>{p.isService ? 'Servei' : 'Producte'}</Badge></td>
                <td className="px-5 py-3 tabular-nums">{money(p.unitPrice)}</td>
                <td className="px-5 py-3">{rate(p.taxRateId) ? pct(rate(p.taxRateId)!.rate) : '—'}</td>
                <td className="px-5 py-3">{p.discountPct ? pct(p.discountPct) : '—'}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'Nou producte o servei' : 'Editar producte'}
        footer={<><Button onClick={() => setEditing(null)}>Cancel·lar</Button><Button variant="primary" type="submit" form="product-form">Desar</Button></>}>
        {editing !== null && <ProductForm product={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
      </Modal>
    </>
  );
}
