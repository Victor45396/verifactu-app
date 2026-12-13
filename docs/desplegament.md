# Desplegament (fase 9)

## Peces

| Peça | Imatge | On |
|---|---|---|
| Base de dades i autenticació | Supabase (gestionat) | Projecte de Supabase a la UE |
| API (`apps/api`) | `ghcr.io/<repo>-api` | Qualsevol servei de contenidors amb HTTPS (port 8787) |
| Worker AEAT (`apps/worker`) | `ghcr.io/<repo>-worker` | Mateix servei, **una o més** instàncies (bloqueig per NIF) |
| Web (`apps/web`) | `ghcr.io/<repo>-web` | nginx, port 8080, darrere d'HTTPS |

Les imatges es publiquen soles en crear una etiqueta `vX.Y.Z` (`.github/workflows/release.yml`). La web necessita les variables de repositori `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` i `VITE_API_URL` (són públiques).

## 1. Supabase
1. Crea el projecte (regió UE). A *Authentication*, activa la confirmació del correu i una longitud mínima de contrasenya de 12.
2. Aplica les migracions: `supabase link --project-ref <ref>` i `supabase db push` (aplica `supabase/migrations` en ordre).
3. Anota: URL del projecte, clau anònima, cadena de connexió (*connection pooler*, mode sessió) i el JWKS (`https://<ref>.supabase.co/auth/v1/.well-known/jwks.json`) o el secret JWT.

## 2. Variables
Totes a `.env.example`. Les imprescindibles:

| Variable | API | Worker | Notes |
|---|---|---|---|
| `DATABASE_URL` | ✓ | ✓ | Usuari amb permís per fer `set role authenticated/service_role` (l'usuari `postgres` de Supabase) |
| `SUPABASE_JWKS_URL` o `SUPABASE_JWT_SECRET` | ✓ | | |
| `CORS_ORIGIN` | ✓ | | URL exacta de la web |
| `CERT_MASTER_KEY` | ✓ | ✓ | `openssl rand -base64 32`. Guarda'n una còpia fora del servidor: sense ella, els certificats pujats no es poden desxifrar |
| `VF_PRODUCER_NAME`, `VF_PRODUCER_NIF`, `VF_INSTALLATION_NUMBER` | ✓ | | Identitat del productor del programari (SistemaInformatico). Sense, l'API no deixa expedir |
| `SMTP_URL`, `MAIL_FROM` | ✓ | | Enviament de factures per correu |
| `AEAT_ALLOW_PROD` | | ✓ | `false` fins a passar a producció (punt 5) |

## 3. Arrencada
```bash
docker run -d --env-file .env -p 8787:8787 ghcr.io/<repo>-api:vX.Y.Z
docker run -d --env-file .env ghcr.io/<repo>-worker:vX.Y.Z
docker run -d -p 8080:8080 ghcr.io/<repo>-web:vX.Y.Z
```
Comprovació: `GET /health` de l'API respon `{"ok":true}`; la web mostra la pantalla d'inici de sessió (no la de demostració).

En local: `supabase start` i `docker compose up --build` (vegeu `docker-compose.yml`).

## 4. Proves a l'entorn de proves de l'AEAT
Les empreses noves treballen sempre a l'entorn de proves (`aeat_env = 'test'`).
1. Puja un certificat electrònic de proves a *Configuració → Certificat*.
2. Expedeix una factura i comprova a *VERI\*FACTU* que passa a **Correcto**.
3. Executa a GitHub l'acció **Esquemes de l'AEAT** (compara els XSD amb els oficials).
4. Escaneja el QR d'una factura amb el mòbil i comprova que l'AEAT la troba.

## 5. Pas a producció (decisió de l'obligat tributari)
Requisits previs, que el programari no pot fer per tu:
- **Declaració responsable** del productor del programari (RD 1007/2023, art. 13; OM HAC/1177/2024).
- Certificat electrònic reconegut real de cada empresa.
- Confirmar amb els documents oficials de l'AEAT els punts marcats "pendent" a `docs/motor-verifactu.md` (URL del QR i càlcul de `CuotaTotal`).
- Data d'obligació segons el calendari vigent (vegeu el document de la fase 1).

Llavors:
```sql
-- Per a cada empresa que passa a producció (irreversible a la pràctica: la cadena de producció comença aquí)
update public.companies set aeat_env = 'prod', verifactu_since = current_date where id = '<empresa>';
```
i `AEAT_ALLOW_PROD=true` al worker. Els registres de proves no s'envien mai a producció: cada entorn té la seva cadena.
