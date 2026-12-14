# Manual d'usuari

## 1. Primer accés
1. Entra a l'aplicació i tria **Crea un compte** (correu i contrasenya de 12 caràcters o més). Confirma el correu.
2. Omple les dades de l'empresa: NIF, raó social i adreça. Seran les dades de l'emissor a totes les factures.
3. Ja tens les sèries (F factures, T simplificades, R rectificatives, P pressupostos, A albarans) i els tipus d'IVA habituals (21 %, 10 %, 4 % i exempt).

## 2. Configuració (*Configuració*, només administradors)
- **Empresa**: dades fiscals i de contacte.
- **Sèries**: pots crear-ne de noves (per exemple, una per botiga). Un cop creada, el codi i el comptador no es poden canviar, perquè la numeració ha de ser correlativa.
- **Tipus d'IVA** i **comptes bancaris** (l'IBAN per defecte surt a les factures).
- **Usuaris**: afegeix persones que ja tinguin compte i tria'n el rol:
  - *Administrador*: tot, incloent-hi anul·lar factures, certificat i usuaris.
  - *Facturació*: clients, productes, esborranys, emissió, rectificació i cobraments.
  - *Consulta*: només lectura (per exemple, la gestoria).
- **Certificat**: puja el certificat electrònic (.p12 o .pfx) amb la seva contrasenya. Sense certificat les factures s'expedeixen però no s'envien a l'AEAT.

## 3. Facturar
1. *Factures → Nova*: tria el client, afegeix línies (o productes) i desa l'**esborrany**. Un esborrany es pot canviar o esborrar.
2. **Emetre**: l'aplicació valida la factura, li dona el número següent, genera el registre VERI\*FACTU amb el codi QR i la bloqueja. **A partir d'aquí no es pot modificar ni esborrar.**
3. **PDF oficial** i **Enviar** (per correu, amb el PDF adjunt).
4. **Registrar cobrament**: parcial o total. Amb retenció d'IRPF, l'import a cobrar és el total menys la retenció.

**Tiquets** (factures simplificades): fins a 400 € IVA inclòs (RD 1619/2012, art. 4); no cal client.

**Pressupostos i albarans**: no són factures ni generen registre. Quan s'accepten, **Convertir en factura**.

## 4. Corregir una factura emesa
- **Rectificar**: crea una factura rectificativa (sèrie R) amb les línies en negatiu. Ajusta-la i emet-la. És la manera de corregir imports, devolucions o errors.
- **Anul·lar** (només administradors): per a una factura que no s'havia d'expedir (duplicada, per error). Cal indicar el motiu. La factura queda marcada com a anul·lada i es genera un registre d'anul·lació; no s'esborra.

## 5. VERI\*FACTU
A la pàgina *VERI\*FACTU* veus tots els registres encadenats i el seu estat a l'AEAT:
- **Pendent**: encara no s'ha enviat (l'enviament és automàtic; l'AEAT demana esperar entre enviaments).
- **Correcte**: l'AEAT l'ha acceptat.
- **Acceptat amb errors** o **Incorrecte**: un administrador hi veurà el botó **Esmenar**, que genera un registre d'esmena. Si l'error és de dades de la factura, cal una rectificativa.
- **Cadena íntegra**: comprova que cap registre s'ha alterat.

## 6. Informes
Resum per període, per trimestre, per client, per producte i factures pendents de cobrament. Exportació a Excel del llibre de factures emeses i del resum d'IVA trimestral.

## 7. Protecció de dades
Un administrador pot exportar totes les dades d'un client o anonimitzar-lo (dret de supressió). Les factures ja emeses conserven les dades del client perquè la llei obliga a guardar-les.

## 8. Mode demostració
Si l'aplicació s'obre sense connexió a Supabase, funciona en **mode demostració**: dades fictícies al navegador, sense enviaments reals.
