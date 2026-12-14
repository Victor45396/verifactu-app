# Motor de facturació (fase 5)

Paquet `packages/billing` (`@verifactu/billing`). El fan servir l'API (càlcul definitiu en emetre) i la interfície (càlcul previ mentre s'edita), de manera que tots dos donen el mateix resultat al cèntim.

## Càlculs

| Regla | Detall | Font |
|---|---|---|
| Aritmètica | Decimal exacte (decimal.js), mai coma flotant | — |
| Arrodoniment | Al cèntim, meitat cap amunt (0,005 → 0,01), simètric per a negatius | Llei 46/1998, art. 11 |
| Base de línia | quantitat × preu × (1 − descompte), arrodonida | — |
| Desglossament | Grups per impost (L1), clau de règim (L8A), qualificació (L9) o exempció (L10), tipus i recàrrec | RD 1619/2012, art. 6.1; XSD VERI*FACTU (DetalleDesglose) |
| Quota | Base del grup × tipus, arrodonida per grup (no suma de quotes de línia) | — |
| Exempta, no subjecta, ISP (S2) | Quota 0; el tipus ha de ser 0 | XSD VERI*FACTU |
| Recàrrec d'equivalència | Només amb IVA (01) i S1 | LIVA, títol IX, cap. VII |
| Retenció IRPF | Sobre la base total; **no** forma part del total de la factura | — |
| `grand_total` | Base + quotes + recàrrec (ImporteTotal del registre) | Pendent de confirmar a la fase 6 amb la validació de l'AEAT |
| Import a cobrar | `grand_total − withholding_total` (migració 0006) | — |

## Tipus de factura (L2)

F1 factura, F2 simplificada, F3 en substitució de simplificades, R1–R4 rectificatives segons la causa (art. 80 LIVA), R5 rectificativa de simplificada. Pressupostos i albarans no són factures i no generen registre.

## Validacions abans d'emetre

Codis `Bxxx` amb el precepte que els fonamenta (vegeu `packages/billing/src/validate.ts`). Els principals:

- B001–B006 dates: expedició vàlida i no futura, venciment no anterior i avís si supera 60 dies (Llei 3/2004, art. 4).
- B010–B013 emissor: NIF vàlid, raó social (màx. 120), domicili (RD 1619/2012, art. 6.1.c–e).
- B020–B025 destinatari de factura completa: nom, NIF o identificació estrangera vàlida.
- B030–B039 línies: descripció, quantitat no nul·la, descompte 0–100, coherència exempció/tipus, recàrrec, tipus d'IVA vigents (avís).
- B050–B051 imports: màxim de l'XSD i cap factura ordinària negativa (cal rectificativa, art. 15).
- B060 simplificada: màxim 400 € IVA inclòs, o 3.000 € en les activitats de l'art. 4.1.
- B070 sèrie del tipus de document (rectificatives en sèrie pròpia).
- B080–B085 rectificatives: factura rectificada, motiu, tipus R, R5 només per a simplificades, data, substitució no negativa.

## Rectificatives

- **Per diferències (I)**: la rectificativa conté la variació. Per defecte, totes les línies de l'original en negatiu (anul·lació total).
- **Per substitució (S)**: conté els imports correctes i informa dels imports originals (BaseRectificada, CuotaRectificada, CuotaRecargoRectificado), que el motor VERI*FACTU afegirà al registre.

## Decisions de l'aplicació (no són obligació legal literal)

- No es pot expedir una factura amb data futura ni anterior a l'última de la sèrie: garanteix numeració correlativa i que el registre es genera en expedir.
- Anul·lar una factura (registre d'anul·lació) només ho pot fer un administrador, i no si té rectificatives emeses.
