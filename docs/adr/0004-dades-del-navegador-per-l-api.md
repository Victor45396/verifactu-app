# ADR 0004: el navegador accedeix a les dades només a través de l'API

**Estat:** acceptada (fase 9). Substitueix la idea de la fase 2 de llegir directament de Supabase amb RLS.

## Context
La interfície necessitava un repositori real. Hi havia dues opcions: llegir i escriure dades mestres amb `supabase-js` (PostgREST + RLS) i passar per l'API només les operacions legals, o fer-ho tot per l'API.

## Decisió
El navegador fa servir Supabase **només per a l'autenticació**. Totes les dades passen per l'API (`apps/web/src/data/live.ts`), que treballa com l'usuari (rol `authenticated`) perquè RLS i els triggers s'apliquin igualment.

## Conseqüències
- Un sol lloc on es validen les dades (zod) i es registra l'activitat; la mateixa lògica en proves i en producció.
- El repositori del navegador es prova de punta a punta contra l'API real (`apps/api/test/web-repository.test.ts`).
- RLS continua actiu com a segona barrera, i és la que protegeix si algú fa servir la clau anònima de Supabase directament.
- Cal desplegar l'API sempre (ja era necessària per a l'emissió i l'AEAT).
