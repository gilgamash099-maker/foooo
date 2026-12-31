#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="storage/backups"
mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d_%H%M%S)"
TARGET="${1:-${BACKUP_DIR}/aiscan_backup_${STAMP}.tar.gz}"

if [ -e "$TARGET" ]; then
  echo "Refusing to overwrite existing backup: $TARGET"
  exit 1
fi

tar -czf "$TARGET" \
  --exclude="storage/backups" \
  --exclude="storage/aiscan.log" \
  storage/

echo "Backup created at: $TARGET"
