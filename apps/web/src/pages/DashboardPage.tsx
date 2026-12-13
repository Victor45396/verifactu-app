import { AlertTriangle, CheckCircle2, Clock, FilePlus2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '../auth/AuthProvider';
import { DocumentStatusBadge } from '../components/badges';
import { Button, Card, PageHeader, StatCard, Table } from '../components/ui';
import { useDocuments, useRecords } from '../data/hooks';
import { isFiscalKind, type Document } from '../data/types';
import { date, money, monthShort, plural } from '../lib/format';
import { round2 } from '../lib/totals';

const sum = (docs: Document[], f: (d: Document) => number) => round2(docs.reduce((a, d) => a + f(d), 0));

export function DashboardPage() {
  const { data: docs = [] } = useDocuments();
  const { data: records = [] } = useRecords();
  const { can } = useAuth();
  const navigate = useNavigate();

  const now = new Date();
  const ym = now.toISOString().slice(0, 7);
  const year = String(now.getFullYear());
  const quarter = Math.floor(now.getMonth() / 3);
  const invoices = docs.filter((d) => isFiscalKind(d.kind) && d.status === 'issued');
  const thisMonth = invoices.filter((d) => d.issueDate?.startsWith(ym));
  const thisYear = invoices.filter((d) => d.issueDate?.startsWith(year));
  const thisQuarter = thisYear.filter((d) => Math.floor((Number(d.issueDate!.slice(5, 7)) - 1) / 3) === quarter);
  const unpaid = invoices.filter((d) => d.paymentStatus !== 'paid');
  const today = now.toISOString().slice(0, 10);
  const overdue = unpaid.filter((d) => d.dueDate && d.dueDate < today);
  const drafts = docs.filter((d) => d.status === 'draft');
  const pendingRecords = records.filter((r) => r.state === 'pending');
  const rejected = records.filter((r) => r.state === 'Incorrecto' || r.state === 'AceptadoConErrores');

  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 11 + i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const inMonth = invoices.filter((x) => x.issueDate?.startsWith(key));
    return {
      mes: monthShort(d.getMonth()),
      cobrat: sum(inMonth.filter((x) => x.paymentStatus === 'paid'), (x) => x.baseTotal),
      pendent: sum(inMonth.filter((x) => x.paymentStatus !== 'paid'), (x) => x.baseTotal),
    };
  });

  return (
    <>
      <PageHeader
        title="Inici"
        description="Resum de la facturació i avisos."
        actions={can('write') && <Button variant="primary" onClick={() => navigate('/factures/nova')}><FilePlus2 size={16} /> Nova factura</Button>}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Facturat aquest mes" value={money(sum(thisMonth, (d) => d.baseTotal))} hint={`${plural(thisMonth.length, 'factura', 'factures')} · base imposable`} />
        <StatCard label={`Facturat el ${year}`} value={money(sum(thisYear, (d) => d.baseTotal))} hint={`${plural(thisYear.length, 'factura', 'factures')} · base imposable`} tone="blue" />
        <StatCard label="Pendent de cobrament" value={money(sum(unpaid, (d) => d.grandTotal - d.paidAmount))} hint={`${plural(unpaid.length, 'factura', 'factures')}, ${plural(overdue.length, 'vençuda', 'vençudes')}`} tone="amber" />
        <StatCard label={`IVA repercutit ${quarter + 1}T`} value={money(sum(thisQuarter, (d) => d.taxTotal))} hint="Trimestre en curs" tone="green" />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card title="Ingressos dels últims 12 mesos" className="xl:col-span-2">
          <div className="h-72" role="img" aria-label="Gràfic de barres de la base imposable facturada per mes, cobrada i pendent">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={months} margin={{ left: 8, right: 8 }}>
                <CartesianGrid vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="mes" tickLine={false} axisLine={false} fontSize={12} />
                <YAxis tickLine={false} axisLine={false} fontSize={12} width={70} tickFormatter={(v: number) => money(v).replace(/,00/, '')} />
                <Tooltip formatter={(v) => money(Number(v))} cursor={{ fill: '#f1f5f9' }} />
                <Bar dataKey="cobrat" name="Cobrat" stackId="a" fill="#2952e3" isAnimationActive={false} />
                <Bar dataKey="pendent" name="Pendent" stackId="a" fill="#93b4fd" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 flex gap-4 text-xs text-slate-500">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-brand-600" /> Cobrat</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[#93b4fd]" /> Pendent</span>
          </div>
        </Card>

        <Card title="Avisos">
          <ul className="flex flex-col gap-3 text-sm">
            {pendingRecords.length > 0 && (
              <li className="flex gap-3"><Clock size={18} className="shrink-0 text-amber-600" />
                <Link to="/verifactu" className="hover:underline">{plural(pendingRecords.length, 'registre', 'registres')} VERI*FACTU pendents d'enviar a l'AEAT</Link></li>
            )}
            {rejected.length > 0 && (
              <li className="flex gap-3"><AlertTriangle size={18} className="shrink-0 text-red-600" />
                <Link to="/verifactu" className="hover:underline">{plural(rejected.length, 'registre', 'registres')} amb errors de l'AEAT per esmenar</Link></li>
            )}
            {overdue.length > 0 && (
              <li className="flex gap-3"><AlertTriangle size={18} className="shrink-0 text-red-600" />
                <Link to="/factures?estat=vencuda" className="hover:underline">{plural(overdue.length, 'factura vençuda', 'factures vençudes')} per {money(sum(overdue, (d) => d.grandTotal - d.paidAmount))}</Link></li>
            )}
            {drafts.length > 0 && (
              <li className="flex gap-3"><FilePlus2 size={18} className="shrink-0 text-slate-500" />
                <Link to="/factures?estat=esborrany" className="hover:underline">{plural(drafts.length, 'esborrany', 'esborranys')} sense emetre</Link></li>
            )}
            {pendingRecords.length + rejected.length + overdue.length + drafts.length === 0 && (
              <li className="flex gap-3 text-slate-600"><CheckCircle2 size={18} className="text-emerald-600" /> Tot al dia.</li>
            )}
          </ul>
        </Card>
      </div>

      <Card title="Últimes factures" className="mt-6" actions={<Link to="/factures" className="text-sm font-medium text-brand-700 hover:underline">Veure-les totes</Link>}>
        <Table head={['Número', 'Client', 'Data', 'Total', 'Estat']}>
          {invoices.slice(0, 6).map((d) => (
            <tr key={d.id} className="cursor-pointer hover:bg-slate-50" onClick={() => navigate(`/factures/${d.id}`)}>
              <td className="whitespace-nowrap px-5 py-3 font-medium text-ink">{d.number}</td>
              <td className="px-5 py-3">{d.customerSnapshot?.legalName ?? '—'}</td>
              <td className="whitespace-nowrap px-5 py-3 text-slate-500">{date(d.issueDate)}</td>
              <td className="whitespace-nowrap px-5 py-3 tabular-nums">{money(d.grandTotal)}</td>
              <td className="px-5 py-3"><DocumentStatusBadge doc={d} /></td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
