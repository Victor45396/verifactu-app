import { ArrowLeft, Ban, CreditCard, FileDiff, FileDown, FileOutput, Mail, Printer } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { DocumentStatusBadge, RecordStateBadge } from '../components/badges';
import { QrCode } from '../components/QrCode';
import { Button, Card, Field, Input, Modal, Notice, Select } from '../components/ui';
import { live, repo } from '../data';
import { useAction, useBankAccounts, useCompany, useDocument, usePayments, useRecords } from '../data/hooks';
import { KIND_LABELS, isFiscalKind, type DocumentKind, type Payment } from '../data/types';
import { date, money, pct, today } from '../lib/format';
import { qrUrl } from '../lib/qr';
import { computeTotals, lineBase, payableOf, pendingOf } from '../lib/totals';
import { DocumentEditor } from './DocumentEditor';
import type { DocumentSection } from './DocumentsPage';

export function DocumentRoute({ section }: { section: DocumentSection }) {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { data: doc, isLoading } = useDocument(id === 'nova' ? undefined : id);
  if (id === 'nova') {
    const kind = (params.get('tipus') as DocumentKind | null) ?? section.creatable[0]!;
    return <DocumentEditor key={`new-${kind}`} section={section} kind={kind} />;
  }
  if (isLoading) return <p className="text-sm text-slate-500">Carregant…</p>;
  if (!doc) return <Notice tone="red">Aquest document no existeix.</Notice>;
  if (doc.status === 'draft') return <DocumentEditor key={doc.id} section={section} id={doc.id} />;
  return <DocumentDetail section={section} id={doc.id} />;
}

function DocumentDetail({ section, id }: { section: DocumentSection; id: string }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const { data: doc } = useDocument(id);
  const { data: company } = useCompany();
  const { data: banks = [] } = useBankAccounts();
  const { data: payments = [] } = usePayments(id);
  const { data: records = [] } = useRecords();
  const [payOpen, setPayOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState(today());
  const [method, setMethod] = useState<Payment['method']>('transfer');
  const addPayment = useAction((p: Omit<Payment, 'id'>) => repo.addPayment(p));
  const cancel = useAction((a: { id: string; reason: string }) => repo.cancelDocument(a.id, a.reason));
  const [reason, setReason] = useState('');
  const [mailOpen, setMailOpen] = useState(false);
  const [mailTo, setMailTo] = useState('');
  const [notice, setNotice] = useState<{ tone: 'red' | 'green'; text: string } | null>(null);
  const tryIt = async (fn: () => Promise<unknown>, ok?: string) => {
    setNotice(null);
    try { await fn(); if (ok) setNotice({ tone: 'green', text: ok }); } catch (e) { setNotice({ tone: 'red', text: (e as Error).message }); }
  };
  const rectify = useAction((docId: string) => repo.createRectifyingDraft(docId));
  const convert = useAction((docId: string) => repo.convertToInvoiceDraft(docId));

  if (!doc || !company) return <p className="text-sm text-slate-500">Carregant…</p>;
  const fiscal = isFiscalKind(doc.kind);
  const totals = computeTotals(doc.lines, doc.withholdingPct);
  const docRecords = records.filter((r) => r.documentId === doc.id).sort((a, b) => a.chainSeq - b.chainSeq);
  const alta = docRecords.find((r) => r.recordType === 'alta');
  const bank = banks.find((b) => b.isDefault);
  const pending = pendingOf(doc);

  return (
    <>
      {notice && <div className="mb-4 no-print"><Notice tone={notice.tone}>{notice.text}</Notice></div>}
      <div className="mb-6 flex flex-col gap-3 no-print sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <Link to={section.basePath} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Tornar"><ArrowLeft size={18} /></Link>
          <div>
            <h1 className="flex items-center gap-3 text-2xl font-semibold text-ink">{doc.number} <DocumentStatusBadge doc={doc} /></h1>
            <p className="text-sm text-slate-500">{KIND_LABELS[doc.kind].singular} · {doc.customerSnapshot?.legalName ?? 'Sense destinatari'}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => window.print()}><Printer size={16} /> Imprimir o PDF</Button>
          {live && <Button onClick={() => tryIt(() => live!.download(`/documents/${doc.id}/pdf`, `${doc.number ?? 'document'}.pdf`))}><FileDown size={16} /> PDF oficial</Button>}
          {live && can('write')
            ? <Button onClick={() => setMailOpen(true)}><Mail size={16} /> Enviar</Button>
            : !live && <Button disabled title="En mode demostració no s'envien correus"><Mail size={16} /> Enviar</Button>}
          {can('write') && fiscal && doc.status === 'issued' && pending > 0 && (
            <Button onClick={() => { setAmount(String(pending)); setPayOpen(true); }}><CreditCard size={16} /> Registrar cobrament</Button>
          )}
          {can('issue') && fiscal && doc.status === 'issued' && (
            <>
              <Button onClick={async () => { const d = await rectify.mutateAsync(doc.id); navigate(`/factures/${d.id}`); }}><FileDiff size={16} /> Rectificar</Button>
              <Button variant="ghost" className="text-red-600" onClick={() => setCancelOpen(true)}><Ban size={16} /> Anul·lar</Button>
            </>
          )}
          {can('write') && !fiscal && doc.status === 'issued' && (
            <Button variant="primary" onClick={async () => { const d = await convert.mutateAsync(doc.id); navigate(`/factures/${d.id}`); }}><FileOutput size={16} /> Convertir en factura</Button>
          )}
        </div>
      </div>

      {doc.status === 'cancelled' && <div className="mb-4 no-print"><Notice tone="red">Factura anul·lada. Es conserva amb el seu registre d'alta i el registre d'anul·lació.</Notice></div>}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <article className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10 xl:col-span-2 print:border-0 print:shadow-none" aria-label="Vista de la factura">
          <header className="flex flex-col justify-between gap-6 sm:flex-row">
            <div>
              {company.logoDataUrl ? <img src={company.logoDataUrl} alt={`Logotip de ${company.legalName}`} className="mb-3 h-12" /> : null}
              <p className="text-lg font-semibold text-ink">{company.legalName}</p>
              <p className="text-sm text-slate-600">NIF {company.nif}</p>
              <p className="text-sm text-slate-600">{company.addressLine}, {company.postalCode} {company.city}</p>
            </div>
            <div className="sm:text-right">
              <p className="text-xs uppercase tracking-wider text-slate-500">{KIND_LABELS[doc.kind].singular}</p>
              <p className="text-xl font-semibold text-ink">{doc.number}</p>
              <p className="text-sm text-slate-600">Data d'expedició: {date(doc.issueDate)}</p>
              {doc.operationDate && doc.operationDate !== doc.issueDate && <p className="text-sm text-slate-600">Data de l'operació: {date(doc.operationDate)}</p>}
              {doc.dueDate && <p className="text-sm text-slate-600">Venciment: {date(doc.dueDate)}</p>}
            </div>
          </header>

          {doc.customerSnapshot && (
            <section className="mt-8 rounded-lg bg-slate-50 p-4 text-sm">
              <p className="text-xs uppercase tracking-wider text-slate-500">Destinatari</p>
              <p className="font-medium text-ink">{doc.customerSnapshot.legalName}</p>
              <p>NIF {doc.customerSnapshot.nif ?? '—'}</p>
              <p>{doc.customerSnapshot.addressLine}, {doc.customerSnapshot.postalCode} {doc.customerSnapshot.city}</p>
            </section>
          )}
          {doc.kind === 'rectifying' && (
            <p className="mt-4 text-sm text-slate-700">Factura rectificativa {doc.rectificationType === 'S' ? 'per substitució' : 'per diferències'}. Causa: {doc.rectificationReason}</p>
          )}

          <table className="mt-8 w-full text-sm">
            <thead>
              <tr className="border-b border-slate-300 text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 font-medium">Concepte</th>
                <th className="py-2 text-right font-medium">Quant.</th>
                <th className="hidden py-2 text-right font-medium sm:table-cell">Preu</th>
                <th className="hidden py-2 text-right font-medium sm:table-cell">Dte.</th>
                <th className="py-2 text-right font-medium">IVA</th>
                <th className="py-2 text-right font-medium">Import</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {doc.lines.map((l) => (
                <tr key={l.id}>
                  <td className="py-2.5">{l.description}</td>
                  <td className="whitespace-nowrap py-2.5 text-right tabular-nums">{l.quantity}</td>
                  <td className="hidden whitespace-nowrap py-2.5 text-right tabular-nums sm:table-cell">{money(l.unitPrice)}</td>
                  <td className="hidden whitespace-nowrap py-2.5 text-right sm:table-cell">{l.discountPct ? pct(l.discountPct) : ''}</td>
                  <td className="whitespace-nowrap py-2.5 text-right">{pct(l.taxRate)}</td>
                  <td className="whitespace-nowrap py-2.5 text-right tabular-nums">{money(lineBase(l))}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="mt-6 flex flex-col-reverse justify-between gap-6 sm:flex-row sm:items-end">
            {fiscal && (
              <div className="flex items-center gap-4">
                {alta && doc.number && doc.issueDate ? (
                  <a href={qrUrl(company.aeatEnv, { nif: company.nif, number: doc.number, isoDate: doc.issueDate, importeTotal: doc.grandTotal })}
                    target="_blank" rel="noreferrer" title="Verificar a la seu electrònica de l'AEAT">
                    <QrCode value={qrUrl(company.aeatEnv, { nif: company.nif, number: doc.number, isoDate: doc.issueDate, importeTotal: doc.grandTotal })}
                      className="h-[35mm] w-[35mm] shrink-0 [&>svg]:h-full [&>svg]:w-full" />
                  </a>
                ) : (
                  <div className="flex h-28 w-28 shrink-0 items-center justify-center border-2 border-dashed border-slate-300 p-2 text-center text-[10px] leading-tight text-slate-400">
                    El QR apareix en emetre la factura
                  </div>
                )}
                <div className="text-xs text-slate-600">
                  <p className="font-semibold tracking-wide text-ink">VERI*FACTU</p>
                  <p>Factura verificable en la sede electrónica de la AEAT</p>
                </div>
              </div>
            )}
            <dl className="ml-auto w-full max-w-xs text-sm">
              <div className="flex justify-between py-1"><dt className="text-slate-500">Base imposable</dt><dd className="tabular-nums">{money(totals.base)}</dd></div>
              {totals.buckets.map((b) => (
                <div key={b.rate} className="flex justify-between py-1"><dt className="text-slate-500">IVA {pct(b.rate)} s/ {money(b.base)}</dt><dd className="tabular-nums">{money(b.tax)}</dd></div>
              ))}
              {totals.withholding !== 0 && <div className="flex justify-between py-1"><dt className="text-slate-500">Retenció IRPF {pct(doc.withholdingPct)}</dt><dd className="tabular-nums">−{money(totals.withholding)}</dd></div>}
              <div className="mt-1 flex justify-between border-t border-slate-300 pt-2 text-base font-semibold text-ink"><dt>Total factura</dt><dd className="tabular-nums">{money(doc.grandTotal)}</dd></div>
              {totals.withholding !== 0 && <div className="flex justify-between py-1 font-medium text-ink"><dt>Total a cobrar</dt><dd className="tabular-nums">{money(payableOf(doc))}</dd></div>}
            </dl>
          </div>
          {bank && fiscal && <p className="mt-8 text-xs text-slate-500">Forma de pagament: transferència a {bank.iban.replace(/(.{4})/g, '$1 ').trim()}</p>}
          {doc.notes && <p className="mt-2 whitespace-pre-line text-xs text-slate-500">{doc.notes}</p>}
        </article>

        <div className="flex flex-col gap-6 no-print">
          {fiscal && (
            <Card title="Registre VERI*FACTU">
              {docRecords.length === 0 ? <p className="text-sm text-slate-500">Sense registre.</p> : (
                <ul className="flex flex-col gap-4 text-sm">
                  {docRecords.map((r) => (
                    <li key={r.id} className="flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-ink">{r.recordType === 'alta' ? 'Alta' : 'Anul·lació'} · baula {r.chainSeq}</span>
                        <RecordStateBadge state={r.state} simulated={r.simulated && r.state !== 'pending'} />
                      </div>
                      <p className="text-xs text-slate-500">Generat {new Date(r.generatedAt).toLocaleString('ca-ES')}</p>
                      <p className="break-all font-mono text-[11px] text-slate-600" title="Empremta SHA-256">{r.hash}</p>
                    </li>
                  ))}
                </ul>
              )}
              {alta && <Link to="/verifactu" className="mt-4 inline-block text-sm font-medium text-brand-700 hover:underline">Veure la cadena completa</Link>}
            </Card>
          )}
          {fiscal && (
            <Card title="Cobraments">
              {payments.length === 0 ? <p className="text-sm text-slate-500">Encara no s'ha cobrat.</p> : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {payments.map((p) => <li key={p.id} className="flex justify-between py-2"><span>{date(p.paidOn)}</span><span className="tabular-nums">{money(p.amount)}</span></li>)}
                </ul>
              )}
              <p className="mt-3 text-sm">Pendent: <strong className="tabular-nums">{money(Math.max(0, pending))}</strong></p>
            </Card>
          )}
        </div>
      </div>

      <Modal open={payOpen} onClose={() => setPayOpen(false)} title="Registrar cobrament"
        footer={<><Button onClick={() => setPayOpen(false)}>Cancel·lar</Button>
          <Button variant="primary" disabled={!(Number(amount) > 0)} onClick={async () => {
            await addPayment.mutateAsync({ documentId: doc.id, amount: Number(amount), paidOn, method });
            setPayOpen(false);
          }}>Desar</Button></>}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Import (€)">{(fid) => <Input id={fid} type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />}</Field>
          <Field label="Data">{(fid) => <Input id={fid} type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />}</Field>
          <Field label="Forma de pagament" className="sm:col-span-2">{(fid) => (
            <Select id={fid} value={method} onChange={(e) => setMethod(e.target.value as Payment['method'])}>
              <option value="transfer">Transferència</option><option value="card">Targeta</option><option value="cash">Efectiu</option>
              <option value="direct_debit">Domiciliació</option><option value="other">Altres</option>
            </Select>
          )}</Field>
        </div>
      </Modal>

      <Modal open={mailOpen} onClose={() => setMailOpen(false)} title={`Enviar ${doc.number} per correu`}
        footer={<><Button onClick={() => setMailOpen(false)}>Cancel·lar</Button>
          <Button variant="primary" disabled={!/^\S+@\S+\.\S+$/.test(mailTo)} onClick={async () => { setMailOpen(false); await tryIt(() => live!.emailDocument(doc.id, mailTo.trim()), `Enviat a ${mailTo.trim()}.`); }}>Enviar amb el PDF</Button></>}>
        <Field label="Correu del destinatari">{(fid) => <Input id={fid} type="email" value={mailTo} onChange={(e) => setMailTo(e.target.value)} />}</Field>
      </Modal>

      <Modal open={cancelOpen} onClose={() => setCancelOpen(false)} title={`Anul·lar la factura ${doc.number}`}
        footer={<><Button onClick={() => setCancelOpen(false)}>No anul·lar</Button>
          <Button variant="danger" disabled={reason.trim().length < 3} onClick={async () => { await tryIt(() => cancel.mutateAsync({ id: doc.id, reason: reason.trim() })); setCancelOpen(false); }}>Anul·lar definitivament</Button></>}>
        <div className="flex flex-col gap-3 text-sm text-slate-700">
          <Field label="Motiu (queda al registre d'activitat)">{(fid) => <Input id={fid} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />}</Field>
          <p>Es generarà un registre d'anul·lació encadenat i s'enviarà a l'AEAT. La factura no s'esborra: queda marcada com a anul·lada.</p>
          <p>Si la factura s'ha d'esmenar i no anul·lar del tot, fes servir <strong>Rectificar</strong>.</p>
        </div>
      </Modal>
    </>
  );
}
