#!/usr/bin/env bash
# Compara les còpies de packages/verifactu/xsd amb les publicades per l'AEAT
# (Veri-Factu_Descripcion_SWeb, apartats 7 i 8). S'ha d'executar des d'una xarxa amb accés a l'AEAT.
# Ús: scripts/verify-aeat-schemas.sh [test|prod]
set -euo pipefail
env="${1:-test}"
case "$env" in
  test) host="https://prewww2.aeat.es" ;;
  prod) host="https://www2.agenciatributaria.gob.es" ;;
  *) echo "Entorn desconegut: $env" >&2; exit 2 ;;
esac
base="$host/static_files/common/internet/dep/aplicaciones/es/aeat/tikeV1.0/cont/ws"
dir="$(cd "$(dirname "$0")/../packages/verifactu/xsd" && pwd)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
fail=0
for f in SistemaFacturacion.wsdl SuministroInformacion.xsd SuministroLR.xsd ConsultaLR.xsd RespuestaSuministro.xsd RespuestaConsultaLR.xsd; do
  curl -fsS --retry 3 -o "$tmp/$f" "$base/$f"
  if cmp -s "$tmp/$f" "$dir/$f"; then echo "OK        $f"
  else echo "DIFERENT  $f ($(sha256sum "$tmp/$f" | cut -c1-16)… oficial vs $(sha256sum "$dir/$f" | cut -c1-16)… còpia)"; fail=1; fi
done
exit $fail
