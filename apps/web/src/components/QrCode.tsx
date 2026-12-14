import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

/** QR amb nivell de correcció M (ISO/IEC 18004), com exigeix l'OM HAC/1177/2024, art. 21. */
export function QrCode({ value, className }: { value: string; className?: string }) {
  const [svg, setSvg] = useState<string>('');
  useEffect(() => {
    let alive = true;
    QRCode.toString(value, { type: 'svg', errorCorrectionLevel: 'M', margin: 1 }).then((s) => { if (alive) setSvg(s); });
    return () => { alive = false; };
  }, [value]);
  // Com a imatge (data URL) i no com a HTML inserit: un SVG dins d'<img> no pot executar res.
  if (!svg) return <div role="img" aria-label="Codi QR de verificació de l'AEAT" className={className} />;
  return <img alt="Codi QR de verificació de l'AEAT" className={className} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} />;
}
