import type { Document, RecordState } from '../data/types';
import { Badge } from './ui';

export function DocumentStatusBadge({ doc }: { doc: Document }) {
  if (doc.status === 'draft') return <Badge>Esborrany</Badge>;
  if (doc.status === 'cancelled') return <Badge tone="red">Anul·lada</Badge>;
  if (doc.status === 'converted') return <Badge tone="blue">Convertit</Badge>;
  if (doc.kind === 'quote' || doc.kind === 'delivery_note') return <Badge tone="blue">Emès</Badge>;
  if (doc.paymentStatus === 'paid') return <Badge tone="green">Cobrada</Badge>;
  if (doc.paymentStatus === 'partial') return <Badge tone="amber">Cobrament parcial</Badge>;
  const overdue = doc.dueDate && doc.dueDate < new Date().toISOString().slice(0, 10);
  return overdue ? <Badge tone="red">Vençuda</Badge> : <Badge tone="amber">Pendent de cobrament</Badge>;
}

export function RecordStateBadge({ state, simulated }: { state: RecordState; simulated?: boolean }) {
  const suffix = simulated ? ' (simulat)' : '';
  if (state === 'Correcto') return <Badge tone="green">Acceptat{suffix}</Badge>;
  if (state === 'AceptadoConErrores') return <Badge tone="amber">Acceptat amb errors{suffix}</Badge>;
  if (state === 'Incorrecto') return <Badge tone="red">Rebutjat{suffix}</Badge>;
  return <Badge tone="slate">Pendent d'enviar</Badge>;
}
