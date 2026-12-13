/**
 * Missatge SOAP 1.1 (document/literal, soapAction buit) de l'operació RegFactuSistemaFacturacion.
 */
const NS_SOAP = 'http://schemas.xmlsoap.org/soap/envelope/';
export const NS_SF = 'https://www2.agenciatributaria.gob.es/static_files/common/internet/dep/aplicaciones/es/aeat/tike/cont/ws/SuministroInformacion.xsd';
export const NS_LR = 'https://www2.agenciatributaria.gob.es/static_files/common/internet/dep/aplicaciones/es/aeat/tike/cont/ws/SuministroLR.xsd';

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export interface EnvelopeInput {
  /** ObligadoEmision: obligat a expedir les factures. */
  issuer: { name: string; nif: string };
  /** XML de cada RegistroAlta o RegistroAnulacion, tal com està desat (amb xmlns:sum1). */
  records: string[];
}

/** Cos RegFactuSistemaFacturacion (sense l'embolcall SOAP). */
export function regFactuBody(input: EnvelopeInput): string {
  if (input.records.length === 0) throw new RangeError('Cal almenys un registre');
  if (input.records.length > 1000) throw new RangeError('Màxim 1.000 registres per enviament');
  const recs = input.records
    .map((r) => `<sum:RegistroFactura>${r.replace(/<\?xml[^>]*\?>/, '').trim()}</sum:RegistroFactura>`)
    .join('\n');
  return `<sum:RegFactuSistemaFacturacion xmlns:sum="${NS_LR}" xmlns:sum1="${NS_SF}">
<sum:Cabecera><sum1:ObligadoEmision><sum1:NombreRazon>${esc(input.issuer.name)}</sum1:NombreRazon><sum1:NIF>${esc(input.issuer.nif)}</sum1:NIF></sum1:ObligadoEmision></sum:Cabecera>
${recs}
</sum:RegFactuSistemaFacturacion>`;
}

export function regFactuEnvelope(input: EnvelopeInput): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="${NS_SOAP}">
<soapenv:Header/>
<soapenv:Body>
${regFactuBody(input)}
</soapenv:Body>
</soapenv:Envelope>`;
}
