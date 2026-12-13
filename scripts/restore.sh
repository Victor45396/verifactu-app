#!/usr/bin/env bash
# Restaura una còpia feta amb backup.sh en una base de dades BUIDA (mai sobre la de producció).
# Ús: TARGET_DATABASE_URL=... BACKUP_PASSPHRASE=... scripts/restore.sh <fitxer.dump.enc>
set -euo pipefail
file="${1:?Cal el fitxer de còpia}"
: "${TARGET_DATABASE_URL:?Cal TARGET_DATABASE_URL}"
: "${BACKUP_PASSPHRASE:?Cal BACKUP_PASSPHRASE}"
if [ -f "$file.sha256" ]; then (cd "$(dirname "$file")" && sha256sum --quiet -c "$(basename "$file").sha256"); fi
existing=$(psql "$TARGET_DATABASE_URL" -Atc "select count(*) from pg_tables where schemaname = 'public'")
if [ "$existing" != "0" ]; then echo "La base de dades de destinació no és buida" >&2; exit 3; fi
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE -in "$file" \
  | pg_restore --no-owner --exit-on-error --single-transaction -d "$TARGET_DATABASE_URL"
echo "Restaurat a $TARGET_DATABASE_URL"
