# Integració amb l'AEAT (fase 7)

Peces: `packages/aeat-client` (SOAP, mTLS, certificats), `apps/worker` (cua d'enviaments) i els endpoints de certificat i esmenes de `apps/api`. **Només l'entorn de proves (preproducció)**: el worker rebutja `prod` si no hi ha `AEAT_ALLOW_PROD=true`, i això no s'activarà fins a la fase 9.

## Fonts

| Element | Font |
|---|---|
| Adreces, operació `RegFactuSistemaFacturacion`, SOAP 1.1 document/literal | `SistemaFacturacion.wsdl` de l'AEAT (còpia a `packages/verifactu/xsd`) |
| Missatge i resposta | `SuministroLR.xsd`, `RespuestaSuministro.xsd` v1.0 |
| Màxim 1000 registres per enviament; `TiempoEsperaEnvio` (60 s inicials) | AEAT, *Descripción del servicio web* (control de flux) |
| Esmenes (`Subsanacion`, `RechazoPrevio`, `SinRegistroPrevio`) | *Descripción del servicio web*, apartats 9.1 i 9.2 |
| Certificat electrònic reconegut (personal o de segell) | *Descripción del servicio web*; servidors `www10`/`prewww10` per a segell segons el WSDL |

| Entorn | Certificat personal | Segell electrònic |
|---|---|---|
| Proves | `https://prewww1.aeat.es/wlpl/TIKE-CONT/ws/SistemaFacturacion/VerifactuSOAP` | `https://prewww10.aeat.es/…` |
| Producció (bloquejat) | `https://www1.agenciatributaria.gob.es/…` | `https://www10.agenciatributaria.gob.es/…` |

## Certificat

- `PUT /v1/companies/:id/certificate` (només administradors): PKCS#12 en base64 + contrasenya. Es comprova que s'obre, se'n llegeixen titular (OID 2.5.4.5 / 2.5.4.97), NIF i caducitat, i s'avisa si el NIF no coincideix amb el de l'empresa. El certificat anterior queda revocat.
- Xifratge en sobre: cada certificat té una clau pròpia (AES-256-GCM) xifrada amb `CERT_MASTER_KEY`. La contrasenya es xifra igual. Cap endpoint retorna mai el contingut, i el rol `authenticated` no pot llegir les columnes xifrades (RLS + permisos de columna).
- `GET` en retorna només les metadades; `DELETE` el revoca.

## Worker

Bucle de consulta cada `POLL_SECONDS` (30 s per defecte). Per a cada empresa amb registres pendents:

1. Bloqueig de sessió per NIF (`pg_try_advisory_lock`): mai dos enviaments alhora del mateix obligat.
2. Registres pendents (sense resposta) en ordre de cadena, fins a 1000.
3. Control de flux: espera el `TiempoEsperaEnvio` de l'últim enviament, tret que hi hagi 1000 registres pendents.
4. Si l'últim enviament no va tenir resposta (error de xarxa, HTTP 5xx, SOAP Fault), espera creixent: 60 s, 120 s, 240 s… fins a 1 h.
5. Envia, desa l'enviament (petició, resposta, CSV, estat global) i l'estat de cada registre. Un registre sense línia de resposta continua pendent i es torna a enviar; cap registre es perd ni es modifica.
6. Un registre rebutjat per duplicat es desa amb l'estat que l'AEAT diu que ja té.

## Esmenes

`POST /v1/companies/:id/verifactu/records/:recordId/correct` (administradors) genera un registre **nou**, encadenat, mai modifica l'original:

| Situació | Registre nou |
|---|---|
| Alta `Incorrecto` | Alta amb `Subsanacion=S`, `RechazoPrevio=X` |
| Alta `AceptadoConErrores` | Alta amb `Subsanacion=S` |
| Anul·lació `Incorrecto` | Anul·lació nova (`SinRegistroPrevio=S` si l'alta també va ser rebutjada) |
| Correcte o ja esmenat | 409 |

Anul·lar una factura amb l'alta rebutjada genera directament l'anul·lació amb `SinRegistroPrevio=S`.

`GET /v1/companies/:id/verifactu/submissions` llista els enviaments.

## Proves

`@verifactu/aeat-client/testing` crea una PKI de prova amb `openssl` i un servidor AEAT simulat amb mTLS que valida cada missatge amb `SuministroLR.xsd` (si no és vàlid, respon SOAP Fault) i permet simular rebutjos, avisos i caigudes (HTTP 503). 10 proves del client i 12 del worker, de punta a punta amb Postgres real.

## Pendent per a l'entorn real de proves de l'AEAT

- Certificat electrònic de proves del titular (no es pot generar aquí).
- Validar contra `prewww1.aeat.es` un enviament real abans d'activar res a producció (fase 9).
