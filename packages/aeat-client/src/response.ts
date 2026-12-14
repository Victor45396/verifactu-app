/**
 * Lectura de la resposta (RespuestaSuministro.xsd) o d'un SOAP Fault.
 */
import { XMLParser } from 'fast-xml-parser';

export type GlobalState = 'Correcto' | 'ParcialmenteCorrecto' | 'Incorrecto';
export type LineState = 'Correcto' | 'AceptadoConErrores' | 'Incorrecto';

export interface ResponseLine {
  issuerNif: string;
  invoiceNumber: string;
  /** DD-MM-AAAA */
  invoiceDate: string;
  operation: 'Alta' | 'Anulacion';
  subsanacion: boolean;
  state: LineState;
  errorCode: string | null;
  errorDescription: string | null;
  /** Si l'AEAT el rebutja per duplicat: estat del registre que ja té. */
  duplicate: { state: 'Correcta' | 'AceptadaConErrores' | 'Anulada'; errorCode: string | null; errorDescription: string | null } | null;
}

export type ParsedResponse =
  | { kind: 'response'; csv: string | null; waitSeconds: number; state: GlobalState; lines: ResponseLine[] }
  | { kind: 'fault'; code: string; message: string };

const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => name === 'RespuestaLinea',
});

const str = (v: unknown): string | null => (v === undefined || v === null || v === '' ? null : String(v));

export function parseResponse(xml: string): ParsedResponse {
  const doc = parser.parse(xml) as Record<string, any>;
  const body = doc?.Envelope?.Body;
  if (!body) throw new Error('Resposta sense cos SOAP');
  if (body.Fault) {
    return { kind: 'fault', code: String(body.Fault.faultcode ?? ''), message: String(body.Fault.faultstring ?? '') };
  }
  const r = body.RespuestaRegFactuSistemaFacturacion;
  if (!r) throw new Error('Resposta SOAP sense RespuestaRegFactuSistemaFacturacion');
  const state = String(r.EstadoEnvio) as GlobalState;
  if (!['Correcto', 'ParcialmenteCorrecto', 'Incorrecto'].includes(state)) throw new Error(`EstadoEnvio desconegut: ${state}`);
  const lines: ResponseLine[] = (r.RespuestaLinea ?? []).map((l: any): ResponseLine => ({
    issuerNif: String(l.IDFactura?.IDEmisorFactura ?? ''),
    invoiceNumber: String(l.IDFactura?.NumSerieFactura ?? ''),
    invoiceDate: String(l.IDFactura?.FechaExpedicionFactura ?? ''),
    operation: String(l.Operacion?.TipoOperacion) === 'Anulacion' ? 'Anulacion' : 'Alta',
    subsanacion: String(l.Operacion?.Subsanacion ?? 'N') === 'S',
    state: String(l.EstadoRegistro) as LineState,
    errorCode: str(l.CodigoErrorRegistro),
    errorDescription: str(l.DescripcionErrorRegistro),
    duplicate: l.RegistroDuplicado ? {
      state: String(l.RegistroDuplicado.EstadoRegistroDuplicado) as 'Correcta' | 'AceptadaConErrores' | 'Anulada',
      errorCode: str(l.RegistroDuplicado.CodigoErrorRegistro),
      errorDescription: str(l.RegistroDuplicado.DescripcionErrorRegistro),
    } : null,
  }));
  const wait = Number.parseInt(String(r.TiempoEsperaEnvio ?? ''), 10);
  return { kind: 'response', csv: str(r.CSV), waitSeconds: Number.isFinite(wait) ? wait : 60, state, lines };
}
