/**
 * Certificats de prova generats amb OpenSSL: una CA, un certificat de servidor per a localhost
 * i un certificat de client (PKCS#12) amb el NIF al serialNumber, com els de la FNMT.
 * Només per a proves: mai s'usen fora de l'entorn local.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface TestPki {
  caPem: string;
  serverKeyPem: string;
  serverCertPem: string;
  clientPfx: Buffer;
  clientPassphrase: string;
  /** Certificat de client signat per una altra CA (l'AEAT el rebutjaria). */
  untrustedPfx: Buffer;
}

const ossl = (dir: string, args: string[]) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });

export function createTestPki(holderNif = '12345678Z'): TestPki {
  const dir = mkdtempSync(join(tmpdir(), 'pki-'));
  const pass = 'contrasenya-de-prova';
  ossl(dir, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '2', '-subj', '/CN=CA de Proves']);
  writeFileSync(join(dir, 'server.ext'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\n');
  ossl(dir, ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'server.key', '-out', 'server.csr', '-subj', '/CN=localhost']);
  ossl(dir, ['x509', '-req', '-in', 'server.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'server.pem', '-days', '2', '-extfile', 'server.ext']);
  ossl(dir, ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'client.key', '-out', 'client.csr', '-subj', `/C=ES/serialNumber=IDCES-${holderNif}/CN=PROVA PROVA - ${holderNif}`]);
  ossl(dir, ['x509', '-req', '-in', 'client.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'client.pem', '-days', '2']);
  ossl(dir, ['pkcs12', '-export', '-inkey', 'client.key', '-in', 'client.pem', '-out', 'client.p12', '-passout', `pass:${pass}`, '-certpbe', 'AES-256-CBC', '-keypbe', 'AES-256-CBC', '-macalg', 'sha256']);
  ossl(dir, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'other.key', '-out', 'other.pem', '-days', '2', '-subj', '/CN=Intrus']);
  ossl(dir, ['pkcs12', '-export', '-inkey', 'other.key', '-in', 'other.pem', '-out', 'other.p12', '-passout', `pass:${pass}`, '-certpbe', 'AES-256-CBC', '-keypbe', 'AES-256-CBC', '-macalg', 'sha256']);
  return {
    caPem: readFileSync(join(dir, 'ca.pem'), 'utf8'),
    serverKeyPem: readFileSync(join(dir, 'server.key'), 'utf8'),
    serverCertPem: readFileSync(join(dir, 'server.pem'), 'utf8'),
    clientPfx: readFileSync(join(dir, 'client.p12')),
    clientPassphrase: pass,
    untrustedPfx: readFileSync(join(dir, 'other.p12')),
  };
}
