#!/usr/bin/env bash
set -euo pipefail

PID_FILE=".aiscan.pid"
if [ -f "$PID_FILE" ]; then
  PID="$(cat "$PID_FILE")"
  if kill -0 "$PID" 2>/dev/null; then
    kill "$PID"
    echo "Stopped aiSCAN (PID $PID)."
  else
    echo "Process $PID is not running."
  fi
  rm -f "$PID_FILE"
else
  echo "No PID file found."
fi
