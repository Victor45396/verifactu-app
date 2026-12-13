import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { Button, Card, Field, Input, Modal, PageHeader, StatCard, Table } from '../components/ui';
import { repo } from '../data';
import { uid } from '../data/demo';
import { useAction, useExpenses } from '../data/hooks';
import type { Expense } from '../data/types';
import { date, money, today } from '../lib/format';
import { round2 } from '../lib/totals';

const blank = (): Expense => ({
  id: uid(), supplierName: '', supplierNif: '', invoiceNumber: '', issueDate: today(), category: '', baseTotal: 0, taxTotal: 0, grandTotal: 0, deductible: true,
});

export function ExpensesPage() {
  const { data: expenses = [] } = useExpenses();
  const { can } = useAuth();
  const [editing, setEditing] = useState<Expense | null>(null);
  const save = useAction((e: Expense) => repo.saveExpense(e));
  const year = String(new Date().getFullYear());
  const thisYear = expenses.filter((e) => e.issueDate.startsWith(year));

  return (
    <>
      <PageHeader title="Despeses" description="Factures rebudes de proveïdors. No generen registres VERI*FACTU."
        actions={can('write') && <Button variant="primary" onClick={() => setEditing(blank())}><Plus size={16} /> Nova despesa</Button>} />
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label={`Despeses ${year}`} value={money(round2(thisYear.reduce((a, e) => a + e.baseTotal, 0)))} hint="Base imposable" />
        <StatCard label="IVA suportat" value={money(round2(thisYear.filter((e) => e.deductible).reduce((a, e) => a + e.taxTotal, 0)))} hint="Deduïble" tone="green" />
        <StatCard label="Nombre de factures" value={String(thisYear.length)} />
      </div>
      <Card>
        <Table head={['Data', 'Proveïdor', 'Núm. factura', 'Categoria', 'Base', 'IVA', 'Total']}>
          {expenses.map((e) => (
            <tr key={e.id} className={can('write') ? 'cursor-pointer hover:bg-slate-50' : ''} onClick={() => can('write') && setEditing(e)}>
              <td className="whitespace-nowrap px-5 py-3 text-slate-500">{date(e.issueDate)}</td>
              <td className="px-5 py-3 font-medium text-ink">{e.supplierName}</td>
              <td className="px-5 py-3">{e.invoiceNumber}</td>
              <td className="px-5 py-3 text-slate-500">{e.category}</td>
              <td className="px-5 py-3 tabular-nums">{money(e.baseTotal)}</td>
              <td className="px-5 py-3 tabular-nums">{money(e.taxTotal)}</td>
              <td className="px-5 py-3 tabular-nums">{money(e.grandTotal)}</td>
            </tr>
          ))}
        </Table>
      </Card>
      <Modal open={!!editing} onClose={() => setEditing(null)} title="Despesa"
        footer={<><Button onClick={() => setEditing(null)}>Cancel·lar</Button>
          <Button variant="primary" disabled={!editing?.supplierName.trim()} onClick={async () => {
            if (!editing) return;
            await save.mutateAsync({ ...editing, grandTotal: round2(editing.baseTotal + editing.taxTotal) });
            setEditing(null);
          }}>Desar</Button></>}>
        {editing && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Proveïdor" className="sm:col-span-2">{(id) => <Input id={id} value={editing.supplierName} onChange={(e) => setEditing({ ...editing, supplierName: e.target.value })} />}</Field>
            <Field label="NIF del proveïdor">{(id) => <Input id={id} value={editing.supplierNif} onChange={(e) => setEditing({ ...editing, supplierNif: e.target.value })} />}</Field>
            <Field label="Número de factura">{(id) => <Input id={id} value={editing.invoiceNumber} onChange={(e) => setEditing({ ...editing, invoiceNumber: e.target.value })} />}</Field>
            <Field label="Data">{(id) => <Input id={id} type="date" value={editing.issueDate} onChange={(e) => setEditing({ ...editing, issueDate: e.target.value })} />}</Field>
            <Field label="Categoria">{(id) => <Input id={id} value={editing.category} onChange={(e) => setEditing({ ...editing, category: e.target.value })} />}</Field>
            <Field label="Base imposable (€)">{(id) => <Input id={id} type="number" step="0.01" value={editing.baseTotal} onChange={(e) => setEditing({ ...editing, baseTotal: Number(e.target.value) })} />}</Field>
            <Field label="IVA (€)">{(id) => <Input id={id} type="number" step="0.01" value={editing.taxTotal} onChange={(e) => setEditing({ ...editing, taxTotal: Number(e.target.value) })} />}</Field>
          </div>
        )}
      </Modal>
    </>
  );
}
