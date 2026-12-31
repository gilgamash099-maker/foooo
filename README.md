# aiSCAN — Sports Card Collection Manager

A computer-hosted sports trading card scanning, Gemini Vision identification, duplicate management, physical sorting, storage tracking, and collection valuation platform.

> Strictly collection-focused: no marketplace selling or listing integrations.

## Workflow

**Smartphone Camera** → **Local Wi-Fi Server** → **Gemini Vision Identification** → **Duplicate Detection** → **Automatic Sorting** → **Review Center** → **Collection Inventory & Valuation** → **CSV / Excel / JSON Export**

## Key Features

- **Continuous Wireless Card Scanner** — Uses browser `MediaDevices` with local offscreen-canvas card-edge detection, frame stability checks, configurable cooldown, and 64-bit dHash duplicate suppression (raw video frames are never sent to Gemini). Supports Continuous Auto, Manual, Front+Back pairing, and Batch file upload.
- **Gemini Vision Identification** — Server-side `@google/genai` structured extraction (`gemini-helium`) covering player, team, sport, year, manufacturer, set, card number, parallel, rookie/insert/refractor/auto/patch/serial flags, condition/grading, per-field confidence, uncertain fields, and visual evidence notes.
- **SQLite Persistence** — Stored locally in `storage/aiscan.db` (mirrored in `prisma/schema.prisma`) with permanent card IDs (`CRD-XXXXXX`), full audit logs, value history snapshots, and permanent preservation of front/back images in `storage/images/`.
- **Real-Time Socket.IO Sync** — Instant updates across desktop dashboard and paired smartphones.
- **QR Device Pairing & Local HTTPS** — Cryptographically random pairing codes and hashed bearer tokens, LAN IP auto-detection, device revocation, and optional local HTTPS certificates (`certificates/key.pem`, `certificates/cert.pem`).
- **Collection Valuation** — Clearly separates completed sold sales from active asking prices and raw vs graded cards. Supports live web-grounded research and manual verified comp logging without fabricating prices.
- **Sorting Center & Printable Labels** — Physical box/row/slot management with automatic sorting rules and clean printable box divider labels.
- **Duplicate Manager** — Distinguishes exact duplicates from parallel/serial variants and blocks automatic merging of different parallels or numbered cards.
- **Exports & Backup** — Download formula-safe CSV, multi-sheet Excel (`.xlsx`), JSON archives, and SQLite `.db` backups.

## Local Desktop Setup

```bash
chmod +x scripts/*.sh
./scripts/setup.sh
```

Set `GEMINI_API_KEY` in `.env`, then start the server:

```bash
./scripts/start.sh
```

Stop the server:

```bash
./scripts/stop.sh
```

Backup & restore `storage/`:

```bash
./scripts/backup.sh
./scripts/restore.sh storage/backups/<archive>.tar.gz --confirm
```

### Local HTTPS (for Smartphone Rear Camera over Wi-Fi)

```bash
mkcert -key-file certificates/key.pem -cert-file certificates/cert.pem <YOUR_LAN_IP>
```

Set `ENABLE_HTTPS=true` in `.env` and restart the server. Open **Network Manager** on your desktop to scan the QR code from your smartphone.
