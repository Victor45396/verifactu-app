# ADR 0002 · Immutabilitat garantida a la base de dades

**Estat:** acceptada (2026-12-13)

**Decisió.** Les regles d'inalterabilitat i traçabilitat no depenen només del codi de l'API: la base de dades les
imposa amb triggers (taules només d'afegir, verificació de l'empremta i de l'encadenament, emissió atòmica).

**Conseqüències.** Un error de programació o un accés directe a la base de dades no pot trencar la cadena. Cap
migració futura pot desactivar aquests triggers sense que les proves de `packages/db-tests` fallin.
