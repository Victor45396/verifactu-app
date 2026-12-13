# Seguretat i protecció de dades (fase 8)

## Model de permisos

| Rol | Pot fer |
|---|---|
| `viewer` (lector) | Consultar documents, PDF, registres VERI*FACTU, enviaments, informes i exportacions |
| `billing` (facturació) | El mateix + crear, modificar i esborrar esborranys, expedir, rectificar, convertir, cobraments, enviar per correu |
| `admin` | Tot + anul·lar, esmenar registres, certificat electrònic, membres, registre d'activitat, RGPD |

Tres capes, cadascuna independent:
1. **API, abans de validar res:** cal ser membre de l'empresa; per escriure, `billing` o `admin`.
2. **Cada servei** torna a comprovar el rol exacte de l'operació.
3. **Base de dades (RLS + triggers):** encara que l'API fallés, o si el navegador hi parla directament amb Supabase, les polítiques i els triggers ho impedeixen. Inclou:
   - Aïllament entre empreses també a les **referències** (client, sèrie, document, producte, tipus d'IVA): una clau forana no aplica RLS, i ara un trigger (`VF303`) impedeix referenciar dades d'una altra empresa. *Aquest forat l'ha detectat la matriu de permisos d'aquesta fase.*
   - Una empresa no es pot quedar mai sense administrador (`VF300`).

`apps/api/test/security.test.ts` prova **cada endpoint amb cada rol** i amb un usuari d'una altra empresa (27 endpoints × 5 perfils), a més d'accessos amb identificadors d'una altra empresa.

## Autenticació
- JWT de Supabase Auth verificats amb `jose`: algorisme fix (HS256, o RS256/ES256 amb JWKS), públic, caducitat i `sub` en format UUID. Proves amb `alg: none`, signatura manipulada, algorisme canviat, públic incorrecte i caducat.
- Límit d'intents fallits per IP (100/minut per defecte) i de peticions per usuari (600/minut). En memòria: amb diverses instàncies, cal un límit també al proxy invers (fase 9).

## Capçaleres i entrada
- `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Content-Security-Policy: default-src 'none'`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`.
- CORS només per a l'origen configurat.
- Validació amb zod de tots els cossos i paràmetres; els camps que el client no ha de fixar (estat, número, totals, empresa) s'ignoren; consultes sempre parametritzades; cos màxim d'1 MB.
- Els errors interns no exposen detalls.
- Web: el QR es mostra com a imatge (`<img>` amb data URL), sense inserir HTML.

## Xifratge
- En trànsit: HTTPS (Supabase i el proxy de l'API, fase 9) i mTLS amb l'AEAT.
- En repòs: Supabase xifra el disc (AES-256). Els certificats electrònics, a més, amb xifratge en sobre AES-256-GCM i `CERT_MASTER_KEY` (vegeu `docs/integracio-aeat.md`). Les còpies de seguretat, amb AES-256 i PBKDF2.

## Registre d'activitat
`audit_log` és només d'afegir (cap `UPDATE`, `DELETE` ni `TRUNCATE`: `VF001`). Desa usuari, acció, entitat, IP i navegador. `GET /v1/companies/:id/audit` (només administradors), filtrable per entitat.

## RGPD
- **Accés i portabilitat** (art. 15 i 20): `GET /customers/:id/export` retorna en JSON la fitxa del client i els documents on apareix.
- **Supressió** (art. 17): `POST /customers/:id/anonymize` esborra les dades personals de la fitxa. Les factures emeses i els registres de facturació conserven les dades del client perquè hi ha obligació legal de conservar-les (art. 17.3.b RGPD; Llei 58/2003, art. 66 i 70; RD 1619/2012, art. 19). Si el client té esborranys, primer s'han d'esborrar o emetre. Un client anonimitzat no es pot tornar a omplir (`VF301`); només un administrador pot anonimitzar (`VF302`).
- Cada exportació i anonimització queda al registre d'activitat.

## Còpies de seguretat
- Supabase fa còpies diàries i, segons el pla, recuperació a un moment concret (PITR).
- A més, `scripts/backup.sh` fa una còpia xifrada (pg_dump + AES-256, PBKDF2 600.000 iteracions) amb empremta SHA-256, per guardar-la fora de Supabase. `scripts/restore.sh` la comprova i la restaura **només en una base de dades buida**. Les eines `pg_dump`/`pg_restore` han de ser de la mateixa versió major que el servidor: si no ho són, indica-les amb `PG_BIN` (per exemple `/usr/lib/postgresql/16/bin`).
- Prova automàtica (`packages/db-tests/test/security.test.ts`): la còpia no conté text llegible, una frase de pas incorrecta o un fitxer manipulat no es restauren, i després de restaurar la cadena de registres és idèntica i les proteccions d'immutabilitat continuen actives.

## Dependències
`pnpm audit --prod`: s'han forçat versions corregides d'`unzipper` (Zip Slip, alta) i `uuid` (dependències d'`exceljs`). Queda un avís moderat de `glob` dins d'`archiver` (patrons `ignore` amb claus a la ruta), que no afecta l'ús que en fem: només generem fitxers Excel en memòria, sense llegir directoris.
