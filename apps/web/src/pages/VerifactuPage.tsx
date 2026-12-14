import { CheckCircle2, Link2, RefreshCcw, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { RecordStateBadge } from '../components/badges';
import { Button, Card, Notice, PageHeader, StatCard, Table } from '../components/ui';
import { isDemo, live, repo } from '../data';
import { useAction, useCompany, useRecords } from '../data/hooks';
import { date } from '../lib/format';

export function VerifactuPage() {
  const { data: records = [] } = useRecords();
  const { data: company } = useCompany();
  const { can } = useAuth();
  const [showAll, setShowAll] = useState(false);
  const simulate = useAction(async () => repo.simulateSubmission?.());
  const correct = useAction(async (id: string) => live!.correctRecord(id));
  const [error, setError] = useState<string | null>(null);

  const ordered = [...records].sort((a, b) => a.chainSeq - b.chainSeq);
  const brokenAt = ordered.findIndex((r, i) => (i === 0 ? r.previousHash !== null : r.previousHash !== ordered[i - 1]!.hash));
  const pending = records.filter((r) => r.state === 'pending').length;
  const errors = records.filter((r) => r.state === 'Incorrecto' || r.state === 'AceptadoConErrores').length;
  const visible = showAll ? records : records.slice(0, 15);

  return (
    <>
      <PageHeader title="VERI*FACTU" description="Registres de facturació encadenats i el seu estat a l'AEAT."
        actions={isDemo && can('issue') && pending > 0 && (
          <Button onClick={() => simulate.mutate(undefined)}><RefreshCcw size={16} /> Simular enviament</Button>
        )} />
      {isDemo && (
        <div className="mb-5"><Notice tone="amber">
          Mode demostració: les empremtes es calculen amb el format oficial de l'AEAT, però no s'envia res.
        </Notice></div>
      )}
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Registres a la cadena" value={String(records.length)} hint={`NIF ${company?.nif ?? ''}`} />
        <StatCard label="Pendents d'enviar" value={String(pending)} tone={pending ? 'amber' : 'green'} hint="Reintents com a mínim cada hora" />
        <StatCard label="Amb errors" value={String(errors)} tone={errors ? 'amber' : 'green'} hint="Cal esmenar-los amb un registre nou" />
        <StatCard label="Entorn" value={company?.aeatEnv === 'prod' ? 'Producció' : 'Proves'} hint={company?.aeatEnv === 'prod' ? 'www1.agenciatributaria.gob.es' : 'prewww1.aeat.es'} tone="blue" />
      </div>

      {error && <div className="mb-5"><Notice tone="red">{error}</Notice></div>}
      <Card className="mb-6">
        <div className="flex items-start gap-3">
          {brokenAt === -1
            ? <><CheckCircle2 className="mt-0.5 shrink-0 text-emerald-600" size={20} /><div><p className="font-medium text-ink">Cadena íntegra</p>
              <p className="text-sm text-slate-500">Cada registre conté l'empremta de l'anterior, des de la baula 1 fins a la {records.length}.</p></div></>
            : <><ShieldCheck className="mt-0.5 shrink-0 text-red-600" size={20} /><div><p className="font-medium text-red-700">Cadena trencada a la baula {ordered[brokenAt]!.chainSeq}</p>
              <p className="text-sm text-slate-500">Cal revisar-ho: l'aplicació bloquejarà noves emissions fins que es resolgui.</p></div></>}
        </div>
      </Card>

      <Card title="Historial de registres" actions={records.length > 15 && <Button size="sm" variant="ghost" onClick={() => setShowAll(!showAll)}>{showAll ? 'Mostrar menys' : `Mostrar els ${records.length}`}</Button>}>
        <Table head={['Baula', 'Tipus', 'Factura', 'Data factura', 'Generat', 'Empremta', 'Estat AEAT']}>
          {visible.map((r) => (
            <tr key={r.id}>
              <td className="px-5 py-3 tabular-nums text-slate-500">{r.chainSeq}</td>
              <td className="px-5 py-3">{r.recordType === 'alta' ? 'Alta' : 'Anul·lació'}</td>
              <td className="px-5 py-3 font-medium"><Link to={`/factures/${r.documentId}`} className="text-brand-700 hover:underline">{r.invoiceNumber}</Link></td>
              <td className="px-5 py-3 text-slate-500">{date(r.invoiceDate)}</td>
              <td className="whitespace-nowrap px-5 py-3 text-slate-500">{new Date(r.generatedAt).toLocaleString('ca-ES')}</td>
              <td className="px-5 py-3 font-mono text-xs" title={r.hash}>
                <span className="inline-flex items-center gap-1"><Link2 size={12} className="text-slate-400" />{r.hash.slice(0, 12)}…</span>
              </td>
              <td className="px-5 py-3">
                <div className="flex flex-col items-start gap-1">
                  <RecordStateBadge state={r.state} simulated={r.simulated && r.state !== 'pending'} />
                  {r.errorDescription && <span className="max-w-xs text-xs text-slate-500">{r.errorDescription}</span>}
                  {live && can('settings') && (r.state === 'Incorrecto' || r.state === 'AceptadoConErrores') && (
                    <Button size="sm" variant="ghost" onClick={async () => { setError(null); try { await correct.mutateAsync(r.id); } catch (e) { setError((e as Error).message); } }}>Esmenar</Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
