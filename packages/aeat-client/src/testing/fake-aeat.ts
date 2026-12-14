/**
 * Servidor fals del servei VERI*FACTU per a proves automàtiques. Reprodueix el contracte del
 * WSDL: HTTPS amb certificat de client obligatori, SOAP 1.1, valida la petició amb l'XSD oficial
 * (xmllint) i respon segons RespuestaSuministro.xsd. No pretén reproduir les validacions de negoci
 * de l'AEAT: l'estat de cada registre el decideix la prova.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import { NS_LR, NS_SF } from '../envelope.js';
import type { TestPki } from './certs.js';

const NS_R = 'https://www2.agenciatributaria.gob.es/static_files/common/internet/dep/aplicaciones/es/aeat/tike/cont/ws/RespuestaSuministro.xsd';

export interface FakeRecord {
  operation: 'Alta' | 'Anulacion';
  issuerNif: string;
  invoiceNumber: string;
  invoiceDate: string;
  subsanacion: boolean;
}

export type Decision = { state: 'Correcto' } | { state: 'AceptadoConErrores' | 'Incorrecto'; code: string; description: string } | { state: 'Duplicado' };

export interface FakeAeatOptions {
  pki: TestPki;
  xsdDir: string;
  decide?: (r: FakeRecord, index: number) => Decision;
  waitSeconds?: number;
  /** Simula una caiguda: respon HTTP 503 aquest nombre de vegades. */
  failTimes?: number;
}

export interface FakeAeat {
  url: string;
  requests: { body: string; clientCn: string | null; records: FakeRecord[] }[];
  setFailTimes(n: number): void;
  setDecide(fn: (r: FakeRecord, i: number) => Decision): void;
  close(): Promise<void>;
}

const parser = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, parseTagValue: false, isArray: (n) => n === 'RegistroFactura' });

function validate(xsdDir: string, bodyXml: string): string | null {
  const f = join(mkdtempSync(join(tmpdir(), 'fake-aeat-')), 'req.xml');
  writeFileSync(f, `<?xml version="1.0" encoding="UTF-8"?>\n${bodyXml}`);
  try {
    execFileSync('xmllint', ['--noout', '--nonet', '--schema', join(xsdDir, 'SuministroLR.xsd'), f], { stdio: 'pipe' });
    return null;
  } catch (e) {
    return String((e as { stderr?: Buffer }).stderr ?? e).slice(0, 1000);
  }
}

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function responseXml(nif: string, name: string, records: FakeRecord[], decide: (r: FakeRecord, i: number) => Decision, wait: number): string {
  const decisions = records.map(decide);
  const bad = decisions.filter((d) => d.state === 'Incorrecto' || d.state === 'Duplicado').length;
  const global = bad === 0 ? 'Correcto' : bad === records.length ? 'Incorrecto' : 'ParcialmenteCorrecto';
  const lines = records.map((r, i) => {
    const d = decisions[i]!;
    const state = d.state === 'Duplicado' ? 'Incorrecto' : d.state;
    return `<tikR:RespuestaLinea>
<tikR:IDFactura><tik:IDEmisorFactura>${r.issuerNif}</tik:IDEmisorFactura><tik:NumSerieFactura>${esc(r.invoiceNumber)}</tik:NumSerieFactura><tik:FechaExpedicionFactura>${r.invoiceDate}</tik:FechaExpedicionFactura></tikR:IDFactura>
<tikR:Operacion><tik:TipoOperacion>${r.operation}</tik:TipoOperacion>${r.subsanacion ? '<tik:Subsanacion>S</tik:Subsanacion>' : ''}</tikR:Operacion>
<tikR:EstadoRegistro>${state}</tikR:EstadoRegistro>${'code' in d ? `<tikR:CodigoErrorRegistro>${d.code}</tikR:CodigoErrorRegistro><tikR:DescripcionErrorRegistro>${esc(d.description)}</tikR:DescripcionErrorRegistro>` : ''}${d.state === 'Duplicado' ? '<tikR:CodigoErrorRegistro>3000</tikR:CodigoErrorRegistro><tikR:DescripcionErrorRegistro>Registro de facturación duplicado.</tikR:DescripcionErrorRegistro><tikR:RegistroDuplicado><tik:IdPeticionRegistroDuplicado>1</tik:IdPeticionRegistroDuplicado><tik:EstadoRegistroDuplicado>Correcta</tik:EstadoRegistroDuplicado></tikR:RegistroDuplicado>' : ''}
</tikR:RespuestaLinea>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<env:Envelope xmlns:env="http://schemas.xmlsoap.org/soap/envelope/"><env:Header/><env:Body>
<tikR:RespuestaRegFactuSistemaFacturacion xmlns:tikR="${NS_R}" xmlns:tik="${NS_SF}">
<tikR:CSV>FAKE${Date.now()}</tikR:CSV>
<tikR:Cabecera><tik:ObligadoEmision><tik:NombreRazon>${esc(name)}</tik:NombreRazon><tik:NIF>${nif}</tik:NIF></tik:ObligadoEmision></tikR:Cabecera>
<tikR:TiempoEsperaEnvio>${wait}</tikR:TiempoEsperaEnvio>
<tikR:EstadoEnvio>${global}</tikR:EstadoEnvio>
${lines}
</tikR:RespuestaRegFactuSistemaFacturacion></env:Body></env:Envelope>`;
}

const fault = (msg: string) => `<?xml version="1.0" encoding="UTF-8"?>
<env:Envelope xmlns:env="http://schemas.xmlsoap.org/soap/envelope/"><env:Body><env:Fault><faultcode>env:Client</faultcode><faultstring>${esc(msg)}</faultstring></env:Fault></env:Body></env:Envelope>`;

export async function startFakeAeat(opts: FakeAeatOptions): Promise<FakeAeat> {
  let failTimes = opts.failTimes ?? 0;
  let decide = opts.decide ?? (() => ({ state: 'Correcto' as const }));
  const requests: FakeAeat['requests'] = [];
  const server = https.createServer({
    key: opts.pki.serverKeyPem, cert: opts.pki.serverCertPem, ca: opts.pki.caPem, requestCert: true, rejectUnauthorized: true,
  }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const peer = (req.socket as import('node:tls').TLSSocket).getPeerCertificate();
      if (failTimes > 0) { failTimes -= 1; res.writeHead(503); res.end('Servei no disponible'); return; }
      const m = /<soapenv:Body>\s*([\s\S]*)<\/soapenv:Body>/.exec(raw);
      const err = m ? validate(opts.xsdDir, m[1]!) : 'Missatge sense cos SOAP';
      if (err) { res.writeHead(500, { 'Content-Type': 'text/xml' }); res.end(fault(`Error de esquema: ${err}`)); return; }
      const doc = parser.parse(raw) as any;
      const reg = doc.Envelope.Body.RegFactuSistemaFacturacion;
      const records: FakeRecord[] = reg.RegistroFactura.map((rf: any) => {
        if (rf.RegistroAlta) {
          const a = rf.RegistroAlta;
          return { operation: 'Alta', issuerNif: a.IDFactura.IDEmisorFactura, invoiceNumber: a.IDFactura.NumSerieFactura, invoiceDate: a.IDFactura.FechaExpedicionFactura, subsanacion: a.Subsanacion === 'S' };
        }
        const b = rf.RegistroAnulacion;
        return { operation: 'Anulacion', issuerNif: b.IDFactura.IDEmisorFacturaAnulada, invoiceNumber: b.IDFactura.NumSerieFacturaAnulada, invoiceDate: b.IDFactura.FechaExpedicionFacturaAnulada, subsanacion: false };
      });
      requests.push({ body: raw, clientCn: (peer?.subject as { CN?: string } | undefined)?.CN ?? null, records });
      res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
      res.end(responseXml(reg.Cabecera.ObligadoEmision.NIF, reg.Cabecera.ObligadoEmision.NombreRazon, records, decide, opts.waitSeconds ?? 60));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `https://localhost:${port}/wlpl/TIKE-CONT/ws/SistemaFacturacion/VerifactuSOAP`,
    requests,
    setFailTimes: (n) => { failTimes = n; },
    setDecide: (fn) => { decide = fn; },
    close: () => new Promise((r) => server.close(() => r())),
  };
}
