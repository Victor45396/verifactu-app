import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { masterKeyId, parseResponse, postSoap, readPkcs12, regFactuEnvelope, seal, TransportError, unseal } from '../src/index.js';
import { createTestPki, type TestPki } from '../src/testing/certs.js';
import { type FakeAeat, responseXml, startFakeAeat } from '../src/testing/fake-aeat.js';

const XSD_DIR = resolve(import.meta.dirname, '../../verifactu/xsd');
const NS_SF = 'https://www2.agenciatributaria.gob.es/static_files/common/internet/dep/aplicaciones/es/aeat/tike/cont/ws/SuministroInformacion.xsd';
const record = (n: string) => `<sum1:RegistroAnulacion xmlns:sum1="${NS_SF}">
<sum1:IDVersion>1.0</sum1:IDVersion>
<sum1:IDFactura><sum1:IDEmisorFacturaAnulada>89890001K</sum1:IDEmisorFacturaAnulada><sum1:NumSerieFacturaAnulada>${n}</sum1:NumSerieFacturaAnulada><sum1:FechaExpedicionFacturaAnulada>01-01-2026</sum1:FechaExpedicionFacturaAnulada></sum1:IDFactura>
<sum1:Encadenamiento><sum1:PrimerRegistro>S</sum1:PrimerRegistro></sum1:Encadenamiento>
<sum1:SistemaInformatico><sum1:NombreRazon>P</sum1:NombreRazon><sum1:NIF>B12345674</sum1:NIF><sum1:NombreSistemaInformatico>S</sum1:NombreSistemaInformatico><sum1:IdSistemaInformatico>VA</sum1:IdSistemaInformatico><sum1:Version>1</sum1:Version><sum1:NumeroInstalacion>1</sum1:NumeroInstalacion><sum1:TipoUsoPosibleSoloVerifactu>S</sum1:TipoUsoPosibleSoloVerifactu><sum1:TipoUsoPosibleMultiOT>S</sum1:TipoUsoPosibleMultiOT><sum1:IndicadorMultiplesOT>N</sum1:IndicadorMultiplesOT></sum1:SistemaInformatico>
<sum1:FechaHoraHusoGenRegistro>2026-01-01T10:00:00+01:00</sum1:FechaHoraHusoGenRegistro>
<sum1:TipoHuella>01</sum1:TipoHuella>
<sum1:Huella>${'A'.repeat(64)}</sum1:Huella>
</sum1:RegistroAnulacion>`;

let pki: TestPki;
let aeat: FakeAeat;
beforeAll(async () => {
  pki = createTestPki('12345678Z');
  aeat = await startFakeAeat({ pki, xsdDir: XSD_DIR, waitSeconds: 75 });
}, 60_000);
afterAll(async () => { await aeat.close(); });

describe('certificats', () => {
  it('llegeix el PKCS#12 i n’extreu el NIF del titular', () => {
    const info = readPkcs12(pki.clientPfx, pki.clientPassphrase);
    expect(info.holderNif).toBe('12345678Z');
    expect(info.subjectCn).toContain('PROVA');
    expect(info.validTo.getTime()).toBeGreaterThan(Date.now());
  });
  it('rebutja una contrasenya incorrecta', () => {
    expect(() => readPkcs12(pki.clientPfx, 'dolenta')).toThrow(/contrasenya/);
  });
  it('xifra i desxifra amb xifratge d’embolcall, i detecta manipulacions', () => {
    const key = Buffer.alloc(32, 7).toString('base64');
    const s = seal(pki.clientPfx, key);
    expect(s.ciphertext.includes(pki.clientPfx.subarray(0, 64))).toBe(false);
    expect(unseal(s.ciphertext, key).equals(pki.clientPfx)).toBe(true);
    expect(s.keyId).toBe(masterKeyId(key));
    const tampered = Buffer.from(s.ciphertext); tampered[tampered.length - 1]! ^= 1;
    expect(() => unseal(tampered, key)).toThrow();
    expect(() => unseal(s.ciphertext, Buffer.alloc(32, 8).toString('base64'))).toThrow();
    expect(() => seal(Buffer.from('x'), Buffer.alloc(16).toString('base64'))).toThrow(/32 bytes/);
  });
});

describe('missatge i resposta', () => {
  it('el cos del missatge és vàlid segons l’XSD', () => {
    const env = regFactuEnvelope({ issuer: { name: 'Empresa & Fills', nif: '89890001K' }, records: [record('F-1'), record('F-2')] });
    const body = /<soapenv:Body>\s*([\s\S]*)<\/soapenv:Body>/.exec(env)![1]!;
    const f = join(mkdtempSync(join(tmpdir(), 'env-')), 'b.xml');
    writeFileSync(f, body);
    expect(() => execFileSync('xmllint', ['--noout', '--nonet', '--schema', join(XSD_DIR, 'SuministroLR.xsd'), f], { stdio: 'pipe' })).not.toThrow();
    expect(() => regFactuEnvelope({ issuer: { name: 'x', nif: 'x' }, records: [] })).toThrow();
  });
  it('la resposta del servidor fals és vàlida segons RespuestaSuministro.xsd', () => {
    const xml = responseXml('89890001K', 'Empresa', [
      { operation: 'Alta', issuerNif: '89890001K', invoiceNumber: 'F-1', invoiceDate: '01-01-2026', subsanacion: false },
      { operation: 'Anulacion', issuerNif: '89890001K', invoiceNumber: 'F-2', invoiceDate: '01-01-2026', subsanacion: false },
    ], (_r, i) => (i === 0 ? { state: 'AceptadoConErrores', code: '2000', description: 'Avís' } : { state: 'Duplicado' }), 60);
    const body = /<env:Body>\s*([\s\S]*)<\/env:Body>/.exec(xml)![1]!;
    const f = join(mkdtempSync(join(tmpdir(), 'resp-')), 'r.xml');
    writeFileSync(f, body);
    expect(() => execFileSync('xmllint', ['--noout', '--nonet', '--schema', join(XSD_DIR, 'RespuestaSuministro.xsd'), f], { stdio: 'pipe' })).not.toThrow();
    const p = parseResponse(xml);
    expect(p).toMatchObject({ kind: 'response', state: 'ParcialmenteCorrecto', waitSeconds: 60 });
    if (p.kind !== 'response') throw new Error();
    expect(p.lines[0]).toMatchObject({ state: 'AceptadoConErrores', errorCode: '2000', operation: 'Alta' });
    expect(p.lines[1]).toMatchObject({ operation: 'Anulacion', state: 'Incorrecto', duplicate: { state: 'Correcta' } });
  });
  it('interpreta un SOAP Fault', () => {
    expect(parseResponse('<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>s:Server</faultcode><faultstring>Error intern</faultstring></s:Fault></s:Body></s:Envelope>'))
      .toEqual({ kind: 'fault', code: 's:Server', message: 'Error intern' });
  });
});

describe('transport mTLS', () => {
  it('envia amb el certificat del client i rep la resposta', async () => {
    const env = regFactuEnvelope({ issuer: { name: 'Empresa', nif: '89890001K' }, records: [record('F-9')] });
    const r = await postSoap({ endpoint: aeat.url, pfx: pki.clientPfx, passphrase: pki.clientPassphrase, ca: pki.caPem }, env);
    expect(r.httpStatus).toBe(200);
    expect(aeat.requests.at(-1)?.clientCn).toContain('12345678Z');
    const p = parseResponse(r.body);
    expect(p).toMatchObject({ kind: 'response', state: 'Correcto', waitSeconds: 75 });
  });
  it('el servidor rebutja un certificat no reconegut', async () => {
    const env = regFactuEnvelope({ issuer: { name: 'Empresa', nif: '89890001K' }, records: [record('F-9')] });
    await expect(postSoap({ endpoint: aeat.url, pfx: pki.untrustedPfx, passphrase: pki.clientPassphrase, ca: pki.caPem }, env)).rejects.toBeInstanceOf(TransportError);
  });
  it('el client rebutja un servidor no fiable i HTTP sense xifrar', async () => {
    const env = regFactuEnvelope({ issuer: { name: 'Empresa', nif: '89890001K' }, records: [record('F-9')] });
    await expect(postSoap({ endpoint: aeat.url, pfx: pki.clientPfx, passphrase: pki.clientPassphrase }, env)).rejects.toBeInstanceOf(TransportError);
    await expect(postSoap({ endpoint: 'http://localhost/x', pfx: pki.clientPfx, passphrase: '' }, env)).rejects.toThrow(/HTTPS/);
  });
  it('un XML que no compleix l’esquema rep un SOAP Fault', async () => {
    const env = regFactuEnvelope({ issuer: { name: 'Empresa', nif: '89890001K' }, records: [record('F-9').replace('<sum1:TipoHuella>01', '<sum1:TipoHuella>99')] });
    const r = await postSoap({ endpoint: aeat.url, pfx: pki.clientPfx, passphrase: pki.clientPassphrase, ca: pki.caPem }, env);
    expect(r.httpStatus).toBe(500);
    expect(parseResponse(r.body).kind).toBe('fault');
  });
});
