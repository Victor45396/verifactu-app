# verifactu-app

Software de facturació per a autònoms i empreses d'Espanya, preparat per complir el sistema VERI*FACTU de l'AEAT
(RD 1007/2023, Orden HAC/1177/2024 i especificacions tècniques vigents).

> Estat: les 9 fases fetes. La integració amb l'AEAT està provada contra un servidor simulat que valida amb els esquemes
> oficials; l'entorn de producció de l'AEAT està bloquejat fins que es compleixin els requisits de `docs/desplegament.md`, punt 5.

## Estructura

```
apps/        web (React), api (Fastify), worker (enviaments a l'AEAT)   · fases 4-7
packages/    shared, billing, verifactu, aeat-client                   · fases 5-7
             db-tests: proves de l'esquema contra Postgres
supabase/    migracions SQL, RLS i triggers d'immutabilitat
docs/        model de dades, decisions d'arquitectura, requisits
```

Documentació:
- [Manual d'usuari](docs/manual-usuari.md) · [Desplegament](docs/desplegament.md) · [Operació](docs/operacio.md)
- [Motor de facturació](docs/motor-facturacio.md) · [Motor VERI*FACTU](docs/motor-verifactu.md) · [Integració AEAT](docs/integracio-aeat.md) · [Seguretat i RGPD](docs/seguretat.md) · [API](docs/api.md) · [Decisions (ADR)](docs/adr)

Documents de les primeres fases:
- Fase 1, requisits legals i funcionals: https://claude.ai/artifact/Fd9KT9bNH3DhVaY7hkdyp1
- Fase 2, arquitectura: https://claude.ai/artifact/Q3DmjzcNRBxW14vcpYeg3P
- Fase 3, model de dades: [docs/database.md](docs/database.md)

## Executar

Mode demostració (sense backend): `pnpm install && pnpm --filter @verifactu/web dev` i obre http://localhost:5173.

Amb dades reals: `supabase start`, copia `.env.example` a `.env` i `docker compose up --build`. Vegeu [docs/desplegament.md](docs/desplegament.md).

## Proves

Cal Node.js 22, pnpm, `xmllint` (libxml2-utils), `openssl` i un Postgres 16 accessible (per defecte `postgres://postgres:postgres@localhost:5432`).

```bash
pnpm install
pnpm typecheck
pnpm test        # totes les proves: facturació, BD, VERI*FACTU, client AEAT, API, worker i web
```

Les proves creen bases de dades netes, hi apliquen `supabase/tests/supabase-shim.sql` (simulació mínima de Supabase) i totes les migracions.
