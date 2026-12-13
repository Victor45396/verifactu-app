# verifactu-app

Software de facturació per a autònoms i empreses d'Espanya, preparat per complir el sistema VERI*FACTU de l'AEAT
(RD 1007/2023, Orden HAC/1177/2024 i especificacions tècniques vigents).

> Estat: fase 3 de 9 (base de dades). La integració amb l'AEAT apunta només a l'entorn de proves.

## Estructura

```
apps/        web (React), api (Fastify), worker (enviaments a l'AEAT)   · fases 4-7
packages/    shared, billing, verifactu, aeat-client                   · fases 5-7
             db-tests: proves de l'esquema contra Postgres
supabase/    migracions SQL, RLS i triggers d'immutabilitat
docs/        model de dades, decisions d'arquitectura, requisits
```

Documentació de cada fase:
- Fase 1, requisits legals i funcionals: https://claude.ai/artifact/Fd9KT9bNH3DhVaY7hkdyp1
- Fase 2, arquitectura: https://claude.ai/artifact/Q3DmjzcNRBxW14vcpYeg3P
- Fase 3, model de dades: [docs/database.md](docs/database.md)

## Proves

Cal Node.js 22, pnpm i un Postgres 16 accessible (per defecte `postgres://postgres:postgres@localhost:5432`).

```bash
pnpm install
pnpm test:db
```

Les proves creen la base de dades `verifactu_test` des de zero, hi apliquen `supabase/tests/supabase-shim.sql`
(simulació mínima de Supabase) i totes les migracions.
