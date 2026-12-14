# API (apps/api)

Fastify 5 + TypeScript. Totes les rutes excepte `/health` requereixen `Authorization: Bearer <JWT d'accés de Supabase>`.

## Seguretat

- **Autenticació**: JWT de Supabase Auth verificat amb `jose` (HS256 amb `SUPABASE_JWT_SECRET` o JWKS amb `SUPABASE_JWKS_URL`), audiència `authenticated`.
- **Autorització**: rol per empresa (`admin`, `billing`, `viewer`) comprovat a cada ruta, i a més la base de dades aplica RLS perquè les operacions ordinàries s'executen amb el rol `authenticated` i el `sub` de l'usuari.
- **Operacions amb efecte legal** (expedir, anul·lar, convertir) s'executen amb `service_role` dins d'una sola transacció: si el registre VERI*FACTU no es pot generar, no queda res fet.
- **Auditoria**: cada acció deixa una entrada a `audit_log` (append-only) amb usuari, IP i agent.
- CORS només per a l'origen configurat; capçaleres `nosniff`, `no-referrer`, `no-store`.

## Rutes (`/v1/companies/:companyId/...`)

| Mètode i ruta | Rol | Descripció |
|---|---|---|
| `GET /v1/me` | qualsevol | Usuari i empreses |
| `POST /documents` | admin, billing | Crea esborrany (totals calculats pel servidor) |
| `PUT /documents/:id` | admin, billing | Modifica esborrany |
| `DELETE /documents/:id` | admin, billing | Esborra esborrany (mai un document emès) |
| `GET /documents/:id` | tots | Document i línies |
| `POST /documents/:id/issue` | admin, billing | Valida, numera, fixa dades i genera registre d'alta |
| `POST /documents/:id/cancel` | admin | Anul·la (registre d'anul·lació per a factures) |
| `POST /documents/:id/rectify` | admin, billing | Crea esborrany de rectificativa (`type` S/I, `reasonCode` R1–R4) |
| `POST /documents/:id/convert` | admin, billing | Pressupost/albarà → esborrany de factura o albarà |
| `POST /documents/:id/payments` | admin, billing | Registra un cobrament |
| `GET /documents/:id/pdf` | tots | PDF del document |
| `POST /documents/:id/email` | admin, billing | Envia el PDF per correu |
| `GET /exports/documents.xlsx?from&to` | tots | Llibre de factures emeses + resum d'IVA |
| `GET /reports/vat?year&quarter&format` | tots | IVA repercutit per trimestre o any (JSON o Excel) |

Errors: `400` dades mal formades, `401` sessió, `403` permís, `404`, `409` estat o regla de la BD (codis `VFxxx`), `422` validació fiscal (llista `Bxxx`), `503` motor VERI*FACTU no configurat.

## Motor VERI*FACTU

L'API depèn del port `RecordGenerator` (`src/ports/record-generator.ts`). Fins que la fase 6 hi connecti el generador real, el servidor usa `UnavailableRecordGenerator`, que impedeix expedir factures (503). Les proves fan servir un generador que encadena i calcula l'empremta però no genera XML.

## Executar

```bash
cp .env.example .env.local   # omple DATABASE_URL i SUPABASE_JWT_SECRET
pnpm --filter @verifactu/api dev
pnpm --filter @verifactu/api test   # necessita Postgres 16 (DATABASE_URL)
```

## Seguretat, membres i RGPD (fase 8)

| Mètode | Ruta | Rol | Descripció |
|---|---|---|---|
| GET | `/v1/companies/:id/members` | admin | Membres amb correu i rol |
| POST | `/v1/companies/:id/members` | admin | `{ email, role }`: afegeix un usuari ja registrat |
| PUT | `/v1/companies/:id/members/:userId` | admin | `{ role }` (mai deixa l'empresa sense administrador: `VF300`) |
| DELETE | `/v1/companies/:id/members/:userId` | admin | Treu un membre |
| GET | `/v1/companies/:id/audit` | admin | Registre d'activitat (`limit`, `before`, `entity`, `entityId`) |
| GET | `/v1/companies/:id/customers/:customerId/export` | admin | RGPD: dades del client en JSON |
| POST | `/v1/companies/:id/customers/:customerId/anonymize` | admin | RGPD: anonimitza la fitxa i conserva les factures emeses |

Respostes `429` amb `Retry-After` quan se supera el límit de peticions. Vegeu `docs/seguretat.md`.
