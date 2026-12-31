#!/usr/bin/env bash
set -euo pipefail

echo "Setting up aiSCAN local server..."
mkdir -p storage/images storage/backups certificates

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example — set GEMINI_API_KEY before starting."
fi

npm install
npm run build
echo "Setup complete. Run ./scripts/start.sh to launch aiSCAN."
