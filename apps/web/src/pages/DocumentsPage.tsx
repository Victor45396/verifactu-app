import { Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { DocumentStatusBadge } from '../components/badges';
import { Button, Card, EmptyState, Input, PageHeader, Select, Table, Tabs } from '../components/ui';
import { useCustomers, useDocuments } from '../data/hooks';
import { KIND_LABELS, isFiscalKind, type Document, type DocumentKind } from '../data/types';
import { date, money } from '../lib/format';

export interface DocumentSection {
  title: string;
  description: string;
  basePath: string;
  kinds: DocumentKind[];
  /** Tipus que es poden crear des d'aquesta secció */
  creatable: DocumentKind[];
}

export const SECTIONS: Record<'invoices' | 'quotes' | 'deliveryNotes', DocumentSection> = {
  invoices: {
    title: 'Factures', description: 'Factures completes, simplificades i rectificatives.', basePath: '/factures',
    kinds: ['invoice', 'simplified', 'rectifying'], creatable: ['invoice', 'simplified'],
  },
  quotes: {
    title: 'Pressupostos', description: 'Es poden convertir en factura quan el client els accepta.', basePath: '/pressupostos',
    kinds: ['quote'], creatable: ['quote'],
  },
  deliveryNotes: {
    title: 'Albarans', description: 'Entregues pendents de facturar.', basePath: '/albarans',
    kinds: ['delivery_note'], creatable: ['delivery_note'],
  },
};

const NEW_LABELS: Record<DocumentKind, string> = {
  invoice: 'Nova factura', simplified: 'Factura simplificada', rectifying: 'Rectificativa', quote: 'Nou pressupost', delivery_note: 'Nou albarà',
};

type Filter = 'all' | 'esborrany' | 'pendent' | 'cobrada' | 'vencuda' | 'anullada';

function matches(d: Document, f: Filter, today: string): boolean {
  switch (f) {
    case 'all': return true;
    case 'esborrany': return d.status === 'draft';
    case 'anullada': return d.status === 'cancelled';
    case 'cobrada': return d.status === 'issued' && d.paymentStatus === 'paid';
    case 'pendent': return d.status === 'issued' && d.paymentStatus !== 'paid';
    case 'vencuda': return d.status === 'issued' && d.paymentStatus !== 'paid' && !!d.dueDate && d.dueDate < today;
  }
}

export function DocumentsPage({ section }: { section: DocumentSection }) {
  const { data: docs = [], isLoading } = useDocuments(section.kinds);
  const { data: customers = [] } = useCustomers();
  const customerName = (d: Document) => d.customerSnapshot?.legalName ?? customers.find((c) => c.id === d.customerId)?.legalName ?? '—';
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [year, setYear] = useState('all');
  const filter = (params.get('estat') as Filter | null) ?? 'all';
  const today = new Date().toISOString().slice(0, 10);
  const fiscal = section.kinds.some(isFiscalKind);

  const years = [...new Set(docs.map((d) => d.issueDate?.slice(0, 4)).filter(Boolean) as string[])].sort().reverse();
  const term = q.trim().toLowerCase();
  const list = docs.filter((d) => matches(d, filter, today) && (year === 'all' || d.issueDate?.startsWith(year)) && (!term ||
    (d.number ?? '').toLowerCase().includes(term) || customerName(d).toLowerCase().includes(term) ||
    d.description.toLowerCase().includes(term)));
  const total = list.filter((d) => d.status !== 'draft' && d.status !== 'cancelled').reduce((a, d) => a + d.grandTotal, 0);

  const tabs: { value: Filter; label: string }[] = fiscal
    ? [{ value: 'all', label: 'Totes' }, { value: 'esborrany', label: 'Esborranys' }, { value: 'pendent', label: 'Pendents de cobrament' },
      { value: 'vencuda', label: 'Vençudes' }, { value: 'cobrada', label: 'Cobrades' }, { value: 'anullada', label: 'Anul·lades' }]
    : [{ value: 'all', label: 'Tots' }, { value: 'esborrany', label: 'Esborranys' }];

  return (
    <>
      <PageHeader title={section.title} description={section.description}
        actions={can('write') && section.creatable.map((k, i) => (
          <Button key={k} variant={i === 0 ? 'primary' : 'secondary'} onClick={() => navigate(`${section.basePath}/nova?tipus=${k}`)}>
            <Plus size={16} /> {NEW_LABELS[k]}
          </Button>
        ))} />
      <Tabs value={filter} onChange={(v) => setParams(v === 'all' ? {} : { estat: v })} items={tabs} />
      <Card>
        <div className="mb-4 flex flex-col gap-3 sm:flex-row">
          <div className="relative max-w-sm flex-1">
            <Search size={16} className="absolute left-3 top-3 text-slate-400" />
            <Input aria-label="Cerca documents" placeholder="Cerca per número, client o concepte" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
          </div>
          <Select aria-label="Any" value={year} onChange={(e) => setYear(e.target.value)} className="sm:w-36">
            <option value="all">Tots els anys</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </Select>
        </div>
        {isLoading ? <p className="text-sm text-slate-500">Carregant…</p> : list.length === 0 ? (
          <EmptyState title="Cap document" description="Canvia els filtres o crea'n un de nou." />
        ) : (
          <>
            <Table head={['Número', 'Tipus', 'Client', 'Data', 'Venciment', 'Total', 'Estat']}>
              {list.map((d) => (
                <tr key={d.id} className="cursor-pointer hover:bg-slate-50" onClick={() => navigate(`${section.basePath}/${d.id}`)}>
                  <td className="whitespace-nowrap px-5 py-3 font-medium text-ink">{d.number ?? <span className="italic text-slate-400">Sense número</span>}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-slate-500">{KIND_LABELS[d.kind].singular}</td>
                  <td className="px-5 py-3">{customerName(d)}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-slate-500">{date(d.issueDate)}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-slate-500">{date(d.dueDate)}</td>
                  <td className="whitespace-nowrap px-5 py-3 tabular-nums">{money(d.grandTotal)}</td>
                  <td className="px-5 py-3"><DocumentStatusBadge doc={d} /></td>
                </tr>
              ))}
            </Table>
            <p className="mt-4 text-right text-sm text-slate-500">{list.length} documents · total emès <span className="font-semibold tabular-nums text-ink">{money(total)}</span></p>
          </>
        )}
      </Card>
    </>
  );
}
