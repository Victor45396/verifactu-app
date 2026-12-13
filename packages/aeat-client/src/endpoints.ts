/**
 * Adreces del servei sfVerifactu segons SistemaFacturacion.wsdl de l'AEAT.
 * Els certificats de segell electrònic fan servir els servidors www10/prewww10.
 */
export type AeatEnv = 'test' | 'prod';

export const VERIFACTU_ENDPOINTS: Record<AeatEnv, { personal: string; seal: string }> = {
  test: {
    personal: 'https://prewww1.aeat.es/wlpl/TIKE-CONT/ws/SistemaFacturacion/VerifactuSOAP',
    seal: 'https://prewww10.aeat.es/wlpl/TIKE-CONT/ws/SistemaFacturacion/VerifactuSOAP',
  },
  prod: {
    personal: 'https://www1.agenciatributaria.gob.es/wlpl/TIKE-CONT/ws/SistemaFacturacion/VerifactuSOAP',
    seal: 'https://www10.agenciatributaria.gob.es/wlpl/TIKE-CONT/ws/SistemaFacturacion/VerifactuSOAP',
  },
};

/** Límit de registres per enviament (Descripción del servicio web, control de flux). */
export const MAX_RECORDS_PER_SUBMISSION = 1000;
/** Valor inicial de TiempoEsperaEnvio (segons), abans de rebre'n cap de l'AEAT. */
export const DEFAULT_WAIT_SECONDS = 60;
