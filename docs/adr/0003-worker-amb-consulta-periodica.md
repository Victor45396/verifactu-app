# ADR 0003: worker amb consulta periòdica en lloc de pg-boss

**Estat:** acceptada (fase 7)

## Context
A la fase 2 es va proposar pg-boss com a cua. La font de veritat de "què falta enviar" ja és la BD: un registre sense fila a `verifactu_record_responses` està pendent. L'AEAT exigeix enviar per obligat en ordre i respectar `TiempoEsperaEnvio`.

## Decisió
El worker consulta la BD periòdicament i, per a cada NIF, agafa un bloqueig de sessió i envia els pendents. No hi ha cua separada.

## Conseqüències
- No hi ha cap estat duplicat entre una cua i la BD: un treball no es pot perdre ni quedar desincronitzat.
- El control de flux i les esperes es calculen a partir de `verifactu_submissions`.
- Diversos workers poden conviure gràcies al bloqueig per NIF.
- Latència d'enviament de fins a `POLL_SECONDS`, acceptable perquè l'AEAT ja imposa 60 s entre enviaments.
