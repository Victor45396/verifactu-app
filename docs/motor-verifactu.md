# Motor VERI*FACTU (fase 6)

Paquet `packages/verifactu` (`@verifactu/verifactu`). Genera el registre de facturació d'alta o d'anul·lació dins de la mateixa transacció en què s'expedeix o s'anul·la la factura.

## Fonts i com s'han verificat

| Element | Font | Verificació |
|---|---|---|
| Camps i ordre de l'XML | `SuministroInformacion.xsd` i `SuministroLR.xsd` v1.0 de l'AEAT (còpia a `packages/verifactu/xsd`, amb SHA-256) | Cada prova valida l'XML generat amb l'XSD i `xmllint`, i una prova de control comprova que un XML incorrecte es rebutja |
| Empremta | AEAT, especificació de la huella (SHA-256, `camp=valor&…`, UTF-8, hexadecimal en majúscules) | Vector oficial de l'apartat 6.1 reproduït exactament |
| ImporteTotal | AEAT, FAQ per a desenvolupadors, apartat 20: base + quota + recàrrec; la retenció no hi compta | Proves de l'API i del paquet |
| CuotaTotal | Quotes repercutides + recàrrec d'equivalència | **Pendent de confirmar** amb el document "Validaciones y errores" de l'AEAT. Una diferència només dona un avís (AceptadoConErrores) |
| Destinataris | No s'informen en F2 ni R5 | Secundari (resum de les validacions de l'AEAT); a confirmar |
| Hora de generació | ISO 8601 amb zona de Madrid; marge d'1 minut (OM HAC/1177/2024 i FAQ, apartat 15) | La BD rebutja desviacions de més de 60 s (VF121) |
| QR | OM HAC/1177/2024, art. 20 i 21: 30–40 mm, ISO/IEC 18004, nivell M, NIF + número + data + import | URL `…/wlpl/TIKE-CONT/ValidarQR?nif=&numserie=&fecha=&importe=`: coincideix en dues implementacions independents. **Pendent de confirmar** amb el PDF oficial de l'AEAT |
| Llegenda | OM art. 20: "VERI*FACTU" o "Factura verificable en la sede electrónica de la AEAT" | Al PDF i a la vista de factura |

## Flux

1. Bloqueig per NIF (`pg_advisory_xact_lock`) i lectura de l'últim registre: encadenament serialitzat, també per al primer registre.
2. Hora de generació (Madrid), CuotaTotal i ImporteTotal.
3. Empremta: `IDEmisorFactura=…&NumSerieFactura=…&FechaExpedicionFactura=…&TipoFactura=…&CuotaTotal=…&ImporteTotal=…&Huella=<anterior>&FechaHoraHusoGenRegistro=…` (anul·lació: 5 camps).
4. XML del registre (`RegistroAlta` o `RegistroAnulacion`) amb `Encadenamiento` (`PrimerRegistro` o `RegistroAnterior`), `SistemaInformatico`, `TipoHuella=01` i `Huella`.
5. Inserció. La BD torna a comprovar seqüència, enllaç, hora i empremta, i després impedeix qualsevol canvi o esborrat (VF001).

## Casos coberts

- Alta F1, F2, F3, R1–R5; rectificatives per substitució (`ImporteRectificacion`) i per diferències; `FacturasRectificadas`.
- Desglossament: IVA, IGIC, IPSI, exempcions E1–E6, no subjectes N1/N2, inversió del subjecte passiu S2, recàrrec d'equivalència. Màxim 12 grups per registre (XSD).
- Destinatari amb NIF o `IDOtro`.
- Esmenes (`Subsanacion=S`, `RechazoPrevio`) i anul·lacions amb `SinRegistroPrevio`: el motor ja les sap generar; l'API les farà servir a la fase 7 segons la resposta de l'AEAT.

## Sistema informàtic

Les dades de `SistemaInformatico` (productor, NIF, nom, codi de 2 posicions, versió, número d'instal·lació) es configuren amb les variables `VF_*`. El número d'instal·lació no es pot repetir mai (FAQ, apartat 4). Sense aquestes dades, l'API no deixa expedir factures.

## Integritat i historial

- `GET /v1/companies/:id/verifactu/records`: historial amb l'estat de cada registre (paginat per `chain_seq`).
- `GET /v1/companies/:id/verifactu/records/:recordId`: registre complet (XML, cadena d'entrada) i respostes de l'AEAT.
- `GET /v1/companies/:id/verifactu/integrity`: recalcula totes les empremtes i comprova enllaços i seqüència.

## Revisió de la fase 9 contra documents oficials

Consultats el 13-12-2026 a la seu electrònica de l'AEAT:

| Punt | Document | Resultat |
|---|---|---|
| Màxim 1.000 registres per enviament | *Veri-Factu_Descripcion_SWeb*, apartat 3 | Confirmat |
| `TiempoEsperaEnvio` inicial de 60 s | *Descripcion_SWeb*, apartat 6.4.4.1 | Confirmat |
| Ubicació dels XSD i del WSDL | *Descripcion_SWeb*, apartats 7 i 8 (`prewww2.aeat.es` / `www2.agenciatributaria.gob.es`, `…/tikeV1.0/cont/ws/`) | Confirmada. Les còpies no s'han pogut comparar byte a byte des d'aquí: ho fa l'acció de GitHub **Esquemes de l'AEAT** (`scripts/verify-aeat-schemas.sh`) |
| `ImporteTotal` inclou recàrrec d'equivalència i no la retenció; marge de 10 € | *FAQs-Desarrolladores*, apartat 20 | Confirmat |
| `CuotaTotal` | *FAQs-Desarrolladores* i *Descripcion_SWeb* no la defineixen | **Continua pendent** (document *Validaciones y errores*). Una diferència només produiria un avís |
| URL del QR | *DetalleEspecificacTecnCodigoQRfactura.pdf* | **No accessible des de l'entorn de desenvolupament.** Continua pendent: cal comprovar-ho escanejant un QR en l'entorn de proves (`docs/desplegament.md`, punt 4) |
