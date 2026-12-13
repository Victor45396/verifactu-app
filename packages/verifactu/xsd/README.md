# Esquemes de l'AEAT

Còpies dels esquemes publicats per l'AEAT per al servei VERI*FACTU (versió 1.0), amb els noms originals.
Font: portal de desenvolupadors de l'AEAT (`.../static_files/common/internet/dep/aplicaciones/es/aeat/tikeV1.0/cont/ws/`).
Com que el portal no es pot descarregar des de l'entorn d'integració, s'han obtingut del repositori públic
`invoiceninja/invoiceninja` (`app/Services/EDocument/Standards/Verifactu/xsd`). Cal comparar-los amb els oficials
(SHA-256 a sota) abans de la posada en producció (fase 9).

`xmldsig-core-schema.xsd` és la còpia del W3C distribuïda per OASIS UBL 2.1 (sense DOCTYPE extern).

```
04a4e257d5bcc7d40548008abc43742d3b920fa5e0e226cba46ca44649e9f458  ConsultaLR.xsd
9285585f1513b8ba9bbd7716968bf2d753bab1471731bb7341d1a916e2bc760c  RespuestaConsultaLR.xsd
89a14c5a0af518fa358d27a4173064b321547c2b814b4cb81e63ab313bfb3f73  RespuestaSuministro.xsd
4b1a91568a094c256d63018def55647ba5cb77de31563100b79d81d221cc1a03  SuministroInformacion.xsd
da98a5b4534e632f31cbfe8eb412652cf9baa1632c235fcca5fd4e853391950b  SuministroLR.xsd
101909c9f06456d61ddcc4fb982f1d40dc357b439f393b1a2eb46e42acd60809  xmldsig-core-schema.xsd
69cec5e85f39d1ca9f0a6b85b68419996c2945f9bc8354e42135bd6236e66226  SistemaFacturacion.wsdl
```
