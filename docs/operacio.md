# Guia d'operació

## Vigilància diària
- **Enviaments**: a *VERI\*FACTU* (o `GET /verifactu/submissions`). Si l'últim enviament no té estat global, l'AEAT no ha respost: el worker reintenta sol (60 s, 120 s… fins a 1 h).
- **Registres rebutjats** (`Incorrecto`) o **acceptats amb errors**: un administrador els esmena des del detall del registre (*Esmenar*). Es genera un registre nou; l'original no es toca mai.
- **Integritat**: `GET /verifactu/integrity` ha de tornar `ok: true`. Si no, **no toquis res**: conserva la base de dades tal com està i revisa el registre d'activitat.
- **Registres del worker**: una línia JSON per enviament (`aeat`) o error (`error`).

## Incidències habituals
| Símptoma | Causa | Què fer |
|---|---|---|
| `skipped: no_certificate` | Empresa sense certificat o caducat | Pujar-ne un de nou |
| `skipped: prod_disabled` | Empresa a producció amb `AEAT_ALLOW_PROD=false` | Revisar el pas a producció |
| `failed: HTTP 5xx` / temps esgotat | AEAT no disponible | Cap: es reintenta sol |
| `failed: SOAP Fault` | Missatge rebutjat sencer | Mirar `fault_message`; sol ser un certificat no vàlid |
| 409 `VF0xx`/`VF2xx` a l'API | Intent de modificar dades protegides | Esperat: la BD ho impedeix |

## Còpies de seguretat
- Supabase: còpies diàries / PITR segons el pla.
- Còpia xifrada setmanal fora de Supabase: `scripts/backup.sh` (vegeu `docs/seguretat.md`). Prova de restauració trimestral amb `scripts/restore.sh` en una base de dades buida.
- Conservació: com a mínim el termini de prescripció tributària (Llei 58/2003, art. 66 i 70). Els registres de facturació no s'esborren mai.

## Claus
- `CERT_MASTER_KEY`: canviar-la implica tornar a pujar tots els certificats. Guarda-la en un gestor de secrets i en una còpia fora de línia.
- `BACKUP_PASSPHRASE`: sense ella les còpies no es poden restaurar.

## Actualitzacions
1. Totes les proves en verd a la PR.
2. Etiqueta `vX.Y.Z` → es publiquen les imatges.
3. `supabase db push` (les migracions són només d'afegir; mai es modifica una migració ja aplicada).
4. Actualitza API, worker i web. El worker es pot aturar en qualsevol moment: no deixa enviaments a mitges.
5. Si canvia la versió del programari, actualitza `VF_SYSTEM_VERSION`.
