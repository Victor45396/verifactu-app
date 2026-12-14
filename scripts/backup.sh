#!/usr/bin/env bash
# Còpia de seguretat xifrada de la base de dades (complementa les còpies i el PITR de Supabase).
# Ús: DATABASE_URL=... BACKUP_PASSPHRASE=... [BACKUP_DIR=./backups] scripts/backup.sh
# Genera <dir>/verifactu-<data>.dump.enc (pg_dump format custom + AES-256 amb PBKDF2) i el .sha256.
set -euo pipefail
# PG_BIN: carpeta amb pg_dump/pg_restore/psql de la mateixa versió major que el servidor
# (per exemple /usr/lib/postgresql/16/bin). Per defecte, els del PATH.
bin="${PG_BIN:+$PG_BIN/}"
: "${DATABASE_URL:?Cal DATABASE_URL}"
: "${BACKUP_PASSPHRASE:?Cal BACKUP_PASSPHRASE (mínim 20 caràcters)}"
if [ "${#BACKUP_PASSPHRASE}" -lt 20 ]; then echo "BACKUP_PASSPHRASE massa curta" >&2; exit 2; fi
dir="${BACKUP_DIR:-./backups}"
mkdir -p "$dir"
umask 077
file="$dir/verifactu-$(date -u +%Y%m%dT%H%M%SZ).dump.enc"
"${bin}pg_dump" --format=custom --compress=6 --no-owner "$DATABASE_URL" \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:BACKUP_PASSPHRASE -out "$file"
(cd "$dir" && sha256sum "$(basename "$file")" > "$(basename "$file").sha256")
echo "$file"
