/**
 * Certificats electrònics: lectura del PKCS#12 i xifratge en repòs.
 *
 * El fitxer .p12/.pfx i la contrasenya es desen xifrats amb AES-256-GCM. La clau de dades (DEK)
 * es genera per a cada certificat i es xifra amb la clau mestra (CERT_MASTER_KEY, 32 bytes),
 * que mai no es desa a la base de dades (xifratge d'embolcall).
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import forge from 'node-forge';

export interface CertificateInfo {
  subjectCn: string | null;
  /** NIF del titular (atribut serialNumber del subjecte, o organizationIdentifier en segells). */
  holderNif: string | null;
  serialNumber: string;
  validFrom: Date;
  validTo: Date;
}

export function readPkcs12(pfx: Buffer, passphrase: string): CertificateInfo {
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(pfx.toString('binary')), passphrase);
  } catch {
    throw new Error('No es pot obrir el certificat: fitxer no vàlid o contrasenya incorrecta');
  }
  const keyBags = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag! })[forge.pki.oids.pkcs8ShroudedKeyBag!] ?? []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag! })[forge.pki.oids.keyBag!] ?? []),
  ];
  if (keyBags.length === 0) throw new Error('El certificat no conté la clau privada');
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag! })[forge.pki.oids.certBag!] ?? []).map((b) => b.cert).filter(Boolean) as forge.pki.Certificate[];
  if (certs.length === 0) throw new Error('El fitxer no conté cap certificat');
  // El certificat de l'entitat final és el que correspon a la clau privada.
  const key = keyBags[0]!.key as forge.pki.rsa.PrivateKey | undefined;
  const cert = (key && certs.find((c) => (c.publicKey as forge.pki.rsa.PublicKey).n?.equals?.(key.n))) ?? certs[0]!;
  const attr = (shortName: string) => cert.subject.getField(shortName)?.value as string | undefined;
  const oidAttr = (oid: string) => cert.subject.attributes.find((a) => a.type === oid)?.value as string | undefined;
  // 2.5.4.5 serialNumber (persones físiques, FNMT), 2.5.4.97 organizationIdentifier (segells i representants)
  const rawId = oidAttr('2.5.4.5') ?? oidAttr('2.5.4.97') ?? null;
  const holderNif = rawId ? (/([A-Z0-9]{9})$/.exec(rawId.replace(/^(IDCES-|VATES-)/, ''))?.[1] ?? null) : null;
  return { subjectCn: attr('CN') ?? null, holderNif, serialNumber: cert.serialNumber, validFrom: cert.validity.notBefore, validTo: cert.validity.notAfter };
}

export interface Sealed {
  ciphertext: Buffer;
  keyId: string;
}

function parseMaster(masterKeyB64: string): Buffer {
  const k = Buffer.from(masterKeyB64, 'base64');
  if (k.length !== 32) throw new Error('CERT_MASTER_KEY ha de ser de 32 bytes en base64');
  return k;
}

/** Identificador de la clau mestra (per poder-la rotar), sense revelar-la. */
export function masterKeyId(masterKeyB64: string): string {
  return createHash('sha256').update(parseMaster(masterKeyB64)).digest('hex').slice(0, 16);
}

function gcmEncrypt(key: Buffer, plain: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}

function gcmDecrypt(key: Buffer, blob: Buffer): Buffer {
  const iv = blob.subarray(0, 12);
  const tag = blob.subarray(12, 28);
  const d = createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(blob.subarray(28)), d.final()]);
}

/** Format: versió (1 byte) · DEK xifrada amb la clau mestra (60 bytes) · dades xifrades amb la DEK. */
export function seal(plain: Buffer, masterKeyB64: string): Sealed {
  const master = parseMaster(masterKeyB64);
  const dek = randomBytes(32);
  const wrapped = gcmEncrypt(master, dek);
  return { ciphertext: Buffer.concat([Buffer.from([1]), wrapped, gcmEncrypt(dek, plain)]), keyId: masterKeyId(masterKeyB64) };
}

export function unseal(blob: Buffer, masterKeyB64: string): Buffer {
  if (blob[0] !== 1) throw new Error('Format de xifratge desconegut');
  const master = parseMaster(masterKeyB64);
  const dek = gcmDecrypt(master, blob.subarray(1, 61));
  return gcmDecrypt(dek, blob.subarray(61));
}
