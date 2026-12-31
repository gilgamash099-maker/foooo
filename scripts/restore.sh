#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: ./scripts/restore.sh <path-to-backup.tar.gz> [--confirm]"
  exit 1
fi

ARCHIVE="$1"
CONFIRM="${2:-}"

if [ ! -f "$ARCHIVE" ]; then
  echo "Backup file not found: $ARCHIVE"
  exit 1
fi

if [ "$CONFIRM" != "--confirm" ]; then
  echo "Dry run check passed for $ARCHIVE. Re-run with --confirm to restore into storage/."
  exit 0
fi

tar -xzf "$ARCHIVE" -C .
echo "Restored backup from $ARCHIVE. Restart aiSCAN to reload the database."
