import crypto from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { STORAGE_ROOT, ensureStorageDirs, hammingDistanceHex } from './security.ts';

ensureStorageDirs();

export const DB_PATH = path.resolve(STORAGE_ROOT, 'aiscan.db');
export const db = new DatabaseSync(DB_PATH);

db.exec(`PRAGMA journal_mode = WAL;`);
db.exec(`PRAGMA foreign_keys = ON;`);

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS storage_boxes (
      id TEXT PRIMARY KEY,
      box_code TEXT UNIQUE NOT NULL,
      box_name TEXT NOT NULL,
      sport TEXT NOT NULL DEFAULT 'Mixed',
      category TEXT NOT NULL DEFAULT 'General',
      row_count INTEGER NOT NULL DEFAULT 4,
      slots_per_row INTEGER NOT NULL DEFAULT 200,
      description TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cards (
      id TEXT PRIMARY KEY,
      player TEXT NOT NULL DEFAULT 'Unknown Player',
      team TEXT NOT NULL DEFAULT '',
      sport TEXT NOT NULL DEFAULT 'Other',
      league TEXT NOT NULL DEFAULT '',
      year INTEGER,
      manufacturer TEXT NOT NULL DEFAULT '',
      set_name TEXT NOT NULL DEFAULT '',
      card_number TEXT NOT NULL DEFAULT '',
      parallel TEXT NOT NULL DEFAULT '',
      rookie INTEGER NOT NULL DEFAULT 0,
      insert_card INTEGER NOT NULL DEFAULT 0,
      refractor INTEGER NOT NULL DEFAULT 0,
      autograph INTEGER NOT NULL DEFAULT 0,
      patch INTEGER NOT NULL DEFAULT 0,
      memorabilia INTEGER NOT NULL DEFAULT 0,
      serial_number TEXT NOT NULL DEFAULT '',
      card_type TEXT NOT NULL DEFAULT 'Base',
      condition TEXT NOT NULL DEFAULT 'Raw',
      grading_company TEXT NOT NULL DEFAULT 'Raw',
      grade TEXT NOT NULL DEFAULT '',
      corner_notes TEXT NOT NULL DEFAULT '',
      edge_notes TEXT NOT NULL DEFAULT '',
      surface_notes TEXT NOT NULL DEFAULT '',
      centering_notes TEXT NOT NULL DEFAULT '',
      damage_notes TEXT NOT NULL DEFAULT '',
      quantity INTEGER NOT NULL DEFAULT 1,
      purchase_cost REAL NOT NULL DEFAULT 0,
      estimated_value REAL,
      conservative_value REAL,
      value_confidence TEXT NOT NULL DEFAULT 'unavailable',
      identification_status TEXT NOT NULL DEFAULT 'pending_review',
      overall_confidence REAL NOT NULL DEFAULT 0,
      field_confidence_json TEXT NOT NULL DEFAULT '{}',
      uncertain_fields_json TEXT NOT NULL DEFAULT '[]',
      evidence_notes TEXT NOT NULL DEFAULT '',
      storage_box_id TEXT,
      storage_row TEXT NOT NULL DEFAULT '',
      storage_slot TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (storage_box_id) REFERENCES storage_boxes(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_cards_sport ON cards(sport);
    CREATE INDEX IF NOT EXISTS idx_cards_player ON cards(player);
    CREATE INDEX IF NOT EXISTS idx_cards_team ON cards(team);
    CREATE INDEX IF NOT EXISTS idx_cards_year ON cards(year);
    CREATE INDEX IF NOT EXISTS idx_cards_status ON cards(identification_status);
    CREATE INDEX IF NOT EXISTS idx_cards_box ON cards(storage_box_id);

    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      device_name TEXT NOT NULL,
      device_token_hash TEXT UNIQUE NOT NULL,
      user_agent TEXT NOT NULL DEFAULT '',
      authorized INTEGER NOT NULL DEFAULT 1,
      is_online INTEGER NOT NULL DEFAULT 0,
      last_connected TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pairing_codes (
      id TEXT PRIMARY KEY,
      code_hash TEXT UNIQUE NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scans (
      id TEXT PRIMARY KEY,
      device_id TEXT,
      scan_status TEXT NOT NULL DEFAULT 'queued',
      capture_mode TEXT NOT NULL DEFAULT 'manual',
      front_image_path TEXT NOT NULL DEFAULT '',
      back_image_path TEXT NOT NULL DEFAULT '',
      image_fingerprint TEXT NOT NULL DEFAULT '',
      card_id TEXT,
      ai_raw_json TEXT NOT NULL DEFAULT '',
      error_message TEXT NOT NULL DEFAULT '',
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      processed_at TEXT,
      FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL,
      FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_scans_status ON scans(scan_status);
    CREATE INDEX IF NOT EXISTS idx_scans_fp ON scans(image_fingerprint);

    CREATE TABLE IF NOT EXISTS scan_images (
      id TEXT PRIMARY KEY,
      scan_id TEXT,
      card_id TEXT,
      image_type TEXT NOT NULL DEFAULT 'front',
      original_path TEXT NOT NULL,
      processed_path TEXT NOT NULL DEFAULT '',
      image_fingerprint TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
      file_size INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (scan_id) REFERENCES scans(id) ON DELETE SET NULL,
      FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_scan_images_card ON scan_images(card_id);
    CREATE INDEX IF NOT EXISTS idx_scan_images_fp ON scan_images(image_fingerprint);

    CREATE TABLE IF NOT EXISTS price_records (
      id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      source TEXT NOT NULL,
      record_type TEXT NOT NULL DEFAULT 'sold',
      sale_price REAL NOT NULL,
      shipping_price REAL NOT NULL DEFAULT 0,
      condition TEXT NOT NULL DEFAULT 'Raw',
      grade TEXT NOT NULL DEFAULT '',
      sale_date TEXT NOT NULL DEFAULT '',
      observed_at TEXT NOT NULL,
      match_confidence TEXT NOT NULL DEFAULT 'moderate',
      source_url TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_price_records_card ON price_records(card_id);

    CREATE TABLE IF NOT EXISTS collection_exports (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      export_format TEXT NOT NULL DEFAULT 'csv',
      card_count INTEGER NOT NULL DEFAULT 0,
      export_status TEXT NOT NULL DEFAULT 'completed',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      card_id TEXT,
      action TEXT NOT NULL,
      previous_value TEXT NOT NULL DEFAULT '',
      new_value TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS value_snapshots (
      id TEXT PRIMARY KEY,
      total_cards INTEGER NOT NULL,
      total_quantity INTEGER NOT NULL,
      total_estimated_value REAL NOT NULL,
      total_purchase_cost REAL NOT NULL,
      recorded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // Seed physical storage box templates (empty containers ready for sorting, NOT fake card inventory)
  const boxCountRow = db.prepare('SELECT COUNT(*) as count FROM storage_boxes').get() as { count: number };
  if (boxCountRow.count === 0) {
    const now = new Date().toISOString();
    const insertBox = db.prepare(`
      INSERT INTO storage_boxes (id, box_code, box_name, sport, category, row_count, slots_per_row, description, location, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const defaults = [
      ['box-bball-01', 'BOX-001', 'Basketball Vault', 'Basketball', 'General', 4, 200, '4-row storage box organized by team and year.', 'Shelf A-1'],
      ['box-base-01', 'BOX-002', 'Baseball Vault', 'Baseball', 'General', 4, 200, '4-row storage box organized by team and set.', 'Shelf A-2'],
      ['box-fball-01', 'BOX-003', 'Football Vault', 'Football', 'General', 4, 200, '4-row storage box organized by franchise and rookie status.', 'Shelf A-3'],
      ['box-hockey-01', 'BOX-004', 'Hockey Vault', 'Hockey', 'General', 4, 200, '4-row storage box organized by team.', 'Shelf B-1'],
      ['box-soccer-01', 'BOX-005', 'Soccer Vault', 'Soccer', 'General', 4, 200, '4-row storage box organized by club and country.', 'Shelf B-2'],
      ['box-hits-01', 'BOX-006', 'Rookies, Autos & Serial-Numbered', 'Mixed', 'Hits', 2, 100, 'Top-loader box reserved for rookies, autos, patches, and numbered parallels.', 'Safe Top'],
      ['box-other-01', 'BOX-007', 'Unsorted / Other Sports', 'Other', 'General', 4, 200, 'Catch-all box for UFC, F1, Golf, Tennis, and unsorted intake.', 'Shelf B-3'],
    ];
    for (const [id, code, name, sport, cat, rows, slots, desc, loc] of defaults) {
      insertBox.run(id, code, name, sport, cat, rows, slots, desc, loc, now);
    }
  }

  // Default scanner and collection settings
  const defaultSettings: Record<string, string> = {
    captureCooldownMs: '2200',
    stabilityThreshold: '0.90',
    duplicateHammingThreshold: '6',
    autoCropEnabled: 'true',
    autoProcessAi: 'true',
    autoAssignStorage: 'true',
    boxPrefix: 'BOX-',
    defaultExportFormat: 'csv',
  };
  const now = new Date().toISOString();
  const upsertSetting = db.prepare(`
    INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)
  `);
  for (const [key, value] of Object.entries(defaultSettings)) {
    upsertSetting.run(key, value, now);
  }
}

export function generatePermanentCardId(): string {
  const row = db
    .prepare(`SELECT id FROM cards WHERE id LIKE 'CRD-%' ORDER BY id DESC LIMIT 1`)
    .get() as { id: string } | undefined;
  let nextNum = 1001;
  if (row?.id) {
    const num = parseInt(row.id.replace('CRD-', ''), 10);
    if (!Number.isNaN(num)) nextNum = num + 1;
  }
  return `CRD-${String(nextNum).padStart(6, '0')}`;
}

export function computeCardType(input: {
  rookie?: boolean | number;
  insert_card?: boolean | number;
  parallel?: string;
  refractor?: boolean | number;
  autograph?: boolean | number;
  patch?: boolean | number;
  memorabilia?: boolean | number;
  serial_number?: string;
}): string {
  if (input.autograph) return 'Autograph';
  if (input.patch || input.memorabilia) return 'Patch';
  if (input.serial_number && input.serial_number.trim()) return 'Serial-Numbered';
  if (input.rookie) return 'Rookie';
  if (input.refractor) return 'Refractor';
  if (input.parallel && input.parallel.trim() && input.parallel.toLowerCase() !== 'base') return 'Parallel';
  if (input.insert_card) return 'Insert';
  return 'Base';
}

export function suggestStorageAssignment(card: {
  sport?: string;
  card_type?: string;
  rookie?: boolean | number;
  autograph?: boolean | number;
  patch?: boolean | number;
  serial_number?: string;
}): { storage_box_id: string | null; storage_row: string; storage_slot: string } {
  const isSpecial =
    Boolean(card.autograph) ||
    Boolean(card.patch) ||
    Boolean(card.serial_number && card.serial_number.trim()) ||
    card.card_type === 'Autograph' ||
    card.card_type === 'Patch' ||
    card.card_type === 'Serial-Numbered';

  let box: { id: string; slots_per_row: number; row_count: number } | undefined;
  if (isSpecial) {
    box = db
      .prepare(`SELECT id, slots_per_row, row_count FROM storage_boxes WHERE category = 'Hits' ORDER BY box_code ASC LIMIT 1`)
      .get() as { id: string; slots_per_row: number; row_count: number } | undefined;
  }
  if (!box && card.sport) {
    box = db
      .prepare(`SELECT id, slots_per_row, row_count FROM storage_boxes WHERE LOWER(sport) = LOWER(?) ORDER BY box_code ASC LIMIT 1`)
      .get(card.sport) as { id: string; slots_per_row: number; row_count: number } | undefined;
  }
  if (!box) {
    box = db
      .prepare(`SELECT id, slots_per_row, row_count FROM storage_boxes WHERE LOWER(sport) = 'other' OR LOWER(sport) = 'mixed' ORDER BY box_code DESC LIMIT 1`)
      .get() as { id: string; slots_per_row: number; row_count: number } | undefined;
  }
  if (!box) return { storage_box_id: null, storage_row: '', storage_slot: '' };

  const countRow = db
    .prepare(`SELECT COUNT(*) as c FROM cards WHERE storage_box_id = ?`)
    .get(box.id) as { c: number };
  const idx = countRow.c;
  const rowIdx = Math.floor(idx / box.slots_per_row) % Math.max(1, box.row_count);
  const slotNum = (idx % box.slots_per_row) + 1;
  const rowLetter = String.fromCharCode(65 + rowIdx);
  return {
    storage_box_id: box.id,
    storage_row: `ROW-${rowLetter}`,
    storage_slot: `SLOT-${String(slotNum).padStart(3, '0')}`,
  };
}

export function logAudit(cardId: string | null, action: string, prev: unknown, next: unknown): void {
  db.prepare(`
    INSERT INTO audit_logs (id, card_id, action, previous_value, new_value, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    cardId,
    action,
    typeof prev === 'string' ? prev : JSON.stringify(prev ?? ''),
    typeof next === 'string' ? next : JSON.stringify(next ?? ''),
    new Date().toISOString()
  );
}

export function recordValueSnapshot(): void {
  const row = db
    .prepare(`
      SELECT
        COUNT(*) as total_cards,
        COALESCE(SUM(quantity), 0) as total_quantity,
        COALESCE(SUM(COALESCE(estimated_value, 0) * quantity), 0) as total_estimated_value,
        COALESCE(SUM(COALESCE(purchase_cost, 0) * quantity), 0) as total_purchase_cost
      FROM cards
      WHERE identification_status != 'rejected'
    `)
    .get() as {
      total_cards: number;
      total_quantity: number;
      total_estimated_value: number;
      total_purchase_cost: number;
    };

  db.prepare(`
    INSERT INTO value_snapshots (id, total_cards, total_quantity, total_estimated_value, total_purchase_cost, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    row.total_cards,
    row.total_quantity,
    row.total_estimated_value,
    row.total_purchase_cost,
    new Date().toISOString()
  );
}

export interface DuplicateCandidate {
  cardId: string;
  player: string;
  year: number | null;
  manufacturer: string;
  setName: string;
  cardNumber: string;
  parallel: string;
  serialNumber: string;
  quantity: number;
  matchType: 'exact_duplicate' | 'similar_variant';
  reason: string;
  hammingDistance: number | null;
  frontImageUrl: string | null;
}

export function findDuplicateCandidates(target: {
  id?: string;
  player?: string;
  year?: number | null;
  set_name?: string;
  card_number?: string;
  parallel?: string;
  serial_number?: string;
  image_fingerprint?: string;
}): DuplicateCandidate[] {
  const rows = db
    .prepare(`
      SELECT c.*,
        (SELECT original_path FROM scan_images si WHERE si.card_id = c.id AND si.image_type = 'front' ORDER BY si.created_at DESC LIMIT 1) as front_image_url,
        (SELECT image_fingerprint FROM scan_images si WHERE si.card_id = c.id AND si.image_type = 'front' ORDER BY si.created_at DESC LIMIT 1) as front_fp
      FROM cards c
      WHERE c.identification_status != 'rejected'
      ${target.id ? 'AND c.id != ?' : ''}
    `)
    .all(...(target.id ? [target.id] : [])) as Array<Record<string, unknown>>;

  const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();
  const candidates: DuplicateCandidate[] = [];

  for (const r of rows) {
    const samePlayer = norm(target.player) !== '' && norm(target.player) !== 'unknown player' && norm(target.player) === norm(r.player);
    const sameYear = target.year != null && r.year != null && Number(target.year) === Number(r.year);
    const sameSet = norm(target.set_name) !== '' && norm(target.set_name) === norm(r.set_name);
    const sameNum = norm(target.card_number) !== '' && norm(target.card_number) === norm(r.card_number);
    const sameParallel = norm(target.parallel) === norm(r.parallel);
    const sameSerial = norm(target.serial_number) === norm(r.serial_number);

    let fpDist: number | null = null;
    if (target.image_fingerprint && r.front_fp) {
      fpDist = hammingDistanceHex(String(target.image_fingerprint), String(r.front_fp));
    }

    const visualMatch = fpDist !== null && fpDist <= 8;
    const exactMetadataMatch = samePlayer && sameYear && sameSet && sameNum && sameParallel && sameSerial;
    const variantMatch = samePlayer && ((sameYear && sameSet && sameNum) || (sameYear && sameSet)) && (!sameParallel || !sameSerial);

    if (exactMetadataMatch) {
      candidates.push({
        cardId: String(r.id),
        player: String(r.player),
        year: r.year == null ? null : Number(r.year),
        manufacturer: String(r.manufacturer ?? ''),
        setName: String(r.set_name ?? ''),
        cardNumber: String(r.card_number ?? ''),
        parallel: String(r.parallel ?? ''),
        serialNumber: String(r.serial_number ?? ''),
        quantity: Number(r.quantity ?? 1),
        matchType: 'exact_duplicate',
        reason: 'Matches player, year, set, card number, parallel, and serial number.',
        hammingDistance: fpDist,
        frontImageUrl: r.front_image_url ? String(r.front_image_url) : null,
      });
    } else if (variantMatch || visualMatch) {
      const reasons: string[] = [];
      if (variantMatch) {
        if (!sameSerial) reasons.push('different serial number');
        if (!sameParallel) reasons.push('different parallel');
      }
      if (visualMatch) reasons.push(`visual similarity (distance ${fpDist})`);
      candidates.push({
        cardId: String(r.id),
        player: String(r.player),
        year: r.year == null ? null : Number(r.year),
        manufacturer: String(r.manufacturer ?? ''),
        setName: String(r.set_name ?? ''),
        cardNumber: String(r.card_number ?? ''),
        parallel: String(r.parallel ?? ''),
        serialNumber: String(r.serial_number ?? ''),
        quantity: Number(r.quantity ?? 1),
        matchType: 'similar_variant',
        reason: `Similar card (${reasons.join(', ')}). Never auto-merged.`,
        hammingDistance: fpDist,
        frontImageUrl: r.front_image_url ? String(r.front_image_url) : null,
      });
    }
  }

  return candidates.sort((a, b) => {
    if (a.matchType !== b.matchType) return a.matchType === 'exact_duplicate' ? -1 : 1;
    return (a.hammingDistance ?? 64) - (b.hammingDistance ?? 64);
  });
}

export function hydrateCard(row: Record<string, unknown> | undefined) {
  if (!row) return null;
  const images = db
    .prepare(`SELECT * FROM scan_images WHERE card_id = ? ORDER BY created_at ASC`)
    .all(String(row.id)) as Array<Record<string, unknown>>;
  const prices = db
    .prepare(`SELECT * FROM price_records WHERE card_id = ? ORDER BY observed_at DESC`)
    .all(String(row.id)) as Array<Record<string, unknown>>;
  let storageBox = null;
  if (row.storage_box_id) {
    storageBox = db
      .prepare(`SELECT id, box_code, box_name, sport, category, location FROM storage_boxes WHERE id = ?`)
      .get(String(row.storage_box_id)) ?? null;
  }
  const frontImage = images.find((i) => i.image_type === 'front') ?? images[0] ?? null;
  const backImage = images.find((i) => i.image_type === 'back') ?? null;

  let fieldConfidence = {};
  let uncertainFields: string[] = [];
  try {
    fieldConfidence = JSON.parse(String(row.field_confidence_json || '{}'));
  } catch {
    fieldConfidence = {};
  }
  try {
    uncertainFields = JSON.parse(String(row.uncertain_fields_json || '[]'));
  } catch {
    uncertainFields = [];
  }

  return {
    id: String(row.id),
    player: String(row.player ?? 'Unknown Player'),
    team: String(row.team ?? ''),
    sport: String(row.sport ?? 'Other'),
    league: String(row.league ?? ''),
    year: row.year == null ? null : Number(row.year),
    manufacturer: String(row.manufacturer ?? ''),
    setName: String(row.set_name ?? ''),
    cardNumber: String(row.card_number ?? ''),
    parallel: String(row.parallel ?? ''),
    rookie: Boolean(row.rookie),
    insertCard: Boolean(row.insert_card),
    refractor: Boolean(row.refractor),
    autograph: Boolean(row.autograph),
    patch: Boolean(row.patch),
    memorabilia: Boolean(row.memorabilia),
    serialNumber: String(row.serial_number ?? ''),
    cardType: String(row.card_type ?? 'Base'),
    condition: String(row.condition ?? 'Raw'),
    gradingCompany: String(row.grading_company ?? 'Raw'),
    grade: String(row.grade ?? ''),
    cornerNotes: String(row.corner_notes ?? ''),
    edgeNotes: String(row.edge_notes ?? ''),
    surfaceNotes: String(row.surface_notes ?? ''),
    centeringNotes: String(row.centering_notes ?? ''),
    damageNotes: String(row.damage_notes ?? ''),
    quantity: Number(row.quantity ?? 1),
    purchaseCost: Number(row.purchase_cost ?? 0),
    estimatedValue: row.estimated_value == null ? null : Number(row.estimated_value),
    conservativeValue: row.conservative_value == null ? null : Number(row.conservative_value),
    valueConfidence: String(row.value_confidence ?? 'unavailable'),
    identificationStatus: String(row.identification_status ?? 'pending_review'),
    overallConfidence: Number(row.overall_confidence ?? 0),
    fieldConfidence,
    uncertainFields,
    evidenceNotes: String(row.evidence_notes ?? ''),
    storageBoxId: row.storage_box_id ? String(row.storage_box_id) : null,
    storageRow: String(row.storage_row ?? ''),
    storageSlot: String(row.storage_slot ?? ''),
    storageBox,
    notes: String(row.notes ?? ''),
    frontImageUrl: frontImage ? String(frontImage.original_path) : null,
    backImageUrl: backImage ? String(backImage.original_path) : null,
    images,
    priceRecords: prices,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}
