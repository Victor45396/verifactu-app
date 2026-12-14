import { Download } from 'lucide-react';
import { useState } from 'react';
import { Button, Card, Field, Input, Notice, PageHeader, StatCard, Table, Tabs } from '../components/ui';
import { live } from '../data';
import { useCustomers, useDocuments, useExpenses, useProducts } from '../data/hooks';
import { isFiscalKind } from '../data/types';
import { date, money, pct } from '../lib/format';
import { computeTotals, lineBase, pendingOf, round2 } from '../lib/totals';

type View = 'periode' | 'iva' | 'clients' | 'productes' | 'pendents';

/** Exporta files a CSV (separador ;, compatible amb Excel en català). */
function downloadCsv(name: string, rows: (string | number)[][]) {
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  URL.revokeObjectURL(url);
}

const n = (v: number) => v.toFixed(2).replace('.', ',');

export function ReportsPage() {
  const year = new Date().getFullYear();
  const [view, setView] = useState<View>('periode');
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-12-31`);
  const { data: docs = [] } = useDocuments();
  const { data: expenses = [] } = useExpenses();
  const { data: products = [] } = useProducts();
  const { data: customers = [] } = useCustomers();

  const invoices = docs.filter((d) => isFiscalKind(d.kind) && d.status === 'issued' && d.issueDate! >= from && d.issueDate! <= to);
  const base = round2(invoices.reduce((a, d) => a + d.baseTotal, 0));
  const tax = round2(invoices.reduce((a, d) => a + d.taxTotal, 0));
  const total = round2(invoices.reduce((a, d) => a + d.grandTotal, 0));

  const quarters = [0, 1, 2, 3].map((q) => {
    const inQ = docs.filter((d) => isFiscalKind(d.kind) && d.status === 'issued' && d.issueDate?.startsWith(String(year)) && Math.floor((Number(d.issueDate.slice(5, 7)) - 1) / 3) === q);
    const buckets = new Map<number, { base: number; tax: number }>();
    for (const d of inQ) for (const b of computeTotals(d.lines).buckets) {
      const x = buckets.get(b.rate) ?? { base: 0, tax: 0 };
      buckets.set(b.rate, { base: round2(x.base + b.base), tax: round2(x.tax + b.tax) });
    }
    const exp = expenses.filter((e) => e.deductible && e.issueDate.startsWith(String(year)) && Math.floor((Number(e.issueDate.slice(5, 7)) - 1) / 3) === q);
    const repercutit = round2([...buckets.values()].reduce((a, b) => a + b.tax, 0));
    const suportat = round2(exp.reduce((a, e) => a + e.taxTotal, 0));
    return { q: q + 1, buckets: [...buckets.entries()].sort((a, b) => b[0] - a[0]), repercutit, suportat, resultat: round2(repercutit - suportat) };
  });

  const byCustomer = [...invoices.reduce((m, d) => m.set(d.customerId ?? '—', (m.get(d.customerId ?? '—') ?? 0) + d.baseTotal), new Map<string, number>())]
    .map(([id, v]) => ({ name: customers.find((c) => c.id === id)?.legalName ?? 'Sense client', base: round2(v) })).sort((a, b) => b.base - a.base);
  const byProduct = [...invoices.flatMap((d) => d.lines).reduce((m, l) => {
    const key = l.productId ?? l.description;
    const x = m.get(key) ?? { qty: 0, base: 0 };
    return m.set(key, { qty: x.qty + l.quantity, base: round2(x.base + lineBase(l)) });
  }, new Map<string, { qty: number; base: number }>())]
    .map(([k, v]) => ({ name: products.find((p) => p.id === k)?.name ?? k, ...v })).sort((a, b) => b.base - a.base);
  const unpaid = docs.filter((d) => isFiscalKind(d.kind) && d.status === 'issued' && d.paymentStatus !== 'paid').sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''));

  return (
    <>
      <PageHeader title="Informes" description="Facturació, IVA, clients i productes. Exportació a CSV compatible amb Excel." />
      <Tabs value={view} onChange={setView} items={[
        { value: 'periode', label: 'Facturació per període' }, { value: 'iva', label: `IVA trimestral ${year}` },
        { value: 'clients', label: 'Clients' }, { value: 'productes', label: 'Productes' }, { value: 'pendents', label: 'Pendents de cobrament' },
      ]} />
      {view !== 'iva' && view !== 'pendents' && (
        <div className="mb-5 flex flex-wrap items-end gap-3">
          <Field label="Des de">{(id) => <Input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
          <Field label="Fins a">{(id) => <Input id={id} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
        </div>
      )}

      {view === 'periode' && (
        <>
          <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <StatCard label="Base imposable" value={money(base)} hint={`${invoices.length} factures`} />
            <StatCard label="IVA repercutit" value={money(tax)} tone="green" />
            <StatCard label="Total facturat" value={money(total)} tone="blue" />
          </div>
          <Card title="Factures del període" actions={<Button size="sm" onClick={() => downloadCsv(`facturacio_${from}_${to}.csv`, [
            ['Número', 'Data', 'Client', 'NIF', 'Base', 'IVA', 'Total'],
            ...invoices.map((d) => [d.number!, d.issueDate!, d.customerSnapshot?.legalName ?? '', d.customerSnapshot?.nif ?? '', n(d.baseTotal), n(d.taxTotal), n(d.grandTotal)]),
          ])}><Download size={14} /> CSV</Button>}>
            <Table head={['Número', 'Data', 'Client', 'Base', 'IVA', 'Total']}>
              {invoices.map((d) => (
                <tr key={d.id}><td className="px-5 py-2.5 font-medium">{d.number}</td><td className="px-5 py-2.5">{date(d.issueDate)}</td>
                  <td className="px-5 py-2.5">{d.customerSnapshot?.legalName}</td><td className="px-5 py-2.5 tabular-nums">{money(d.baseTotal)}</td>
                  <td className="px-5 py-2.5 tabular-nums">{money(d.taxTotal)}</td><td className="px-5 py-2.5 tabular-nums">{money(d.grandTotal)}</td></tr>
              ))}
            </Table>
          </Card>
        </>
      )}

      {view === 'iva' && (
        <>
          <div className="mb-4"><Notice>Resum orientatiu per preparar el model 303. Revisa'l amb la teva gestoria abans de presentar-lo.</Notice></div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {quarters.map((q) => (
              <Card key={q.q} title={`${q.q}r trimestre`}>
                <dl className="flex flex-col gap-1.5 text-sm">
                  {q.buckets.map(([rate, b]) => (
                    <div key={rate} className="flex justify-between"><dt className="text-slate-500">Base al {pct(rate)}: {money(b.base)}</dt><dd className="tabular-nums">{money(b.tax)}</dd></div>
                  ))}
                  <div className="flex justify-between border-t border-slate-100 pt-1.5"><dt>IVA repercutit</dt><dd className="tabular-nums">{money(q.repercutit)}</dd></div>
                  <div className="flex justify-between"><dt>IVA suportat deduïble</dt><dd className="tabular-nums">−{money(q.suportat)}</dd></div>
                  <div className="flex justify-between font-semibold text-ink"><dt>Resultat</dt><dd className="tabular-nums">{money(q.resultat)}</dd></div>
                </dl>
              </Card>
            ))}
          </div>
        </>
      )}

      {view === 'clients' && (
        <Card title="Clients amb més facturació" actions={<Button size="sm" onClick={() => downloadCsv('clients.csv', [['Client', 'Base'], ...byCustomer.map((c) => [c.name, n(c.base)])])}><Download size={14} /> CSV</Button>}>
          <Table head={['#', 'Client', 'Base imposable', '% del total']}>
            {byCustomer.map((c, i) => (
              <tr key={c.name}><td className="px-5 py-2.5 text-slate-400">{i + 1}</td><td className="px-5 py-2.5 font-medium">{c.name}</td>
                <td className="px-5 py-2.5 tabular-nums">{money(c.base)}</td><td className="px-5 py-2.5">{base ? pct(round2((c.base / base) * 100)) : '—'}</td></tr>
            ))}
          </Table>
        </Card>
      )}

      {view === 'productes' && (
        <Card title="Productes i serveis més venuts" actions={<Button size="sm" onClick={() => downloadCsv('productes.csv', [['Producte', 'Unitats', 'Base'], ...byProduct.map((p) => [p.name, p.qty, n(p.base)])])}><Download size={14} /> CSV</Button>}>
          <Table head={['#', 'Producte', 'Unitats', 'Base imposable']}>
            {byProduct.map((p, i) => (
              <tr key={p.name}><td className="px-5 py-2.5 text-slate-400">{i + 1}</td><td className="px-5 py-2.5 font-medium">{p.name}</td>
                <td className="px-5 py-2.5 tabular-nums">{p.qty}</td><td className="px-5 py-2.5 tabular-nums">{money(p.base)}</td></tr>
            ))}
          </Table>
        </Card>
      )}

      {view === 'pendents' && (
        <Card title="Factures pendents de cobrament" actions={<Button size="sm" onClick={() => downloadCsv('pendents.csv', [['Número', 'Client', 'Venciment', 'Pendent'], ...unpaid.map((d) => [d.number!, d.customerSnapshot?.legalName ?? '', d.dueDate ?? '', n(pendingOf(d))])])}><Download size={14} /> CSV</Button>}>
          <Table head={['Número', 'Client', 'Venciment', 'Pendent']}>
            {unpaid.map((d) => (
              <tr key={d.id}><td className="px-5 py-2.5 font-medium">{d.number}</td><td className="px-5 py-2.5">{d.customerSnapshot?.legalName}</td>
                <td className="px-5 py-2.5">{date(d.dueDate)}</td><td className="px-5 py-2.5 tabular-nums">{money(pendingOf(d))}</td></tr>
            ))}
          </Table>
        </Card>
      )}
      {live ? (
        <Card className="mt-6" title="Exportacions oficials (Excel)">
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void live!.download(`/exports/documents.xlsx?from=${from}&to=${to}`, `llibre-factures_${from}_${to}.xlsx`)}><Download size={14} /> Llibre de factures emeses</Button>
            {[1, 2, 3, 4].map((q) => (
              <Button key={q} onClick={() => void live!.download(`/reports/vat?year=${year}&quarter=${q}&format=xlsx`, `iva_${year}_T${q}.xlsx`)}><Download size={14} /> IVA {q}T {year}</Button>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-500">Calculats al servidor amb les dades de les factures emeses, tal com consten als registres.</p>
        </Card>
      ) : <p className="mt-4 text-xs text-slate-500">En mode demostració, les exportacions són en CSV.</p>}
    </>
  );
}
