import { Plus, Save, Send, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { Button, Card, Field, Input, Modal, Notice, PageHeader, Select, Textarea } from '../components/ui';
import { repo } from '../data';
import { emptyDocument, uid } from '../data/demo';
import { useAction, useCustomers, useDocument, useProducts, useSeries, useTaxRates } from '../data/hooks';
import { KIND_LABELS, isFiscalKind, type Document, type DocumentKind, type DocumentLine } from '../data/types';
import { money, pct } from '../lib/format';
import { computeTotals, lineBase } from '../lib/totals';
import type { DocumentSection } from './DocumentsPage';

const NEW_TITLES: Record<DocumentKind, string> = {
  invoice: 'Nova factura', simplified: 'Nova factura simplificada', rectifying: 'Nova factura rectificativa',
  quote: 'Nou pressupost', delivery_note: 'Nou albarà',
};

const newLine = (taxRate: number): DocumentLine => ({
  id: uid(), productId: null, description: '', quantity: 1, unitPrice: 0, discountPct: 0, taxRate, surchargeRate: 0,
});

/** Validacions mínimes abans d'emetre (RD 1619/2012 art. 6, 7 i 15). El servidor les tornarà a comprovar. */
export function validateForIssue(d: Document): string[] {
  const errors: string[] = [];
  if (d.lines.length === 0) errors.push('Afegeix almenys una línia.');
  if (d.lines.some((l) => !l.description.trim())) errors.push('Totes les línies necessiten una descripció.');
  if (d.kind === 'invoice' && !d.customerId) errors.push('Una factura completa necessita un client amb NIF i adreça.');
  if (isFiscalKind(d.kind) && !d.description.trim()) errors.push('Escriu una descripció general de l\'operació (apareix al registre VERI*FACTU).');
  if (d.kind === 'simplified') {
    const total = computeTotals(d.lines, d.withholdingPct).invoiceTotal;
    if (total > 3000) errors.push('Una factura simplificada no pot superar 3.000 € IVA inclòs (RD 1619/2012, art. 4.1).');
    else if (total > 400) errors.push('Atenció: per sobre de 400 € IVA inclòs només es pot emetre simplificada en els sectors de l\'art. 4.1 del RD 1619/2012.');
  }
  if (d.kind === 'rectifying' && !d.rectificationReason.trim()) errors.push('Indica la causa de la rectificació.');
  return errors;
}

export function DocumentEditor({ section, id, kind }: { section: DocumentSection; id?: string; kind?: DocumentKind }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const { data: existing } = useDocument(id);
  const { data: series = [] } = useSeries();
  const { data: customers = [] } = useCustomers();
  const { data: products = [] } = useProducts();
  const { data: rates = [] } = useTaxRates();
  const [doc, setDoc] = useState<Document | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = useAction((d: Document) => repo.saveDraft(d));
  const issue = useAction((docId: string) => repo.issueDocument(docId));
  const remove = useAction((docId: string) => repo.deleteDraft(docId));
  const defaultRate = rates.find((r) => r.isDefault)?.rate ?? 21;

  useEffect(() => {
    if (doc) return;
    if (id && existing) setDoc(existing);
    if (!id && kind && series.length) {
      const s = series.find((x) => x.kind === kind && x.isDefault) ?? series.find((x) => x.kind === kind);
      if (s) setDoc({ ...emptyDocument(kind, s.id), lines: [newLine(defaultRate)] });
    }
  }, [doc, id, existing, kind, series, defaultRate]);

  if (!doc) return <p className="text-sm text-slate-500">Carregant…</p>;
  const readOnly = !can('write');
  const totals = computeTotals(doc.lines, doc.withholdingPct);
  const issues = validateForIssue(doc);
  const blocking = issues.filter((m) => !m.startsWith('Atenció'));
  const kindSeries = series.filter((s) => s.kind === doc.kind && s.active);
  const set = (patch: Partial<Document>) => setDoc({ ...doc, ...patch });
  const setLine = (lineId: string, patch: Partial<DocumentLine>) =>
    set({ lines: doc.lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l)) });
  const pickProduct = (lineId: string, productId: string) => {
    const p = products.find((x) => x.id === productId);
    if (!p) return setLine(lineId, { productId: null });
    setLine(lineId, {
      productId: p.id, description: p.name, unitPrice: p.unitPrice, discountPct: p.discountPct,
      taxRate: rates.find((r) => r.id === p.taxRateId)?.rate ?? defaultRate,
    });
  };

  const onSave = async () => {
    setError(null);
    try {
      const saved = await save.mutateAsync(doc);
      setDoc(saved);
      if (!id) navigate(`${section.basePath}/${saved.id}`, { replace: true });
    } catch (e) { setError((e as Error).message); }
  };
  const onIssue = async () => {
    setError(null);
    try {
      const saved = await save.mutateAsync(doc);
      await issue.mutateAsync(saved.id);
      navigate(`${section.basePath}/${saved.id}`, { replace: true });
    } catch (e) { setError((e as Error).message); setConfirm(false); }
  };

  const rectified = doc.rectifiedDocumentId ? `Rectifica la factura vinculada (${doc.rectificationType === 'S' ? 'per substitució' : 'per diferències'})` : null;

  return (
    <>
      <PageHeader
        title={id ? `Esborrany · ${KIND_LABELS[doc.kind].singular}` : NEW_TITLES[doc.kind]}
        description="L'esborrany es pot modificar lliurement. En emetre'l es numera, es genera el registre VERI*FACTU i ja no es pot canviar."
        actions={!readOnly && (
          <>
            {id && <Button variant="ghost" onClick={async () => { await remove.mutateAsync(doc.id); navigate(section.basePath); }}><Trash2 size={16} /> Esborrar</Button>}
            <Button onClick={onSave} disabled={save.isPending}><Save size={16} /> Desar esborrany</Button>
            <Button variant="primary" onClick={() => setConfirm(true)} disabled={blocking.length > 0}><Send size={16} /> Emetre</Button>
          </>
        )}
      />
      {error && <div className="mb-4"><Notice tone="red">{error}</Notice></div>}
      {rectified && <div className="mb-4"><Notice>{rectified}. Les quantitats negatives resten de l'original.</Notice></div>}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="flex flex-col gap-6 xl:col-span-2">
          <Card title="Dades generals">
            <fieldset disabled={readOnly} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Client" hint={doc.kind === 'simplified' ? 'Opcional a les simplificades' : undefined}>{(fid) => (
                <Select id={fid} value={doc.customerId ?? ''} onChange={(e) => set({ customerId: e.target.value || null })}>
                  <option value="">— Tria un client —</option>
                  {customers.filter((c) => !c.archived).map((c) => <option key={c.id} value={c.id}>{c.legalName} · {c.nif ?? c.idNumber}</option>)}
                </Select>
              )}</Field>
              <Field label="Sèrie">{(fid) => (
                <Select id={fid} value={doc.seriesId} onChange={(e) => set({ seriesId: e.target.value })}>
                  {kindSeries.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.description}</option>)}
                </Select>
              )}</Field>
              <Field label="Data de l'operació" hint="Si és diferent de la data d'emissió">{(fid) => (
                <Input id={fid} type="date" value={doc.operationDate ?? ''} onChange={(e) => set({ operationDate: e.target.value || null })} />
              )}</Field>
              <Field label="Data de venciment">{(fid) => (
                <Input id={fid} type="date" value={doc.dueDate ?? ''} onChange={(e) => set({ dueDate: e.target.value || null })} />
              )}</Field>
              <Field label="Descripció de l'operació" className="sm:col-span-2" hint="Màxim 500 caràcters. S'envia a l'AEAT com a DescripcionOperacion.">{(fid) => (
                <Input id={fid} maxLength={500} value={doc.description} onChange={(e) => set({ description: e.target.value })} />
              )}</Field>
              {doc.kind === 'rectifying' && (
                <>
                  <Field label="Tipus de rectificació">{(fid) => (
                    <Select id={fid} value={doc.rectificationType ?? 'I'} onChange={(e) => set({ rectificationType: e.target.value as 'S' | 'I' })}>
                      <option value="I">Per diferències</option><option value="S">Per substitució</option>
                    </Select>
                  )}</Field>
                  <Field label="Causa de la rectificació">{(fid) => (
                    <Input id={fid} value={doc.rectificationReason} onChange={(e) => set({ rectificationReason: e.target.value })} placeholder="Ex.: error en el preu unitari" />
                  )}</Field>
                </>
              )}
            </fieldset>
          </Card>

          <Card title="Línies" actions={!readOnly && <Button size="sm" onClick={() => set({ lines: [...doc.lines, newLine(defaultRate)] })}><Plus size={14} /> Afegir línia</Button>}>
            <fieldset disabled={readOnly} className="flex flex-col gap-4">
              {doc.lines.map((l, i) => (
                <div key={l.id} className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-12">
                  <div className="col-span-2 sm:col-span-4">
                    <label className="text-xs text-slate-500" htmlFor={`p-${l.id}`}>Producte</label>
                    <Select id={`p-${l.id}`} value={l.productId ?? ''} onChange={(e) => pickProduct(l.id, e.target.value)}>
                      <option value="">Lliure</option>
                      {products.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </Select>
                  </div>
                  <div className="col-span-2 sm:col-span-8">
                    <label className="text-xs text-slate-500" htmlFor={`d-${l.id}`}>Descripció de la línia {i + 1}</label>
                    <Input id={`d-${l.id}`} value={l.description} onChange={(e) => setLine(l.id, { description: e.target.value })} />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-xs text-slate-500" htmlFor={`q-${l.id}`}>Quantitat</label>
                    <Input id={`q-${l.id}`} type="number" step="any" value={l.quantity} onChange={(e) => setLine(l.id, { quantity: Number(e.target.value) })} />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="text-xs text-slate-500" htmlFor={`u-${l.id}`}>Preu (€)</label>
                    <Input id={`u-${l.id}`} type="number" step="any" value={l.unitPrice} onChange={(e) => setLine(l.id, { unitPrice: Number(e.target.value) })} />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-xs text-slate-500" htmlFor={`k-${l.id}`}>Dte. %</label>
                    <Input id={`k-${l.id}`} type="number" min={0} max={100} value={l.discountPct} onChange={(e) => setLine(l.id, { discountPct: Number(e.target.value) })} />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-xs text-slate-500" htmlFor={`t-${l.id}`}>IVA</label>
                    <Select id={`t-${l.id}`} value={l.taxRate} onChange={(e) => setLine(l.id, { taxRate: Number(e.target.value) })}>
                      {[...new Set(rates.filter((r) => r.active).map((r) => r.rate))].map((r) => <option key={r} value={r}>{pct(r)}</option>)}
                    </Select>
                  </div>
                  <div className="col-span-2 flex items-end justify-between gap-2 sm:col-span-3">
                    <p className="pb-2 text-sm tabular-nums text-slate-700">{money(lineBase(l))}</p>
                    {!readOnly && doc.lines.length > 1 && (
                      <button type="button" className="rounded p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Treure la línia ${i + 1}`}
                        onClick={() => set({ lines: doc.lines.filter((x) => x.id !== l.id) })}><Trash2 size={16} /></button>
                    )}
                  </div>
                </div>
              ))}
            </fieldset>
          </Card>

          <Card title="Notes">
            <Textarea aria-label="Notes" disabled={readOnly} value={doc.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Condicions de pagament, observacions…" />
          </Card>
        </div>

        <div className="flex flex-col gap-6">
          <Card title="Totals">
            <dl className="flex flex-col gap-2 text-sm">
              <div className="flex justify-between"><dt className="text-slate-500">Base imposable</dt><dd className="tabular-nums">{money(totals.base)}</dd></div>
              {totals.buckets.map((b) => (
                <div key={`${b.rate}-${b.surchargeRate}`} className="flex justify-between">
                  <dt className="text-slate-500">IVA {pct(b.rate)} s/ {money(b.base)}</dt><dd className="tabular-nums">{money(b.tax)}</dd>
                </div>
              ))}
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500"><label htmlFor="irpf">Retenció IRPF (%)</label></dt>
                <dd className="flex shrink-0 items-center gap-2">
                  <Input id="irpf" type="number" min={0} max={100} disabled={readOnly} className="h-8 w-20" value={doc.withholdingPct}
                    onChange={(e) => set({ withholdingPct: Number(e.target.value) })} />
                  <span className="w-24 text-right tabular-nums">−{money(totals.withholding)}</span>
                </dd>
              </div>
              <div className="mt-2 flex justify-between border-t border-slate-200 pt-3 text-base font-semibold text-ink">
                <dt>Total factura</dt><dd className="tabular-nums">{money(totals.invoiceTotal)}</dd>
              </div>
              {totals.withholding !== 0 && (
                <div className="flex justify-between font-medium text-ink"><dt>Total a cobrar</dt><dd className="tabular-nums">{money(totals.payable)}</dd></div>
              )}
            </dl>
            <p className="mt-3 text-xs text-slate-500">Càlcul previ. El motor de facturació el confirma en emetre.</p>
          </Card>
          {issues.length > 0 && (
            <Card title="Abans d'emetre">
              <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-slate-700">{issues.map((m) => <li key={m}>{m}</li>)}</ul>
            </Card>
          )}
        </div>
      </div>

      <Modal open={confirm} onClose={() => setConfirm(false)} title={`Emetre ${KIND_LABELS[doc.kind].singular.toLowerCase()}`}
        footer={<><Button onClick={() => setConfirm(false)}>Cancel·lar</Button><Button variant="primary" onClick={onIssue} disabled={issue.isPending}>Emetre definitivament</Button></>}>
        <div className="flex flex-col gap-3 text-sm text-slate-700">
          <p>Total factura: <strong className="tabular-nums">{money(totals.invoiceTotal)}</strong>{totals.withholding !== 0 && <> · a cobrar: <strong className="tabular-nums">{money(totals.payable)}</strong></>}.</p>
          {isFiscalKind(doc.kind) ? (
            <p>En emetre, la factura rep un número definitiu, es genera el registre de facturació encadenat i s'envia a l'AEAT. Després ja no es pot modificar ni esborrar: per corregir-la caldrà una factura rectificativa o anul·lar-la.</p>
          ) : (
            <p>El document rep un número definitiu. Més endavant el podràs convertir en factura.</p>
          )}
        </div>
      </Modal>
    </>
  );
}
