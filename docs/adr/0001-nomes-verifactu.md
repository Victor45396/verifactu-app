# ADR 0001 · Sistema "només VERI*FACTU"

**Estat:** acceptada (2026-12-13)

**Context.** Un SIF pot funcionar en mode VERI*FACTU (remet cada registre a l'AEAT) o NO VERI*FACTU (conserva els
registres signats amb XAdES i un registre d'esdeveniments).

**Decisió.** L'aplicació només funcionarà en mode VERI*FACTU.

**Conseqüències.** Segons l'art. 3 de l'Orden HAC/1177/2024, no cal signar electrònicament els registres ni portar el
registre d'esdeveniments (FAQ de desenvolupadors de l'AEAT v1.3). A canvi, cal enviar tots els registres, gestionar
reintents i mantenir el mode fins al 31 de desembre de cada any (art. 17).
