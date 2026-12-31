import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import QRCode from 'qrcode';
import { Server as SocketIOServer } from 'socket.io';
import * as XLSX from 'xlsx';
import { z } from 'zod';
import {
  DB_PATH,
  computeCardType,
  db,
  findDuplicateCandidates,
  generatePermanentCardId,
  hydrateCard,
  initDatabase,
  logAudit,
  recordValueSnapshot,
  suggestStorageAssignment,
} from './server/db.ts';
import {
  identifySportsCardWithGemini,
  researchCardValuationWithGemini,
} from './server/gemini.ts';
import {
  BACKUPS_DIR,
  CERTS_DIR,
  csvEscape,
  ensureStorageDirs,
  generateDeviceToken,
  generatePairingCode,
  getLanAddresses,
  hammingDistanceHex,
  hashToken,
  parseDataUrlImage,
  readImageAsBase64,
  resolveSafeBackupPath,
  resolveSafeImagePath,
  safeEqualHex,
  saveImageBuffer,
} from './server/security.ts';

ensureStorageDirs();
initDatabase();

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Optional local HTTPS when certificates exist and ENABLE_HTTPS=true
const keyPath = path.resolve(CERTS_DIR, 'key.pem');
const certPath = path.resolve(CERTS_DIR, 'cert.pem');
const useHttps =
  process.env.ENABLE_HTTPS === 'true' && fs.existsSync(keyPath) && fs.existsSync(certPath);

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '28mb' }));

// Rate limiters
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
});
const uploadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 90,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Upload rate limit exceeded. Pause scanning briefly and retry.' },
});
const pairLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
});

app.use('/api', apiLimiter);

// Create HTTP or HTTPS server
const httpServer = useHttps
  ? https.createServer({ key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) }, app)
  : http.createServer(app);

// Attach Socket.IO on same port
const io = new SocketIOServer(httpServer, {
  cors: { origin: true, credentials: true },
});

// Track active device sockets and live scanner telemetry
const socketDeviceMap = new Map<string, string>();
const activeScannersMap = new Map<
  string,
  {
    socketId: string;
    deviceId: string | null;
    deviceName: string;
    active: boolean;
    paused: boolean;
    mode: string;
    sessionCaptures: number;
    timestamp: string;
  }
>();

io.on('connection', (socket) => {
  const token = typeof socket.handshake.auth?.deviceToken === 'string'
    ? socket.handshake.auth.deviceToken
    : null;

  if (token) {
    const tokenHash = hashToken(token);
    const device = db
      .prepare(`SELECT id, authorized FROM devices WHERE device_token_hash = ?`)
      .get(tokenHash) as { id: string; authorized: number } | undefined;

    if (device && device.authorized) {
      socketDeviceMap.set(socket.id, device.id);
      db.prepare(`UPDATE devices SET is_online = 1, last_connected = ? WHERE id = ?`).run(
        new Date().toISOString(),
        device.id
      );
      io.emit('device:updated', { id: device.id, isOnline: true });
    } else if (device && !device.authorized) {
      socket.emit('device:revoked');
      socket.disconnect(true);
      return;
    }
  }

  socket.emit('server:hello', {
    connectedClients: io.engine.clientsCount,
    timestamp: new Date().toISOString(),
  });
  socket.emit('queue:status', getQueueStatus());
  socket.emit('scanners:snapshot', Array.from(activeScannersMap.values()));

  socket.on('scanner:status', (payload: unknown) => {
    if (typeof payload !== 'object' || payload === null) return;
    const deviceId = socketDeviceMap.get(socket.id) ?? null;
    let deviceName = 'Browser Scanner';
    if (deviceId) {
      const dev = db
        .prepare(`SELECT device_name FROM devices WHERE id = ?`)
        .get(deviceId) as { device_name: string } | undefined;
      if (dev?.device_name) deviceName = dev.device_name;
    }
    const p = payload as {
      active?: boolean;
      paused?: boolean;
      mode?: string;
      sessionCaptures?: number;
      deviceName?: string;
    };
    const entry = {
      socketId: socket.id,
      deviceId,
      deviceName:
        typeof p.deviceName === 'string' && p.deviceName.trim()
          ? p.deviceName.trim().slice(0, 60)
          : deviceName,
      active: Boolean(p.active),
      paused: Boolean(p.paused),
      mode: typeof p.mode === 'string' ? p.mode.slice(0, 24) : 'auto',
      sessionCaptures: Math.max(0, Number(p.sessionCaptures || 0)),
      timestamp: new Date().toISOString(),
    };
    if (entry.active) {
      activeScannersMap.set(socket.id, entry);
    } else {
      activeScannersMap.delete(socket.id);
    }
    io.emit('scanner:telemetry', entry);
    io.emit('scanners:snapshot', Array.from(activeScannersMap.values()));
  });

  socket.on('disconnect', () => {
    if (activeScannersMap.has(socket.id)) {
      activeScannersMap.delete(socket.id);
      io.emit('scanners:snapshot', Array.from(activeScannersMap.values()));
    }
    const deviceId = socketDeviceMap.get(socket.id);
    if (deviceId) {
      socketDeviceMap.delete(socket.id);
      const stillConnected = Array.from(socketDeviceMap.values()).includes(deviceId);
      if (!stillConnected) {
        db.prepare(`UPDATE devices SET is_online = 0, last_connected = ? WHERE id = ?`).run(
          new Date().toISOString(),
          deviceId
        );
        io.emit('device:updated', { id: deviceId, isOnline: false });
      }
    }
  });
});

// Helper: authenticate optional mobile device token on upload routes
function resolveRequestDevice(req: Request): { deviceId: string | null; rejected: boolean } {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    // Allow same-origin desktop browser direct uploads (without a mobile token)
    return { deviceId: null, rejected: false };
  }
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) return { deviceId: null, rejected: true };
  const tokenHash = hashToken(rawToken);
  const device = db
    .prepare(`SELECT id, device_token_hash, authorized FROM devices WHERE device_token_hash = ?`)
    .get(tokenHash) as { id: string; device_token_hash: string; authorized: number } | undefined;

  if (!device || !safeEqualHex(device.device_token_hash, tokenHash)) {
    return { deviceId: null, rejected: true };
  }
  if (!device.authorized) {
    return { deviceId: null, rejected: true };
  }
  db.prepare(`UPDATE devices SET last_connected = ?, is_online = 1 WHERE id = ?`).run(
    new Date().toISOString(),
    device.id
  );
  return { deviceId: device.id, rejected: false };
}

function getSetting(key: string, fallback: string): string {
  const row = db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? fallback;
}

function getDashboardSummary() {
  const cardTotals = db
    .prepare(`
      SELECT
        COUNT(*) as totalCards,
        COALESCE(SUM(quantity), 0) as totalQuantity,
        COALESCE(SUM(COALESCE(estimated_value, 0) * quantity), 0) as totalEstimatedValue,
        COALESCE(SUM(COALESCE(purchase_cost, 0) * quantity), 0) as totalPurchaseCost,
        SUM(CASE WHEN identification_status = 'pending_review' OR identification_status = 'needs_attention' THEN 1 ELSE 0 END) as pendingReview,
        SUM(CASE WHEN identification_status = 'verified' THEN 1 ELSE 0 END) as verifiedCards,
        SUM(CASE WHEN condition = 'Graded' THEN 1 ELSE 0 END) as gradedCards,
        SUM(CASE WHEN estimated_value IS NOT NULL THEN 1 ELSE 0 END) as valuedCards
      FROM cards
      WHERE identification_status != 'rejected'
    `)
    .get() as Record<string, number>;

  const scanTotals = db
    .prepare(`
      SELECT
        COUNT(*) as totalScans,
        SUM(CASE WHEN scan_status = 'queued' THEN 1 ELSE 0 END) as queuedScans,
        SUM(CASE WHEN scan_status = 'processing' THEN 1 ELSE 0 END) as processingScans,
        SUM(CASE WHEN scan_status = 'failed' THEN 1 ELSE 0 END) as failedScans
      FROM scans
    `)
    .get() as Record<string, number>;

  const bySport = db
    .prepare(`
      SELECT
        sport,
        COUNT(*) as cardCount,
        COALESCE(SUM(quantity), 0) as totalQuantity,
        COALESCE(SUM(COALESCE(purchase_cost, 0) * quantity), 0) as totalCost,
        COALESCE(SUM(COALESCE(estimated_value, 0) * quantity), 0) as totalValue
      FROM cards
      WHERE identification_status != 'rejected'
      GROUP BY sport
      ORDER BY totalValue DESC, cardCount DESC
    `)
    .all();

  const byGradingCompany = db
    .prepare(`
      SELECT
        CASE WHEN condition = 'Graded' AND grading_company != '' THEN grading_company ELSE 'Raw (Ungraded)' END as gradingCompany,
        COUNT(*) as cardCount,
        COALESCE(SUM(quantity), 0) as totalQuantity,
        COALESCE(SUM(COALESCE(purchase_cost, 0) * quantity), 0) as totalCost,
        COALESCE(SUM(COALESCE(estimated_value, 0) * quantity), 0) as totalValue
      FROM cards
      WHERE identification_status != 'rejected'
      GROUP BY gradingCompany
      ORDER BY totalValue DESC, cardCount DESC
    `)
    .all();

  const highestValueCards = db
    .prepare(`
      SELECT c.*,
        (SELECT original_path FROM scan_images si WHERE si.card_id = c.id AND si.image_type = 'front' ORDER BY si.created_at DESC LIMIT 1) as frontImageUrl
      FROM cards c
      WHERE c.identification_status != 'rejected'
      ORDER BY COALESCE(c.estimated_value, 0) DESC, c.created_at DESC
      LIMIT 5
    `)
    .all();

  const recentScans = db
    .prepare(`
      SELECT s.*, c.player as cardPlayer, c.year as cardYear, c.set_name as cardSetName, c.overall_confidence as cardConfidence
      FROM scans s
      LEFT JOIN cards c ON c.id = s.card_id
      ORDER BY s.created_at DESC
      LIMIT 8
    `)
    .all();

  const snapshots = db
    .prepare(`SELECT * FROM value_snapshots ORDER BY recorded_at ASC LIMIT 30`)
    .all();

  const deviceCount = db
    .prepare(`SELECT COUNT(*) as total, SUM(CASE WHEN is_online = 1 THEN 1 ELSE 0 END) as online FROM devices WHERE authorized = 1`)
    .get() as { total: number; online: number | null };

  return {
    totals: {
      totalCards: cardTotals.totalCards || 0,
      totalQuantity: cardTotals.totalQuantity || 0,
      totalEstimatedValue: Number((cardTotals.totalEstimatedValue || 0).toFixed(2)),
      totalPurchaseCost: Number((cardTotals.totalPurchaseCost || 0).toFixed(2)),
      pendingReview: cardTotals.pendingReview || 0,
      verifiedCards: cardTotals.verifiedCards || 0,
      gradedCards: cardTotals.gradedCards || 0,
      valuedCards: cardTotals.valuedCards || 0,
      totalScans: scanTotals.totalScans || 0,
      queuedScans: scanTotals.queuedScans || 0,
      processingScans: scanTotals.processingScans || 0,
      failedScans: scanTotals.failedScans || 0,
      authorizedDevices: deviceCount.total || 0,
      onlineDevices: deviceCount.online || 0,
    },
    bySport,
    byGradingCompany,
    highestValueCards,
    recentScans,
    snapshots,
    aiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
  };
}

// Asynchronous in-memory AI processing queue with pause/resume & startup recovery
const processingQueue: string[] = [];
const idempotentUploadMap = new Map<string, string>(); // clientCaptureId -> scanId
let queueActive = false;
let queuePaused = false;
let activeScanId: string | null = null;
let totalProcessedSession = 0;

function getQueueStatus() {
  const counts = db
    .prepare(`
      SELECT
        SUM(CASE WHEN scan_status = 'queued' THEN 1 ELSE 0 END) as pendingCount,
        SUM(CASE WHEN scan_status = 'processing' THEN 1 ELSE 0 END) as processingCount,
        SUM(CASE WHEN scan_status = 'failed' THEN 1 ELSE 0 END) as failedCount
      FROM scans
    `)
    .get() as { pendingCount: number | null; processingCount: number | null; failedCount: number | null };

  return {
    paused: queuePaused,
    activeScanId,
    pendingCount: Math.max(processingQueue.length, counts.pendingCount || 0),
    processingCount: counts.processingCount || 0,
    failedCount: counts.failedCount || 0,
    totalProcessedSession,
  };
}

function broadcastQueueStatus(): void {
  io.emit('queue:status', getQueueStatus());
}

// Recover any orphaned processing scans after server restart
db.prepare(`UPDATE scans SET scan_status = 'queued', error_message = '' WHERE scan_status = 'processing'`).run();

function enqueueScanForAi(scanId: string): void {
  if (!processingQueue.includes(scanId)) {
    processingQueue.push(scanId);
  }
  broadcastQueueStatus();
  if (!queuePaused) {
    void drainQueue();
  }
}

async function drainQueue(): Promise<void> {
  if (queueActive || queuePaused) return;
  queueActive = true;
  try {
    while (processingQueue.length > 0 && !queuePaused) {
      const scanId = processingQueue.shift()!;
      activeScanId = scanId;
      broadcastQueueStatus();
      await processScanWithGemini(scanId);
      totalProcessedSession++;
      activeScanId = null;
      broadcastQueueStatus();
    }
  } finally {
    activeScanId = null;
    queueActive = false;
    broadcastQueueStatus();
  }
}

async function processScanWithGemini(scanId: string): Promise<void> {
  const scan = db.prepare(`SELECT * FROM scans WHERE id = ?`).get(scanId) as
    | Record<string, unknown>
    | undefined;
  if (!scan) return;

  const frontPath = String(scan.front_image_path || '');
  const backPath = String(scan.back_image_path || '');
  if (!frontPath && !backPath) {
    db.prepare(`UPDATE scans SET scan_status = 'failed', error_message = ? WHERE id = ?`).run(
      'No image attached to scan.',
      scanId
    );
    io.emit('scan:updated', { id: scanId, scanStatus: 'failed', errorMessage: 'No image attached to scan.' });
    return;
  }

  db.prepare(`UPDATE scans SET scan_status = 'processing', attempts = attempts + 1, error_message = '' WHERE id = ?`).run(scanId);
  io.emit('scan:updated', { id: scanId, scanStatus: 'processing' });

  try {
    const imgInputs: Array<{ label: 'front' | 'back'; base64: string; mimeType: string }> = [];
    if (frontPath) {
      const f = readImageAsBase64(frontPath);
      if (f) imgInputs.push({ label: 'front', ...f });
    }
    if (backPath) {
      const b = readImageAsBase64(backPath);
      if (b) imgInputs.push({ label: 'back', ...b });
    }
    if (imgInputs.length === 0) {
      throw new Error('Stored scan image file could not be read.');
    }

    const aiResult = await identifySportsCardWithGemini(imgInputs);
    const now = new Date().toISOString();
    const cardType = computeCardType({
      rookie: aiResult.rookie,
      insert_card: aiResult.insertCard,
      parallel: aiResult.parallel,
      refractor: aiResult.refractor,
      autograph: aiResult.autograph,
      patch: aiResult.patch,
      memorabilia: aiResult.memorabilia,
      serial_number: aiResult.serialNumber,
    });

    const autoAssign = getSetting('autoAssignStorage', 'true') === 'true';
    const existingCardId = scan.card_id ? String(scan.card_id) : null;
    const cardId = existingCardId || generatePermanentCardId();
    const storageSuggestion = autoAssign
      ? suggestStorageAssignment({
          sport: aiResult.sport,
          card_type: cardType,
          rookie: aiResult.rookie,
          autograph: aiResult.autograph,
          patch: aiResult.patch,
          serial_number: aiResult.serialNumber,
        })
      : { storage_box_id: null, storage_row: '', storage_slot: '' };

    const reviewStatus =
      aiResult.verificationStatus === 'low_confidence' || aiResult.uncertainFields.length >= 4
        ? 'needs_attention'
        : 'pending_review';

    if (existingCardId) {
      db.prepare(`
        UPDATE cards SET
          player = ?, team = ?, sport = ?, league = ?, year = ?,
          manufacturer = ?, set_name = ?, card_number = ?, parallel = ?,
          rookie = ?, insert_card = ?, refractor = ?, autograph = ?,
          patch = ?, memorabilia = ?, serial_number = ?, card_type = ?,
          condition = ?, grading_company = ?, grade = ?,
          corner_notes = ?, edge_notes = ?, surface_notes = ?,
          centering_notes = ?, damage_notes = ?,
          identification_status = ?, overall_confidence = ?,
          field_confidence_json = ?, uncertain_fields_json = ?,
          evidence_notes = ?, updated_at = ?
        WHERE id = ?
      `).run(
        aiResult.player || 'Unknown Player',
        aiResult.team || '',
        aiResult.sport || 'Other',
        aiResult.league || '',
        aiResult.year ?? null,
        aiResult.manufacturer || '',
        aiResult.setName || '',
        aiResult.cardNumber || '',
        aiResult.parallel || '',
        aiResult.rookie ? 1 : 0,
        aiResult.insertCard ? 1 : 0,
        aiResult.refractor ? 1 : 0,
        aiResult.autograph ? 1 : 0,
        aiResult.patch ? 1 : 0,
        aiResult.memorabilia ? 1 : 0,
        aiResult.serialNumber || '',
        cardType,
        aiResult.condition || 'Raw',
        aiResult.gradingCompany || 'Raw',
        aiResult.grade || '',
        aiResult.cornerNotes || '',
        aiResult.edgeNotes || '',
        aiResult.surfaceNotes || '',
        aiResult.centeringNotes || '',
        aiResult.damageNotes || '',
        reviewStatus,
        Number(aiResult.overallConfidence ?? 0),
        JSON.stringify(aiResult.fieldConfidence || {}),
        JSON.stringify(aiResult.uncertainFields || []),
        aiResult.evidenceNotes || '',
        now,
        cardId
      );
      logAudit(cardId, 'ai_reidentified', null, { player: aiResult.player, setName: aiResult.setName });
    } else {
      db.prepare(`
        INSERT INTO cards (
          id, player, team, sport, league, year, manufacturer, set_name, card_number,
          parallel, rookie, insert_card, refractor, autograph, patch, memorabilia,
          serial_number, card_type, condition, grading_company, grade,
          corner_notes, edge_notes, surface_notes, centering_notes, damage_notes,
          quantity, purchase_cost, identification_status, overall_confidence,
          field_confidence_json, uncertain_fields_json, evidence_notes,
          storage_box_id, storage_row, storage_slot, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        cardId,
        aiResult.player || 'Unknown Player',
        aiResult.team || '',
        aiResult.sport || 'Other',
        aiResult.league || '',
        aiResult.year ?? null,
        aiResult.manufacturer || '',
        aiResult.setName || '',
        aiResult.cardNumber || '',
        aiResult.parallel || '',
        aiResult.rookie ? 1 : 0,
        aiResult.insertCard ? 1 : 0,
        aiResult.refractor ? 1 : 0,
        aiResult.autograph ? 1 : 0,
        aiResult.patch ? 1 : 0,
        aiResult.memorabilia ? 1 : 0,
        aiResult.serialNumber || '',
        cardType,
        aiResult.condition || 'Raw',
        aiResult.gradingCompany || 'Raw',
        aiResult.grade || '',
        aiResult.cornerNotes || '',
        aiResult.edgeNotes || '',
        aiResult.surfaceNotes || '',
        aiResult.centeringNotes || '',
        aiResult.damageNotes || '',
        reviewStatus,
        Number(aiResult.overallConfidence ?? 0),
        JSON.stringify(aiResult.fieldConfidence || {}),
        JSON.stringify(aiResult.uncertainFields || []),
        aiResult.evidenceNotes || '',
        storageSuggestion.storage_box_id,
        storageSuggestion.storage_row,
        storageSuggestion.storage_slot,
        now,
        now
      );
      logAudit(cardId, 'ai_identified', null, { player: aiResult.player, sport: aiResult.sport, confidence: aiResult.overallConfidence });
    }

    // Link scan images permanently to the card record
    db.prepare(`UPDATE scan_images SET card_id = ? WHERE scan_id = ?`).run(cardId, scanId);
    db.prepare(`
      UPDATE scans
      SET scan_status = 'needs_review', card_id = ?, ai_raw_json = ?, error_message = '', processed_at = ?
      WHERE id = ?
    `).run(cardId, JSON.stringify(aiResult), now, scanId);

    const cardRow = db.prepare(`SELECT * FROM cards WHERE id = ?`).get(cardId) as Record<string, unknown>;
    const hydrated = hydrateCard(cardRow);
    recordValueSnapshot();

    io.emit('scan:updated', {
      id: scanId,
      scanStatus: 'needs_review',
      cardId,
      cardPlayer: aiResult.player,
      cardConfidence: aiResult.overallConfidence,
      processedAt: now,
    });
    io.emit('card:created', hydrated);
    io.emit('stats:updated', getDashboardSummary().totals);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'AI identification failed.';
    db.prepare(`UPDATE scans SET scan_status = 'failed', error_message = ? WHERE id = ?`).run(
      message,
      scanId
    );
    io.emit('scan:updated', { id: scanId, scanStatus: 'failed', errorMessage: message });
    io.emit('stats:updated', getDashboardSummary().totals);
  }
}

// ---------- API ROUTES ----------

// 1. Safe Image Serving
app.get('/api/images/:filename', (req: Request, res: Response) => {
  const filename = Array.isArray(req.params.filename) ? req.params.filename[0] : req.params.filename;
  const resolved = resolveSafeImagePath(filename);
  if (!resolved) {
    res.status(404).json({ error: 'Image not found' });
    return;
  }
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.sendFile(resolved);
});

// 2. Dashboard summary
app.get('/api/dashboard', (_req: Request, res: Response) => {
  res.json(getDashboardSummary());
});

// 3. Network info & QR pairing
app.get('/api/network/info', (_req: Request, res: Response) => {
  const addresses = getLanAddresses();
  const primaryIp = addresses[0]?.address || '127.0.0.1';
  const protocol = useHttps ? 'https' : 'http';
  const localUrl = `${protocol}://${primaryIp}:${PORT}`;
  const publicBase = process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
    ? process.env.APP_URL.replace(/\/$/, '')
    : localUrl;

  const devices = db
    .prepare(`SELECT id, device_name, user_agent, authorized, is_online, last_connected, created_at FROM devices ORDER BY last_connected DESC`)
    .all();

  const certReady = fs.existsSync(keyPath) && fs.existsSync(certPath);

  res.json({
    protocol,
    port: PORT,
    httpsEnabled: useHttps,
    certificatesPresent: certReady,
    addresses,
    primaryIp,
    localUrl,
    publicUrl: publicBase,
    scannerUrl: `${publicBase}/?mode=scanner`,
    devices,
  });
});

app.post('/api/network/pairing-code', pairLimiter, async (req: Request, res: Response) => {
  try {
    const code = generatePairingCode();
    const id = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();

    db.prepare(`
      INSERT INTO pairing_codes (id, code_hash, expires_at, used, created_at)
      VALUES (?, ?, ?, 0, ?)
    `).run(id, hashToken(code), expiresAt, now.toISOString());

    const addresses = getLanAddresses();
    const primaryIp = addresses[0]?.address || '127.0.0.1';
    const protocol = useHttps ? 'https' : 'http';
    const hostHeader = req.get('host');
    const forwardedProto = req.get('x-forwarded-proto');
    const detectedBase =
      process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
        ? process.env.APP_URL.replace(/\/$/, '')
        : hostHeader
          ? `${forwardedProto || protocol}://${hostHeader}`
          : `${protocol}://${primaryIp}:${PORT}`;

    const qrUrl = `${detectedBase}/?mode=scanner&pair=${encodeURIComponent(code)}`;
    const qrDataUrl = await QRCode.toDataURL(qrUrl, {
      margin: 2,
      width: 280,
      color: { dark: '#0D1117', light: '#FFFFFF' },
    });

    res.json({ code, expiresAt, qrUrl, qrDataUrl });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate pairing code.' });
  }
});

const PairSchema = z.object({
  code: z.string().min(4).max(16),
  deviceName: z.string().min(1).max(80).default('Paired Smartphone'),
});

app.post('/api/devices/pair', pairLimiter, (req: Request, res: Response) => {
  const parsed = PairSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid pairing request.' });
    return;
  }
  const codeNorm = parsed.data.code.trim().toUpperCase();
  const codeHash = hashToken(codeNorm);
  const record = db
    .prepare(`SELECT * FROM pairing_codes WHERE code_hash = ? AND used = 0`)
    .get(codeHash) as { id: string; expires_at: string } | undefined;

  if (!record || new Date(record.expires_at).getTime() < Date.now()) {
    res.status(401).json({ error: 'Pairing code is invalid or expired. Generate a fresh code on the desktop.' });
    return;
  }

  db.prepare(`UPDATE pairing_codes SET used = 1 WHERE id = ?`).run(record.id);

  const deviceId = crypto.randomUUID();
  const token = generateDeviceToken();
  const now = new Date().toISOString();
  const ua = String(req.headers['user-agent'] || '').slice(0, 200);

  db.prepare(`
    INSERT INTO devices (id, device_name, device_token_hash, user_agent, authorized, is_online, last_connected, created_at)
    VALUES (?, ?, ?, ?, 1, 1, ?, ?)
  `).run(deviceId, parsed.data.deviceName.trim(), hashToken(token), ua, now, now);

  const device = {
    id: deviceId,
    deviceName: parsed.data.deviceName.trim(),
    authorized: true,
    isOnline: true,
    lastConnected: now,
  };
  io.emit('device:updated', device);
  res.json({ deviceId, deviceToken: token, device });
});

app.delete('/api/devices/:id', (req: Request, res: Response) => {
  const id = String(req.params.id);
  db.prepare(`UPDATE devices SET authorized = 0, is_online = 0 WHERE id = ?`).run(id);
  for (const [sockId, devId] of socketDeviceMap.entries()) {
    if (devId === id) {
      const sock = io.sockets.sockets.get(sockId);
      if (sock) {
        sock.emit('device:revoked');
        sock.disconnect(true);
      }
      socketDeviceMap.delete(sockId);
    }
  }
  io.emit('device:updated', { id, authorized: false, isOnline: false });
  res.json({ ok: true });
});

// 4. Scans & Continuous Camera Upload
app.get('/api/scans', (_req: Request, res: Response) => {
  const scans = db
    .prepare(`
      SELECT s.*, c.player as cardPlayer, c.year as cardYear, c.set_name as cardSetName,
        c.card_number as cardNumber, c.overall_confidence as cardConfidence,
        c.identification_status as cardStatus,
        d.device_name as deviceName
      FROM scans s
      LEFT JOIN cards c ON c.id = s.card_id
      LEFT JOIN devices d ON d.id = s.device_id
      ORDER BY s.created_at DESC
      LIMIT 250
    `)
    .all();
  res.json(scans);
});

const UploadScanSchema = z.object({
  frontImage: z.string().min(50),
  backImage: z.string().optional().nullable(),
  captureMode: z.enum(['auto', 'manual', 'front_back', 'batch']).default('manual'),
  imageFingerprint: z.string().max(64).optional().default(''),
  imageFingerprint180: z.string().max(64).optional().default(''),
  clientCaptureId: z.string().max(80).optional(),
  skipDuplicateCheck: z.boolean().optional().default(false),
  autoProcess: z.boolean().optional(),
});

app.post('/api/scans/upload', uploadLimiter, (req: Request, res: Response) => {
  const auth = resolveRequestDevice(req);
  if (auth.rejected) {
    res.status(401).json({ error: 'Device authorization revoked or invalid. Re-pair your smartphone.' });
    return;
  }

  const parsed = UploadScanSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid scan payload. Provide a valid front image data URL.' });
    return;
  }

  try {
    const {
      frontImage,
      backImage,
      captureMode,
      imageFingerprint,
      imageFingerprint180,
      clientCaptureId,
      skipDuplicateCheck,
      autoProcess,
    } = parsed.data;

    // Idempotent upload guard: if phone retries after Wi-Fi drop, return existing scan
    if (clientCaptureId && idempotentUploadMap.has(clientCaptureId)) {
      const existingScanId = idempotentUploadMap.get(clientCaptureId)!;
      const existing = db.prepare(`SELECT * FROM scans WHERE id = ?`).get(existingScanId);
      if (existing) {
        res.status(200).json(existing);
        return;
      }
    }

    // Duplicate frame guard against recent scans (checks upright and 180-deg rotated hashes)
    if (!skipDuplicateCheck && imageFingerprint && imageFingerprint.length >= 16) {
      const threshold = Number(getSetting('duplicateHammingThreshold', '6'));
      const recent = db
        .prepare(`SELECT id, image_fingerprint FROM scans WHERE created_at >= datetime('now', '-2 minutes') AND image_fingerprint != ''`)
        .all() as Array<{ id: string; image_fingerprint: string }>;
      for (const r of recent) {
        const d0 = hammingDistanceHex(imageFingerprint, r.image_fingerprint);
        const d180 = imageFingerprint180
          ? hammingDistanceHex(imageFingerprint180, r.image_fingerprint)
          : 64;
        const dist = Math.min(d0, d180);
        if (dist <= threshold && captureMode === 'auto') {
          res.status(409).json({
            error: 'Duplicate stationary card detected.',
            duplicateScanId: r.id,
            hammingDistance: dist,
          });
          return;
        }
      }
    }

    const frontParsed = parseDataUrlImage(frontImage);
    const frontSaved = saveImageBuffer(frontParsed.buffer, frontParsed.mimeType);

    let backSaved: ReturnType<typeof saveImageBuffer> | null = null;
    let backMime = 'image/jpeg';
    if (backImage && backImage.length > 50) {
      const backParsed = parseDataUrlImage(backImage);
      backMime = backParsed.mimeType;
      backSaved = saveImageBuffer(backParsed.buffer, backParsed.mimeType);
    }

    const scanId = `SCN-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO scans (
        id, device_id, scan_status, capture_mode, front_image_path, back_image_path,
        image_fingerprint, attempts, created_at
      ) VALUES (?, ?, 'queued', ?, ?, ?, ?, 0, ?)
    `).run(
      scanId,
      auth.deviceId,
      captureMode,
      frontSaved.publicUrl,
      backSaved ? backSaved.publicUrl : '',
      imageFingerprint || '',
      now
    );

    db.prepare(`
      INSERT INTO scan_images (id, scan_id, image_type, original_path, processed_path, image_fingerprint, mime_type, file_size, created_at)
      VALUES (?, ?, 'front', ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      scanId,
      frontSaved.publicUrl,
      frontSaved.publicUrl,
      imageFingerprint || '',
      frontParsed.mimeType,
      frontSaved.size,
      now
    );

    if (backSaved) {
      db.prepare(`
        INSERT INTO scan_images (id, scan_id, image_type, original_path, processed_path, image_fingerprint, mime_type, file_size, created_at)
        VALUES (?, ?, 'back', ?, ?, '', ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        scanId,
        backSaved.publicUrl,
        backSaved.publicUrl,
        backMime,
        backSaved.size,
        now
      );
    }

    if (clientCaptureId) {
      idempotentUploadMap.set(clientCaptureId, scanId);
      if (idempotentUploadMap.size > 500) {
        const firstKey = idempotentUploadMap.keys().next().value;
        if (firstKey) idempotentUploadMap.delete(firstKey);
      }
    }

    const createdScan = db.prepare(`SELECT * FROM scans WHERE id = ?`).get(scanId);
    io.emit('scan:created', createdScan);
    io.emit('stats:updated', getDashboardSummary().totals);
    broadcastQueueStatus();

    const shouldProcess =
      autoProcess !== undefined
        ? autoProcess
        : getSetting('autoProcessAi', 'true') === 'true';

    if (shouldProcess) {
      enqueueScanForAi(scanId);
    }

    res.status(201).json(createdScan);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to store scan.' });
  }
});

app.put('/api/scans/:id/attach-back', uploadLimiter, (req: Request, res: Response) => {
  const scanId = String(req.params.id);
  const scan = db.prepare(`SELECT * FROM scans WHERE id = ?`).get(scanId) as
    | Record<string, unknown>
    | undefined;
  if (!scan) {
    res.status(404).json({ error: 'Scan not found.' });
    return;
  }
  const backImage = typeof req.body?.backImage === 'string' ? req.body.backImage : '';
  if (!backImage) {
    res.status(400).json({ error: 'Back image data URL is required.' });
    return;
  }
  try {
    const parsed = parseDataUrlImage(backImage);
    const saved = saveImageBuffer(parsed.buffer, parsed.mimeType);
    const now = new Date().toISOString();

    db.prepare(`UPDATE scans SET back_image_path = ? WHERE id = ?`).run(saved.publicUrl, scanId);
    db.prepare(`
      INSERT INTO scan_images (id, scan_id, card_id, image_type, original_path, processed_path, mime_type, file_size, created_at)
      VALUES (?, ?, ?, 'back', ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      scanId,
      scan.card_id ? String(scan.card_id) : null,
      saved.publicUrl,
      saved.publicUrl,
      parsed.mimeType,
      saved.size,
      now
    );

    if (req.body?.reprocess !== false) {
      enqueueScanForAi(scanId);
    }
    const updated = db.prepare(`SELECT * FROM scans WHERE id = ?`).get(scanId);
    io.emit('scan:updated', updated);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to attach back image.' });
  }
});

app.post('/api/scans/:id/process', (req: Request, res: Response) => {
  const scanId = String(req.params.id);
  const scan = db.prepare(`SELECT * FROM scans WHERE id = ?`).get(scanId);
  if (!scan) {
    res.status(404).json({ error: 'Scan not found.' });
    return;
  }
  enqueueScanForAi(scanId);
  res.status(202).json({ ok: true, id: scanId, status: 'queued' });
});

app.get('/api/queue/status', (_req: Request, res: Response) => {
  res.json(getQueueStatus());
});

app.post('/api/queue/pause', (_req: Request, res: Response) => {
  queuePaused = true;
  broadcastQueueStatus();
  res.json(getQueueStatus());
});

app.post('/api/queue/resume', (_req: Request, res: Response) => {
  queuePaused = false;
  const queuedRows = db
    .prepare(`SELECT id FROM scans WHERE scan_status = 'queued' ORDER BY created_at ASC`)
    .all() as Array<{ id: string }>;
  for (const row of queuedRows) {
    if (!processingQueue.includes(row.id)) {
      processingQueue.push(row.id);
    }
  }
  broadcastQueueStatus();
  void drainQueue();
  res.json(getQueueStatus());
});

app.post('/api/queue/retry-failed', (_req: Request, res: Response) => {
  const failedRows = db
    .prepare(`SELECT id FROM scans WHERE scan_status = 'failed' ORDER BY created_at ASC`)
    .all() as Array<{ id: string }>;
  for (const row of failedRows) {
    db.prepare(`UPDATE scans SET scan_status = 'queued', error_message = '' WHERE id = ?`).run(row.id);
    if (!processingQueue.includes(row.id)) {
      processingQueue.push(row.id);
    }
  }
  broadcastQueueStatus();
  if (!queuePaused) {
    void drainQueue();
  }
  res.json({ ok: true, retried: failedRows.length, status: getQueueStatus() });
});

app.delete('/api/scans/:id', (req: Request, res: Response) => {
  const scanId = String(req.params.id);
  // Preserve card images permanently even if queue entry is removed
  db.prepare(`DELETE FROM scans WHERE id = ?`).run(scanId);
  io.emit('scan:deleted', { id: scanId });
  io.emit('stats:updated', getDashboardSummary().totals);
  broadcastQueueStatus();
  res.json({ ok: true });
});

// 5. Cards CRUD & Review Center
app.get('/api/cards', (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const sport = typeof req.query.sport === 'string' ? req.query.sport.trim() : '';
  const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
  const cardType = typeof req.query.cardType === 'string' ? req.query.cardType.trim() : '';
  const boxId = typeof req.query.boxId === 'string' ? req.query.boxId.trim() : '';
  const graded = typeof req.query.graded === 'string' ? req.query.graded.trim() : '';
  const sortBy = typeof req.query.sort === 'string' ? req.query.sort : 'created_desc';

  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (q) {
    clauses.push(`(
      c.player LIKE ? OR c.team LIKE ? OR c.set_name LIKE ? OR
      c.manufacturer LIKE ? OR c.card_number LIKE ? OR c.parallel LIKE ? OR c.id LIKE ?
    )`);
    const like = `%${q}%`;
    params.push(like, like, like, like, like, like, like);
  }
  if (sport && sport !== 'All') {
    clauses.push(`c.sport = ?`);
    params.push(sport);
  }
  if (status && status !== 'all') {
    if (status === 'review_queue') {
      clauses.push(`c.identification_status IN ('pending_review', 'needs_attention')`);
    } else {
      clauses.push(`c.identification_status = ?`);
      params.push(status);
    }
  } else {
    clauses.push(`c.identification_status != 'rejected'`);
  }
  if (cardType && cardType !== 'All') {
    clauses.push(`c.card_type = ?`);
    params.push(cardType);
  }
  if (boxId && boxId !== 'All') {
    if (boxId === 'unassigned') {
      clauses.push(`c.storage_box_id IS NULL`);
    } else {
      clauses.push(`c.storage_box_id = ?`);
      params.push(boxId);
    }
  }
  if (graded === 'graded') {
    clauses.push(`c.condition = 'Graded'`);
  } else if (graded === 'raw') {
    clauses.push(`c.condition != 'Graded'`);
  }

  let orderSql = 'c.created_at DESC';
  switch (sortBy) {
    case 'value_desc':
      orderSql = 'COALESCE(c.estimated_value, -1) DESC, c.player ASC';
      break;
    case 'value_asc':
      orderSql = 'COALESCE(c.estimated_value, 9999999) ASC, c.player ASC';
      break;
    case 'year_desc':
      orderSql = 'COALESCE(c.year, 0) DESC, c.player ASC';
      break;
    case 'year_asc':
      orderSql = 'COALESCE(c.year, 9999) ASC, c.player ASC';
      break;
    case 'player_asc':
      orderSql = 'c.player ASC';
      break;
    case 'confidence_asc':
      orderSql = 'c.overall_confidence ASC';
      break;
    default:
      orderSql = 'c.created_at DESC';
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT c.* FROM cards c ${whereSql} ORDER BY ${orderSql} LIMIT 1000`)
    .all(...params) as Array<Record<string, unknown>>;

  res.json(rows.map((r) => hydrateCard(r)));
});

app.get('/api/cards/:id', (req: Request, res: Response) => {
  const row = db.prepare(`SELECT * FROM cards WHERE id = ?`).get(String(req.params.id)) as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Card not found.' });
    return;
  }
  const hydrated = hydrateCard(row);
  const duplicates = findDuplicateCandidates({
    id: String(row.id),
    player: String(row.player),
    year: row.year == null ? null : Number(row.year),
    set_name: String(row.set_name),
    card_number: String(row.card_number),
    parallel: String(row.parallel),
    serial_number: String(row.serial_number),
    image_fingerprint: hydrated?.images[0]?.image_fingerprint
      ? String(hydrated.images[0].image_fingerprint)
      : '',
  });
  const auditLogs = db
    .prepare(`SELECT * FROM audit_logs WHERE card_id = ? ORDER BY created_at DESC LIMIT 30`)
    .all(String(row.id));

  res.json({ ...hydrated, duplicateCandidates: duplicates, auditLogs });
});

const CreateCardSchema = z.object({
  player: z.string().min(1).max(160),
  team: z.string().max(120).optional().default(''),
  sport: z.enum(['Basketball', 'Baseball', 'Football', 'Hockey', 'Soccer', 'Other']).default('Basketball'),
  league: z.string().max(60).optional().default(''),
  year: z.number().int().min(1860).max(2100).nullable().optional(),
  manufacturer: z.string().max(100).optional().default(''),
  setName: z.string().max(140).optional().default(''),
  cardNumber: z.string().max(40).optional().default(''),
  parallel: z.string().max(100).optional().default(''),
  rookie: z.boolean().optional().default(false),
  insertCard: z.boolean().optional().default(false),
  refractor: z.boolean().optional().default(false),
  autograph: z.boolean().optional().default(false),
  patch: z.boolean().optional().default(false),
  memorabilia: z.boolean().optional().default(false),
  serialNumber: z.string().max(40).optional().default(''),
  condition: z.enum(['Raw', 'Graded']).default('Raw'),
  gradingCompany: z.string().max(40).optional().default('Raw'),
  grade: z.string().max(20).optional().default(''),
  quantity: z.number().int().min(1).max(9999).default(1),
  purchaseCost: z.number().min(0).max(10000000).default(0),
  estimatedValue: z.number().min(0).max(10000000).nullable().optional(),
  storageBoxId: z.string().nullable().optional(),
  storageRow: z.string().max(20).optional().default(''),
  storageSlot: z.string().max(20).optional().default(''),
  notes: z.string().max(2000).optional().default(''),
  frontImage: z.string().optional().nullable(),
  backImage: z.string().optional().nullable(),
});

app.post('/api/cards', (req: Request, res: Response) => {
  const parsed = CreateCardSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid card details.', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const id = generatePermanentCardId();
  const now = new Date().toISOString();
  const cardType = computeCardType({
    rookie: d.rookie,
    insert_card: d.insertCard,
    parallel: d.parallel,
    refractor: d.refractor,
    autograph: d.autograph,
    patch: d.patch,
    memorabilia: d.memorabilia,
    serial_number: d.serialNumber,
  });

  const storage = d.storageBoxId
    ? { storage_box_id: d.storageBoxId, storage_row: d.storageRow || 'ROW-A', storage_slot: d.storageSlot || 'SLOT-001' }
    : suggestStorageAssignment({
        sport: d.sport,
        card_type: cardType,
        rookie: d.rookie,
        autograph: d.autograph,
        patch: d.patch,
        serial_number: d.serialNumber,
      });

  db.prepare(`
    INSERT INTO cards (
      id, player, team, sport, league, year, manufacturer, set_name, card_number,
      parallel, rookie, insert_card, refractor, autograph, patch, memorabilia,
      serial_number, card_type, condition, grading_company, grade,
      quantity, purchase_cost, estimated_value, value_confidence,
      identification_status, overall_confidence, storage_box_id, storage_row, storage_slot,
      notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'verified', 1.0, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    d.player.trim(),
    d.team.trim(),
    d.sport,
    d.league.trim(),
    d.year ?? null,
    d.manufacturer.trim(),
    d.setName.trim(),
    d.cardNumber.trim(),
    d.parallel.trim(),
    d.rookie ? 1 : 0,
    d.insertCard ? 1 : 0,
    d.refractor ? 1 : 0,
    d.autograph ? 1 : 0,
    d.patch ? 1 : 0,
    d.memorabilia ? 1 : 0,
    d.serialNumber.trim(),
    cardType,
    d.condition,
    d.gradingCompany.trim() || 'Raw',
    d.grade.trim(),
    d.quantity,
    d.purchaseCost,
    d.estimatedValue ?? null,
    d.estimatedValue != null ? 'manual' : 'unavailable',
    storage.storage_box_id,
    storage.storage_row,
    storage.storage_slot,
    d.notes,
    now,
    now
  );

  // Optional attached front/back images
  try {
    if (d.frontImage && d.frontImage.length > 50) {
      const f = parseDataUrlImage(d.frontImage);
      const saved = saveImageBuffer(f.buffer, f.mimeType);
      db.prepare(`
        INSERT INTO scan_images (id, card_id, image_type, original_path, processed_path, mime_type, file_size, created_at)
        VALUES (?, ?, 'front', ?, ?, ?, ?, ?)
      `).run(crypto.randomUUID(), id, saved.publicUrl, saved.publicUrl, f.mimeType, saved.size, now);
    }
    if (d.backImage && d.backImage.length > 50) {
      const b = parseDataUrlImage(d.backImage);
      const saved = saveImageBuffer(b.buffer, b.mimeType);
      db.prepare(`
        INSERT INTO scan_images (id, card_id, image_type, original_path, processed_path, mime_type, file_size, created_at)
        VALUES (?, ?, 'back', ?, ?, ?, ?, ?)
      `).run(crypto.randomUUID(), id, saved.publicUrl, saved.publicUrl, b.mimeType, saved.size, now);
    }
  } catch {
    // Keep card record created even if optional image failed validation
  }

  logAudit(id, 'manual_created', null, { player: d.player, sport: d.sport });
  recordValueSnapshot();
  const created = hydrateCard(db.prepare(`SELECT * FROM cards WHERE id = ?`).get(id) as Record<string, unknown>);
  io.emit('card:created', created);
  io.emit('stats:updated', getDashboardSummary().totals);
  res.status(201).json(created);
});

app.put('/api/cards/:id', (req: Request, res: Response) => {
  const id = String(req.params.id);
  const existing = db.prepare(`SELECT * FROM cards WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Card not found.' });
    return;
  }

  const b = req.body as Record<string, unknown>;
  const rookie = b.rookie !== undefined ? Boolean(b.rookie) : Boolean(existing.rookie);
  const insertCard = b.insertCard !== undefined ? Boolean(b.insertCard) : Boolean(existing.insert_card);
  const refractor = b.refractor !== undefined ? Boolean(b.refractor) : Boolean(existing.refractor);
  const autograph = b.autograph !== undefined ? Boolean(b.autograph) : Boolean(existing.autograph);
  const patch = b.patch !== undefined ? Boolean(b.patch) : Boolean(existing.patch);
  const memorabilia = b.memorabilia !== undefined ? Boolean(b.memorabilia) : Boolean(existing.memorabilia);
  const parallel = b.parallel !== undefined ? String(b.parallel).trim() : String(existing.parallel ?? '');
  const serialNumber = b.serialNumber !== undefined ? String(b.serialNumber).trim() : String(existing.serial_number ?? '');

  const cardType = computeCardType({
    rookie,
    insert_card: insertCard,
    parallel,
    refractor,
    autograph,
    patch,
    memorabilia,
    serial_number: serialNumber,
  });

  const now = new Date().toISOString();
  const nextStatus =
    typeof b.identificationStatus === 'string' &&
    ['pending_review', 'verified', 'needs_attention', 'rejected'].includes(b.identificationStatus)
      ? b.identificationStatus
      : String(existing.identification_status);

  const estVal =
    b.estimatedValue === null
      ? null
      : b.estimatedValue !== undefined && b.estimatedValue !== ''
        ? Number(b.estimatedValue)
        : existing.estimated_value == null
          ? null
          : Number(existing.estimated_value);

  const consVal =
    b.conservativeValue === null
      ? null
      : b.conservativeValue !== undefined && b.conservativeValue !== ''
        ? Number(b.conservativeValue)
        : existing.conservative_value == null
          ? null
          : Number(existing.conservative_value);

  db.prepare(`
    UPDATE cards SET
      player = ?, team = ?, sport = ?, league = ?, year = ?,
      manufacturer = ?, set_name = ?, card_number = ?, parallel = ?,
      rookie = ?, insert_card = ?, refractor = ?, autograph = ?,
      patch = ?, memorabilia = ?, serial_number = ?, card_type = ?,
      condition = ?, grading_company = ?, grade = ?,
      corner_notes = ?, edge_notes = ?, surface_notes = ?,
      centering_notes = ?, damage_notes = ?,
      quantity = ?, purchase_cost = ?, estimated_value = ?, conservative_value = ?,
      value_confidence = ?, identification_status = ?,
      storage_box_id = ?, storage_row = ?, storage_slot = ?,
      notes = ?, updated_at = ?
    WHERE id = ?
  `).run(
    b.player !== undefined ? String(b.player).trim() : String(existing.player),
    b.team !== undefined ? String(b.team).trim() : String(existing.team),
    b.sport !== undefined ? String(b.sport) : String(existing.sport),
    b.league !== undefined ? String(b.league).trim() : String(existing.league),
    b.year !== undefined ? (b.year === null || b.year === '' ? null : Number(b.year)) : (existing.year == null ? null : Number(existing.year)),
    b.manufacturer !== undefined ? String(b.manufacturer).trim() : String(existing.manufacturer),
    b.setName !== undefined ? String(b.setName).trim() : String(existing.set_name),
    b.cardNumber !== undefined ? String(b.cardNumber).trim() : String(existing.card_number),
    parallel,
    rookie ? 1 : 0,
    insertCard ? 1 : 0,
    refractor ? 1 : 0,
    autograph ? 1 : 0,
    patch ? 1 : 0,
    memorabilia ? 1 : 0,
    serialNumber,
    cardType,
    b.condition !== undefined ? String(b.condition) : String(existing.condition),
    b.gradingCompany !== undefined ? String(b.gradingCompany) : String(existing.grading_company),
    b.grade !== undefined ? String(b.grade).trim() : String(existing.grade),
    b.cornerNotes !== undefined ? String(b.cornerNotes) : String(existing.corner_notes),
    b.edgeNotes !== undefined ? String(b.edgeNotes) : String(existing.edge_notes),
    b.surfaceNotes !== undefined ? String(b.surfaceNotes) : String(existing.surface_notes),
    b.centeringNotes !== undefined ? String(b.centeringNotes) : String(existing.centering_notes),
    b.damageNotes !== undefined ? String(b.damageNotes) : String(existing.damage_notes),
    Math.max(1, Math.floor(Number(b.quantity ?? existing.quantity ?? 1))),
    Math.max(0, Number(b.purchaseCost ?? existing.purchase_cost ?? 0)),
    estVal,
    consVal,
    estVal !== null && existing.value_confidence === 'unavailable' ? 'manual' : String(existing.value_confidence),
    nextStatus,
    b.storageBoxId !== undefined ? (b.storageBoxId ? String(b.storageBoxId) : null) : (existing.storage_box_id ? String(existing.storage_box_id) : null),
    b.storageRow !== undefined ? String(b.storageRow) : String(existing.storage_row),
    b.storageSlot !== undefined ? String(b.storageSlot) : String(existing.storage_slot),
    b.notes !== undefined ? String(b.notes) : String(existing.notes),
    now,
    id
  );

  // Sync scan status if reviewed
  if (nextStatus === 'verified') {
    db.prepare(`UPDATE scans SET scan_status = 'completed' WHERE card_id = ?`).run(id);
  }

  logAudit(id, 'updated', { status: existing.identification_status, player: existing.player }, { status: nextStatus, player: b.player ?? existing.player });
  recordValueSnapshot();

  const updated = hydrateCard(db.prepare(`SELECT * FROM cards WHERE id = ?`).get(id) as Record<string, unknown>);
  io.emit('card:updated', updated);
  io.emit('stats:updated', getDashboardSummary().totals);
  res.json(updated);
});

app.post('/api/cards/bulk', (req: Request, res: Response) => {
  const { cardIds, action, payload } = req.body as {
    cardIds?: string[];
    action?: string;
    payload?: Record<string, unknown>;
  };
  if (!Array.isArray(cardIds) || cardIds.length === 0 || !action) {
    res.status(400).json({ error: 'Select at least one card and a valid bulk action.' });
    return;
  }

  const now = new Date().toISOString();
  const safeIds = cardIds.map((x) => String(x)).slice(0, 500);

  if (action === 'assign_box') {
    const stmt = db.prepare(`UPDATE cards SET storage_box_id = ?, storage_row = ?, updated_at = ? WHERE id = ?`);
    const boxId = payload?.storageBoxId ? String(payload.storageBoxId) : null;
    const row = payload?.storageRow ? String(payload.storageRow) : 'ROW-A';
    for (const id of safeIds) {
      stmt.run(boxId, row, now, id);
    }
  } else if (action === 'auto_sort') {
    for (const id of safeIds) {
      const card = db.prepare(`SELECT sport, card_type, rookie, autograph, patch, serial_number FROM cards WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
      if (!card) continue;
      const suggestion = suggestStorageAssignment({
        sport: String(card.sport),
        card_type: String(card.card_type),
        rookie: Number(card.rookie),
        autograph: Number(card.autograph),
        patch: Number(card.patch),
        serial_number: String(card.serial_number),
      });
      db.prepare(`UPDATE cards SET storage_box_id = ?, storage_row = ?, storage_slot = ?, updated_at = ? WHERE id = ?`).run(
        suggestion.storage_box_id,
        suggestion.storage_row,
        suggestion.storage_slot,
        now,
        id
      );
    }
  } else if (action === 'verify') {
    const stmt = db.prepare(`UPDATE cards SET identification_status = 'verified', updated_at = ? WHERE id = ?`);
    for (const id of safeIds) stmt.run(now, id);
  } else if (action === 'delete') {
    const stmt = db.prepare(`DELETE FROM cards WHERE id = ?`);
    for (const id of safeIds) stmt.run(id);
  } else {
    res.status(400).json({ error: 'Unknown bulk action.' });
    return;
  }

  recordValueSnapshot();
  io.emit('stats:updated', getDashboardSummary().totals);
  res.json({ ok: true, count: safeIds.length });
});

app.delete('/api/cards/:id', (req: Request, res: Response) => {
  const id = String(req.params.id);
  // Images in scan_images stay intact (card_id becomes NULL via ON DELETE SET NULL)
  db.prepare(`DELETE FROM cards WHERE id = ?`).run(id);
  recordValueSnapshot();
  io.emit('card:deleted', { id });
  io.emit('stats:updated', getDashboardSummary().totals);
  res.json({ ok: true });
});

// 6. Duplicates Manager
app.get('/api/duplicates', (_req: Request, res: Response) => {
  const cards = db
    .prepare(`
      SELECT c.*,
        (SELECT original_path FROM scan_images si WHERE si.card_id = c.id AND si.image_type = 'front' ORDER BY si.created_at DESC LIMIT 1) as frontImageUrl,
        (SELECT image_fingerprint FROM scan_images si WHERE si.card_id = c.id AND si.image_type = 'front' ORDER BY si.created_at DESC LIMIT 1) as frontFp
      FROM cards c
      WHERE c.identification_status != 'rejected'
      ORDER BY c.player ASC, c.year DESC
    `)
    .all() as Array<Record<string, unknown>>;

  const seenPairs = new Set<string>();
  const groups: Array<{
    pairKey: string;
    matchType: 'exact_duplicate' | 'similar_variant';
    reason: string;
    primary: Record<string, unknown>;
    candidate: Record<string, unknown>;
  }> = [];

  for (let i = 0; i < cards.length; i++) {
    for (let j = i + 1; j < cards.length; j++) {
      const a = cards[i];
      const b = cards[j];
      const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();

      const samePlayer = norm(a.player) !== '' && norm(a.player) !== 'unknown player' && norm(a.player) === norm(b.player);
      const sameYear = a.year != null && b.year != null && Number(a.year) === Number(b.year);
      const sameSet = norm(a.set_name) !== '' && norm(a.set_name) === norm(b.set_name);
      const sameNum = norm(a.card_number) !== '' && norm(a.card_number) === norm(b.card_number);
      const sameParallel = norm(a.parallel) === norm(b.parallel);
      const sameSerial = norm(a.serial_number) === norm(b.serial_number);

      let fpDist: number | null = null;
      if (a.frontFp && b.frontFp) {
        fpDist = hammingDistanceHex(String(a.frontFp), String(b.frontFp));
      }

      const exactMatch = samePlayer && sameYear && sameSet && sameNum && sameParallel && sameSerial;
      const variantMatch = samePlayer && sameYear && sameSet && sameNum && (!sameParallel || !sameSerial);
      const visualMatch = fpDist !== null && fpDist <= 7;

      if (exactMatch || variantMatch || visualMatch) {
        const key = `${a.id}:${b.id}`;
        if (!seenPairs.has(key)) {
          seenPairs.add(key);
          groups.push({
            pairKey: key,
            matchType: exactMatch ? 'exact_duplicate' : 'similar_variant',
            reason: exactMatch
              ? 'Exact match on player, year, set, card number, parallel, and serial.'
              : variantMatch
                ? 'Same card base, but parallel or serial number differs. Never auto-merged.'
                : `Visually similar front photograph (Hamming distance ${fpDist}).`,
            primary: hydrateCard(a)!,
            candidate: hydrateCard(b)!,
          });
        }
      }
    }
  }

  res.json(groups);
});

app.post('/api/duplicates/merge', (req: Request, res: Response) => {
  const { keepCardId, mergeCardId, confirmDifferentVariant } = req.body as {
    keepCardId?: string;
    mergeCardId?: string;
    confirmDifferentVariant?: boolean;
  };
  if (!keepCardId || !mergeCardId || keepCardId === mergeCardId) {
    res.status(400).json({ error: 'Provide two distinct card IDs to merge.' });
    return;
  }
  const keep = db.prepare(`SELECT * FROM cards WHERE id = ?`).get(keepCardId) as Record<string, unknown> | undefined;
  const drop = db.prepare(`SELECT * FROM cards WHERE id = ?`).get(mergeCardId) as Record<string, unknown> | undefined;
  if (!keep || !drop) {
    res.status(404).json({ error: 'One or both cards were not found.' });
    return;
  }

  const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();
  const variantDiffers =
    norm(keep.parallel) !== norm(drop.parallel) || norm(keep.serial_number) !== norm(drop.serial_number);
  if (variantDiffers && !confirmDifferentVariant) {
    res.status(409).json({
      error: 'Cannot automatically merge cards with different parallels or serial numbers.',
      requiresConfirmation: true,
    });
    return;
  }

  const newQty = Number(keep.quantity ?? 1) + Number(drop.quantity ?? 1);
  const newCost = Number(keep.purchase_cost ?? 0) || Number(drop.purchase_cost ?? 0);
  const now = new Date().toISOString();

  // Preserve ALL images and price records from the merged card on the kept card
  db.prepare(`UPDATE scan_images SET card_id = ? WHERE card_id = ?`).run(keepCardId, mergeCardId);
  db.prepare(`UPDATE price_records SET card_id = ? WHERE card_id = ?`).run(keepCardId, mergeCardId);
  db.prepare(`UPDATE scans SET card_id = ? WHERE card_id = ?`).run(keepCardId, mergeCardId);
  db.prepare(`UPDATE cards SET quantity = ?, purchase_cost = ?, updated_at = ? WHERE id = ?`).run(
    newQty,
    newCost,
    now,
    keepCardId
  );
  db.prepare(`DELETE FROM cards WHERE id = ?`).run(mergeCardId);

  logAudit(keepCardId, 'duplicate_merged', { mergedCardId: mergeCardId }, { newQuantity: newQty });
  recordValueSnapshot();
  io.emit('card:deleted', { id: mergeCardId });
  io.emit('card:updated', hydrateCard(db.prepare(`SELECT * FROM cards WHERE id = ?`).get(keepCardId) as Record<string, unknown>));
  io.emit('stats:updated', getDashboardSummary().totals);
  res.json({ ok: true, keepCardId, newQuantity: newQty });
});

// 7. Storage Boxes & Sorting Center
app.get('/api/boxes', (_req: Request, res: Response) => {
  const boxes = db
    .prepare(`
      SELECT b.*,
        COUNT(c.id) as cardCount,
        COALESCE(SUM(c.quantity), 0) as totalQuantity,
        COALESCE(SUM(COALESCE(c.estimated_value, 0) * c.quantity), 0) as totalValue
      FROM storage_boxes b
      LEFT JOIN cards c ON c.storage_box_id = b.id AND c.identification_status != 'rejected'
      GROUP BY b.id
      ORDER BY b.box_code ASC
    `)
    .all();
  res.json(boxes);
});

const BoxSchema = z.object({
  boxCode: z.string().min(1).max(30),
  boxName: z.string().min(1).max(100),
  sport: z.string().max(40).default('Mixed'),
  category: z.string().max(40).default('General'),
  rowCount: z.number().int().min(1).max(20).default(4),
  slotsPerRow: z.number().int().min(10).max(2000).default(200),
  description: z.string().max(400).optional().default(''),
  location: z.string().max(100).optional().default(''),
});

app.post('/api/boxes', (req: Request, res: Response) => {
  const parsed = BoxSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid storage box details.' });
    return;
  }
  const d = parsed.data;
  const id = `box-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  try {
    db.prepare(`
      INSERT INTO storage_boxes (id, box_code, box_name, sport, category, row_count, slots_per_row, description, location, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, d.boxCode.trim().toUpperCase(), d.boxName.trim(), d.sport, d.category, d.rowCount, d.slotsPerRow, d.description, d.location, now);
    const created = db.prepare(`SELECT * FROM storage_boxes WHERE id = ?`).get(id);
    io.emit('box:updated', created);
    res.status(201).json(created);
  } catch (err) {
    res.status(409).json({ error: err instanceof Error ? err.message : 'Box code may already exist.' });
  }
});

app.delete('/api/boxes/:id', (req: Request, res: Response) => {
  const id = String(req.params.id);
  db.prepare(`DELETE FROM storage_boxes WHERE id = ?`).run(id);
  io.emit('box:updated', { id, deleted: true });
  res.json({ ok: true });
});

app.post('/api/sorting/auto-assign', (_req: Request, res: Response) => {
  const unassigned = db
    .prepare(`SELECT id, sport, card_type, rookie, autograph, patch, serial_number FROM cards WHERE storage_box_id IS NULL AND identification_status != 'rejected'`)
    .all() as Array<Record<string, unknown>>;

  const now = new Date().toISOString();
  let assigned = 0;
  for (const c of unassigned) {
    const s = suggestStorageAssignment({
      sport: String(c.sport),
      card_type: String(c.card_type),
      rookie: Number(c.rookie),
      autograph: Number(c.autograph),
      patch: Number(c.patch),
      serial_number: String(c.serial_number),
    });
    if (s.storage_box_id) {
      db.prepare(`UPDATE cards SET storage_box_id = ?, storage_row = ?, storage_slot = ?, updated_at = ? WHERE id = ?`).run(
        s.storage_box_id,
        s.storage_row,
        s.storage_slot,
        now,
        String(c.id)
      );
      assigned++;
    }
  }
  io.emit('box:updated', { refreshed: true });
  res.json({ ok: true, assigned });
});

// 8. Valuation & Comparable Sales Research
const PriceRecordSchema = z.object({
  source: z.string().min(1).max(80),
  recordType: z.enum(['sold', 'asking', 'estimate']).default('sold'),
  salePrice: z.number().min(0).max(10000000),
  shippingPrice: z.number().min(0).max(10000).optional().default(0),
  condition: z.enum(['Raw', 'Graded']).default('Raw'),
  grade: z.string().max(30).optional().default(''),
  saleDate: z.string().max(30).optional().default(''),
  matchConfidence: z.enum(['exact', 'high', 'moderate', 'low']).default('high'),
  sourceUrl: z.string().max(500).optional().default(''),
  notes: z.string().max(500).optional().default(''),
});

app.post('/api/cards/:id/prices', (req: Request, res: Response) => {
  const cardId = String(req.params.id);
  const card = db.prepare(`SELECT * FROM cards WHERE id = ?`).get(cardId);
  if (!card) {
    res.status(404).json({ error: 'Card not found.' });
    return;
  }
  const parsed = PriceRecordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid price record.' });
    return;
  }
  const d = parsed.data;
  const safeUrl = /^https?:\/\//i.test(d.sourceUrl.trim()) ? d.sourceUrl.trim() : '';
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO price_records (
      id, card_id, source, record_type, sale_price, shipping_price,
      condition, grade, sale_date, observed_at, match_confidence, source_url, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    cardId,
    d.source.trim(),
    d.recordType,
    d.salePrice,
    d.shippingPrice,
    d.condition,
    d.grade.trim(),
    d.saleDate || now.slice(0, 10),
    now,
    d.matchConfidence,
    safeUrl,
    d.notes
  );

  // Recalculate typical/conservative estimates from COMPLETED SOLD comps matching condition
  const soldPrices = (
    db
      .prepare(`SELECT sale_price, shipping_price FROM price_records WHERE card_id = ? AND record_type = 'sold' AND condition = ? ORDER BY sale_price ASC`)
      .all(cardId, d.condition) as Array<{ sale_price: number; shipping_price: number }>
  ).map((r) => r.sale_price + r.shipping_price);

  if (soldPrices.length > 0) {
    const mid = Math.floor(soldPrices.length / 2);
    const median =
      soldPrices.length % 2 === 0
        ? (soldPrices[mid - 1] + soldPrices[mid]) / 2
        : soldPrices[mid];
    const conservative = Number((soldPrices[0] * 0.95).toFixed(2));
    db.prepare(`
      UPDATE cards SET estimated_value = ?, conservative_value = ?, value_confidence = ?, updated_at = ?
      WHERE id = ?
    `).run(Number(median.toFixed(2)), conservative, soldPrices.length >= 3 ? 'high' : 'moderate', now, cardId);
    recordValueSnapshot();
  }

  const updatedCard = hydrateCard(db.prepare(`SELECT * FROM cards WHERE id = ?`).get(cardId) as Record<string, unknown>);
  io.emit('card:updated', updatedCard);
  io.emit('stats:updated', getDashboardSummary().totals);
  res.status(201).json(updatedCard);
});

app.delete('/api/prices/:id', (req: Request, res: Response) => {
  const id = String(req.params.id);
  const existing = db.prepare(`SELECT card_id FROM price_records WHERE id = ?`).get(id) as
    | { card_id: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Price record not found.' });
    return;
  }
  db.prepare(`DELETE FROM price_records WHERE id = ?`).run(id);
  const updatedCard = hydrateCard(db.prepare(`SELECT * FROM cards WHERE id = ?`).get(existing.card_id) as Record<string, unknown>);
  io.emit('card:updated', updatedCard);
  res.json({ ok: true, card: updatedCard });
});

app.post('/api/cards/:id/research-value', async (req: Request, res: Response) => {
  const cardId = String(req.params.id);
  const row = db.prepare(`SELECT * FROM cards WHERE id = ?`).get(cardId) as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Card not found.' });
    return;
  }
  try {
    const result = await researchCardValuationWithGemini({
      player: String(row.player),
      year: row.year == null ? null : Number(row.year),
      manufacturer: String(row.manufacturer),
      setName: String(row.set_name),
      cardNumber: String(row.card_number),
      parallel: String(row.parallel),
      serialNumber: String(row.serial_number),
      gradingCompany: String(row.grading_company),
      grade: String(row.grade),
      condition: String(row.condition),
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      available: false,
      error: err instanceof Error ? err.message : 'Unable to reach Gemini valuation research service.',
    });
  }
});

// 9. Analytics
app.get('/api/analytics', (_req: Request, res: Response) => {
  const summary = getDashboardSummary();

  const byTeam = db
    .prepare(`
      SELECT
        CASE WHEN team = '' THEN 'Unspecified' ELSE team END as team,
        sport,
        COUNT(*) as cardCount,
        COALESCE(SUM(quantity), 0) as totalQuantity,
        COALESCE(SUM(COALESCE(estimated_value, 0) * quantity), 0) as totalValue
      FROM cards WHERE identification_status != 'rejected'
      GROUP BY team, sport
      ORDER BY cardCount DESC, totalValue DESC
      LIMIT 15
    `)
    .all();

  const byYear = db
    .prepare(`
      SELECT
        CASE WHEN year IS NULL THEN 'Unknown' ELSE CAST(year AS TEXT) END as year,
        COUNT(*) as cardCount,
        COALESCE(SUM(quantity), 0) as totalQuantity,
        COALESCE(SUM(COALESCE(estimated_value, 0) * quantity), 0) as totalValue
      FROM cards WHERE identification_status != 'rejected'
      GROUP BY year
      ORDER BY year ASC
    `)
    .all();

  const byManufacturer = db
    .prepare(`
      SELECT
        CASE WHEN manufacturer = '' THEN 'Unknown' ELSE manufacturer END as manufacturer,
        COUNT(*) as cardCount,
        COALESCE(SUM(COALESCE(estimated_value, 0) * quantity), 0) as totalValue
      FROM cards WHERE identification_status != 'rejected'
      GROUP BY manufacturer
      ORDER BY cardCount DESC
      LIMIT 12
    `)
    .all();

  const byCardType = db
    .prepare(`
      SELECT
        card_type as cardType,
        COUNT(*) as cardCount,
        COALESCE(SUM(COALESCE(estimated_value, 0) * quantity), 0) as totalValue
      FROM cards WHERE identification_status != 'rejected'
      GROUP BY card_type
      ORDER BY cardCount DESC
    `)
    .all();

  const catalogProgress = db
    .prepare(`
      SELECT identification_status as status, COUNT(*) as count
      FROM cards
      GROUP BY identification_status
    `)
    .all();

  res.json({
    totals: summary.totals,
    bySport: summary.bySport,
    byGradingCompany: summary.byGradingCompany,
    byTeam,
    byYear,
    byManufacturer,
    byCardType,
    catalogProgress,
    snapshots: summary.snapshots,
    highestValueCards: summary.highestValueCards,
  });
});

// 10. Collection Exports (CSV, Excel .xlsx, JSON — NO eBay!)
function buildCollectionExportRows(includePending: boolean) {
  const where = includePending
    ? `WHERE c.identification_status != 'rejected'`
    : `WHERE c.identification_status = 'verified'`;

  const rows = db
    .prepare(`
      SELECT c.*, b.box_code, b.box_name, b.location as box_location,
        (SELECT original_path FROM scan_images si WHERE si.card_id = c.id AND si.image_type = 'front' ORDER BY si.created_at DESC LIMIT 1) as front_image,
        (SELECT original_path FROM scan_images si WHERE si.card_id = c.id AND si.image_type = 'back' ORDER BY si.created_at DESC LIMIT 1) as back_image
      FROM cards c
      LEFT JOIN storage_boxes b ON b.id = c.storage_box_id
      ${where}
      ORDER BY c.sport ASC, c.player ASC, c.year DESC
    `)
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    'Card ID': String(r.id),
    Player: String(r.player),
    Team: String(r.team ?? ''),
    Sport: String(r.sport ?? ''),
    League: String(r.league ?? ''),
    Year: r.year ?? '',
    Manufacturer: String(r.manufacturer ?? ''),
    Set: String(r.set_name ?? ''),
    'Card Number': String(r.card_number ?? ''),
    Parallel: String(r.parallel ?? ''),
    'Card Type': String(r.card_type ?? ''),
    Rookie: r.rookie ? 'Yes' : 'No',
    Insert: r.insert_card ? 'Yes' : 'No',
    Refractor: r.refractor ? 'Yes' : 'No',
    Autograph: r.autograph ? 'Yes' : 'No',
    Patch: r.patch ? 'Yes' : 'No',
    Memorabilia: r.memorabilia ? 'Yes' : 'No',
    'Serial Number': String(r.serial_number ?? ''),
    Condition: String(r.condition ?? ''),
    'Grading Company': String(r.grading_company ?? ''),
    Grade: String(r.grade ?? ''),
    Quantity: Number(r.quantity ?? 1),
    'Purchase Cost ($)': Number(r.purchase_cost ?? 0),
    'Estimated Value ($)': r.estimated_value == null ? '' : Number(r.estimated_value),
    'Conservative Value ($)': r.conservative_value == null ? '' : Number(r.conservative_value),
    'Value Source Confidence': String(r.value_confidence ?? ''),
    'Verification Status': String(r.identification_status ?? ''),
    'Box Code': String(r.box_code ?? ''),
    'Box Name': String(r.box_name ?? ''),
    Row: String(r.storage_row ?? ''),
    Slot: String(r.storage_slot ?? ''),
    'Front Image': String(r.front_image ?? ''),
    'Back Image': String(r.back_image ?? ''),
    Notes: String(r.notes ?? ''),
  }));
}

function logExport(filename: string, format: string, count: number): void {
  db.prepare(`
    INSERT INTO collection_exports (id, filename, export_format, card_count, export_status, created_at)
    VALUES (?, ?, ?, ?, 'completed', ?)
  `).run(crypto.randomUUID(), filename, format, count, new Date().toISOString());
}

app.get('/api/exports/history', (_req: Request, res: Response) => {
  const history = db
    .prepare(`SELECT * FROM collection_exports ORDER BY created_at DESC LIMIT 50`)
    .all();
  res.json(history);
});

app.get('/api/exports/csv', (req: Request, res: Response) => {
  const includePending = req.query.includePending !== 'false';
  const rows = buildCollectionExportRows(includePending);
  const headers =
    rows.length > 0
      ? Object.keys(rows[0])
      : ['Card ID', 'Player', 'Team', 'Sport', 'Year', 'Manufacturer', 'Set', 'Card Number', 'Parallel', 'Quantity', 'Estimated Value ($)'];

  const lines = [
    headers.map(csvEscape).join(','),
    ...rows.map((r) => headers.map((h) => csvEscape((r as Record<string, unknown>)[h])).join(',')),
  ];
  const filename = `aiscan_collection_${new Date().toISOString().slice(0, 10)}.csv`;
  logExport(filename, 'csv', rows.length);

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(lines.join('\r\n'));
});

app.get('/api/exports/xlsx', (req: Request, res: Response) => {
  const includePending = req.query.includePending !== 'false';
  const rows = buildCollectionExportRows(includePending);
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Collection');

  const boxRows = db.prepare(`SELECT box_code as "Box Code", box_name as "Box Name", sport as "Sport", category as "Category", location as "Location", row_count as "Rows", slots_per_row as "Slots Per Row" FROM storage_boxes`).all();
  const wsBoxes = XLSX.utils.json_to_sheet(boxRows);
  XLSX.utils.book_append_sheet(wb, wsBoxes, 'Storage Boxes');

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const filename = `aiscan_collection_${new Date().toISOString().slice(0, 10)}.xlsx`;
  logExport(filename, 'xlsx', rows.length);

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buf);
});

app.get('/api/exports/json', (req: Request, res: Response) => {
  const includePending = req.query.includePending !== 'false';
  const cards = buildCollectionExportRows(includePending);
  const boxes = db.prepare(`SELECT * FROM storage_boxes ORDER BY box_code ASC`).all();
  const priceRecords = db.prepare(`SELECT * FROM price_records ORDER BY observed_at DESC`).all();
  const filename = `aiscan_collection_${new Date().toISOString().slice(0, 10)}.json`;
  logExport(filename, 'json', cards.length);

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.json({
    exportedAt: new Date().toISOString(),
    application: 'aiSCAN Collection Manager',
    cardCount: cards.length,
    storageBoxes: boxes,
    cards,
    priceRecords,
  });
});

// 11. Backups & Restore
app.get('/api/backups', (_req: Request, res: Response) => {
  ensureStorageDirs();
  const files = fs
    .readdirSync(BACKUPS_DIR)
    .filter((f) => /\.(db|json|tar\.gz)$/.test(f))
    .map((f) => {
      const stat = fs.statSync(path.resolve(BACKUPS_DIR, f));
      return { filename: f, sizeBytes: stat.size, createdAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json(files);
});

app.post('/api/backups/create', (_req: Request, res: Response) => {
  ensureStorageDirs();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `aiscan_db_${stamp}.db`;
  const target = resolveSafeBackupPath(filename);
  if (!target) {
    res.status(400).json({ error: 'Invalid backup filename.' });
    return;
  }
  if (fs.existsSync(target)) {
    res.status(409).json({ error: 'Backup file already exists. Refusing to overwrite.' });
    return;
  }
  fs.copyFileSync(DB_PATH, target);
  const count = (db.prepare(`SELECT COUNT(*) as c FROM cards`).get() as { c: number }).c;
  logExport(filename, 'backup', count);
  res.status(201).json({ filename, createdAt: new Date().toISOString(), cardCount: count });
});

app.get('/api/backups/download/:filename', (req: Request, res: Response) => {
  const filename = Array.isArray(req.params.filename) ? req.params.filename[0] : req.params.filename;
  const resolved = resolveSafeBackupPath(filename);
  if (!resolved || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Backup file not found.' });
    return;
  }
  res.download(resolved, path.basename(resolved));
});

// 12. Settings
app.get('/api/settings', (_req: Request, res: Response) => {
  const rows = db.prepare(`SELECT key, value FROM settings`).all() as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  res.json(map);
});

app.put('/api/settings', (req: Request, res: Response) => {
  const allowed = new Set([
    'captureCooldownMs',
    'stabilityThreshold',
    'duplicateHammingThreshold',
    'autoCropEnabled',
    'autoProcessAi',
    'autoAssignStorage',
    'boxPrefix',
    'defaultExportFormat',
  ]);
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `);
  for (const [k, v] of Object.entries(req.body || {})) {
    if (allowed.has(k)) {
      stmt.run(k, String(v).slice(0, 80), now);
    }
  }
  res.json({ ok: true });
});

// Global error handler
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  res.status(500).json({ error: err.message || 'Internal server error' });
});

// Mount Vite middleware in dev or static build in production
async function start() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    const lan = getLanAddresses()[0]?.address || '127.0.0.1';
    const proto = useHttps ? 'https' : 'http';
    console.log(`aiSCAN server running on ${proto}://localhost:${PORT} (LAN: ${proto}://${lan}:${PORT})`);
  });
}

start().catch((err) => {
  console.error('Failed to start aiSCAN server:', err);
  process.exit(1);
});
