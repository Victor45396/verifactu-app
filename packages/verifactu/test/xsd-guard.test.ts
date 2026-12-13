import { expect, it } from 'vitest';
import { registroAltaXml } from '../src/index.js';
import { altaCtx, system, validateAgainstXsd } from './helpers.js';

it('la validació XSD detecta un registre incorrecte (control de la prova)', () => {
  const ok = registroAltaXml(altaCtx(), system, null, '2026-12-13T10:00:00+01:00', 'A'.repeat(64));
  const bad = ok.replace('<sum1:TipoFactura>F1</sum1:TipoFactura>', '<sum1:TipoFactura>F9</sum1:TipoFactura>');
  expect(validateAgainstXsd([bad]).ok).toBe(false);
  const reordered = ok.replace(/(<sum1:CuotaTotal>[^<]+<\/sum1:CuotaTotal>\n)(\s*<sum1:ImporteTotal>[^<]+<\/sum1:ImporteTotal>\n)/, '$2$1');
  expect(validateAgainstXsd([reordered]).ok).toBe(false);
});
