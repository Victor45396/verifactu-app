/**
 * Transport HTTPS amb autenticació mútua (certificat electrònic del client, PKCS#12).
 * L'AEAT exigeix certificat electrònic reconegut (Descripción del servicio web).
 */
import https from 'node:https';

export interface TransportOptions {
  endpoint: string;
  pfx: Buffer;
  passphrase: string;
  timeoutMs?: number;
  /** Només per a proves: CA del servidor fals. */
  ca?: Buffer | string;
}

export interface TransportResult {
  httpStatus: number;
  body: string;
}

export class TransportError extends Error {
  constructor(message: string, public readonly cause?: unknown) { super(message); }
}

export function postSoap(opts: TransportOptions, envelope: string): Promise<TransportResult> {
  const url = new URL(opts.endpoint);
  if (url.protocol !== 'https:') return Promise.reject(new TransportError('Només es permet HTTPS'));
  const payload = Buffer.from(envelope, 'utf8');
  return new Promise((resolve, reject) => {
    const req = https.request({
      method: 'POST', hostname: url.hostname, port: url.port || 443, path: `${url.pathname}${url.search}`,
      pfx: opts.pfx, passphrase: opts.passphrase, minVersion: 'TLSv1.2',
      ...(opts.ca ? { ca: opts.ca } : {}),
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: '""', 'Content-Length': payload.length },
      timeout: opts.timeoutMs ?? 60_000,
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ httpStatus: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', (e) => reject(new TransportError(`Error llegint la resposta: ${e.message}`, e)));
    });
    req.on('timeout', () => req.destroy(new TransportError('Temps d’espera esgotat')));
    req.on('error', (e) => reject(e instanceof TransportError ? e : new TransportError(`Error de connexió: ${e.message}`, e)));
    req.end(payload);
  });
}
