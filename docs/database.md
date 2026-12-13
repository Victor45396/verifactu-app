# Model de dades

Base de dades: Supabase Postgres. Migracions a `supabase/migrations/`, aplicades en ordre.
Tests: `packages/db-tests` (35 proves contra un Postgres real).

## Principis

1. **Una cadena per NIF emissor** (Orden HAC/1177/2024 art. 7). `verifactu_chain_heads` guarda l'última baula i es bloqueja en cada inserció.
2. **Només afegir** (RD 1007/2023 art. 8). `verifactu_records`, `verifactu_record_responses`, `verifactu_submissions` i `audit_log` rebutgen `UPDATE`, `DELETE` i `TRUNCATE` per a qualsevol rol, inclòs el superusuari.
3. **La base de dades verifica l'empremta.** En inserir un registre es comprova que l'entrada comença amb els camps de la factura, que acaba amb `Huella=<anterior>&FechaHoraHusoGenRegistro=<data>`, que el SHA-256 coincideix i que la data no s'aparta més d'1 minut de l'hora del servidor.
4. **Emissió atòmica.** Un trigger diferit impedeix confirmar una transacció que deixi una factura emesa sense registre d'alta, o anul·lada sense registre d'anul·lació.
5. **Document emès = immutable** en tots els camps fiscals. Només es poden canviar camps no fiscals (estat de cobrament, PDF, enviament per correu, notes, venciment).
6. **Emissió només via API.** El rol `authenticated` (navegador) no pot passar un document d'esborrany a emès ni reservar números.
7. **RLS per empresa** i rols `admin`, `billing`, `viewer`.

## Diagrama

```mermaid
erDiagram
  companies ||--o{ company_members : "té"
  companies ||--o{ bank_accounts : ""
  companies ||--o{ tax_rates : ""
  companies ||--o{ invoice_series : ""
  companies ||--o{ customers : ""
  companies ||--o{ products : ""
  companies ||--o{ documents : ""
  companies ||--o{ expenses : ""
  companies ||--o{ recurring_templates : ""
  companies ||--o| company_certificates : "certificat actiu"
  documents ||--|{ document_lines : ""
  documents ||--o{ payments : ""
  documents ||--o{ verifactu_records : "alta / anul·lació"
  verifactu_records ||--o| verifactu_records : "registre anterior"
  verifactu_chain_heads ||--|| verifactu_records : "última baula"
  verifactu_submissions ||--o{ verifactu_record_responses : ""
  verifactu_records ||--o{ verifactu_record_responses : ""
```

## Taules

| Taula | Contingut | Qui hi escriu |
| --- | --- | --- |
| `companies` | Obligat tributari: NIF, raó social, domicili, règim, entorn AEAT, avisos SII i foral | admin |
| `company_members` | Usuari, empresa i rol | admin |
| `bank_accounts`, `tax_rates`, `invoice_series` | Configuració | admin |
| `customers`, `products` | Dades mestres | admin, billing |
| `documents`, `document_lines` | Factures, simplificades, rectificatives, pressupostos i albarans | admin, billing (esborranys); API (emissió) |
| `payments` | Cobraments; actualitzen `payment_status` | admin, billing |
| `expenses` | Factures rebudes | admin, billing |
| `recurring_templates` | Plantilles de factures recurrents | admin, billing |
| `company_certificates` | Certificat PKCS#12 xifrat; el navegador només en veu les metadades | API |
| `verifactu_chain_heads` | Última baula de cada cadena | Trigger d'inserció |
| `verifactu_records` | Registres d'alta i anul·lació, amb XML, empremta i URL del QR | API |
| `verifactu_submissions` | Cada enviament a l'AEAT: petició, resposta, estat global, CSV, temps d'espera | Worker |
| `verifactu_record_responses` | Estat de cada registre en cada resposta | Worker |
| `verifactu_record_status` (vista) | Últim estat conegut de cada registre | — |
| `audit_log` | Registre d'activitat | API, worker |

## Codis d'error

| Codi | Significat |
| --- | --- |
| VF001 | Intent de modificar o esborrar una taula només d'afegir |
| VF002 | Intent de modificar la capçalera de cadena fora de la inserció d'un registre |
| VF010, VF011 | Sèrie inexistent o inactiva |
| VF100–VF104 | Registre incoherent amb l'empresa o el document |
| VF110–VF112 | Encadenament incorrecte |
| VF120, VF121 | Data i hora de generació incoherent o desfasada més d'1 minut |
| VF130–VF132 | Cadena d'entrada o empremta incorrecta |
| VF200–VF206 | Document emès no modificable, o transició d'estat no permesa |
| VF210 | Línies d'un document emès |
| VF220, VF221 | Factura emesa sense registre d'alta, o anul·lada sense registre d'anul·lació |
