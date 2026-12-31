#!/usr/bin/env bash
set -euo pipefail

PORT="${PORT:-3000}"
PID_FILE=".aiscan.pid"

if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  echo "aiSCAN is already running (PID $(cat "$PID_FILE"))."
  exit 0
fi

if [ ! -f dist/server.js ]; then
  npm run build
fi

nohup node dist/server.js > storage/aiscan.log 2>&1 &
echo $! > "$PID_FILE"
echo "aiSCAN started on port ${PORT} (PID $(cat "$PID_FILE")). Logs: storage/aiscan.log"
