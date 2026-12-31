import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const STORAGE_ROOT = path.resolve(process.cwd(), 'storage');
export const IMAGES_DIR = path.resolve(STORAGE_ROOT, 'images');
export const BACKUPS_DIR = path.resolve(STORAGE_ROOT, 'backups');
export const CERTS_DIR = path.resolve(process.cwd(), 'certificates');

export const MAX_IMAGE_BYTES = 12 * 1024 * 1024; // 12 MB
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function ensureStorageDirs(): void {
  for (const dir of [STORAGE_ROOT, IMAGES_DIR, BACKUPS_DIR, CERTS_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

export function generatePairingCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return code;
}

export function generateDeviceToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

function detectMimeFromMagic(buf: Buffer): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function mimeToExt(mime: string): string {
  if (mime === 'image/png') return '.png';
  if (mime === 'image/webp') return '.webp';
  return '.jpg';
}

export function parseDataUrlImage(dataUrl: string): { buffer: Buffer; mimeType: string } {
  const trimmed = dataUrl.trim();
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(trimmed);
  if (!match) {
    throw new Error('Invalid image format. Only JPEG, PNG, and WebP base64 images are accepted.');
  }
  const declaredMime = match[1];
  const base64Body = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(base64Body, 'base64');

  if (buffer.length === 0) {
    throw new Error('Image payload is empty.');
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new Error('Image exceeds the 12 MB upload limit.');
  }

  const detectedMime = detectMimeFromMagic(buffer);
  if (!detectedMime || !ALLOWED_MIME_TYPES.has(detectedMime)) {
    throw new Error('Uploaded file content is not a valid JPEG, PNG, or WebP image.');
  }
  // Prefer actual magic-byte detected MIME type
  return { buffer, mimeType: detectedMime || declaredMime };
}

export function saveImageBuffer(buffer: Buffer, mimeType: string): {
  filename: string;
  publicUrl: string;
  filePath: string;
  size: number;
} {
  ensureStorageDirs();
  const filename = `${crypto.randomUUID()}${mimeToExt(mimeType)}`;
  const resolved = path.resolve(IMAGES_DIR, filename);
  if (!resolved.startsWith(IMAGES_DIR + path.sep)) {
    throw new Error('Invalid target file path.');
  }
  fs.writeFileSync(resolved, buffer);
  return {
    filename,
    publicUrl: `/api/images/${filename}`,
    filePath: resolved,
    size: buffer.length,
  };
}

export function resolveSafeImagePath(filename: string): string | null {
  if (!filename || !/^[a-f0-9-]+\.(jpg|png|webp)$/i.test(filename)) {
    return null;
  }
  const base = path.basename(filename);
  const resolved = path.resolve(IMAGES_DIR, base);
  if (!resolved.startsWith(IMAGES_DIR + path.sep)) {
    return null;
  }
  return fs.existsSync(resolved) ? resolved : null;
}

export function resolveSafeBackupPath(filename: string): string | null {
  if (!filename || !/^[a-zA-Z0-9._-]+\.(db|json|tar\.gz)$/.test(filename)) {
    return null;
  }
  const base = path.basename(filename);
  const resolved = path.resolve(BACKUPS_DIR, base);
  if (!resolved.startsWith(BACKUPS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

export function readImageAsBase64(publicUrlOrFilename: string): { base64: string; mimeType: string } | null {
  const filename = publicUrlOrFilename.replace(/^\/api\/images\//, '');
  const resolved = resolveSafeImagePath(filename);
  if (!resolved) return null;
  const buf = fs.readFileSync(resolved);
  const mime = detectMimeFromMagic(buf) || 'image/jpeg';
  return { base64: buf.toString('base64'), mimeType: mime };
}

export function hammingDistanceHex(hexA: string, hexB: string): number {
  if (!hexA || !hexB || hexA.length !== hexB.length) return 64;
  let dist = 0;
  for (let i = 0; i < hexA.length; i++) {
    const a = parseInt(hexA[i], 16);
    const b = parseInt(hexB[i], 16);
    if (Number.isNaN(a) || Number.isNaN(b)) return 64;
    let x = a ^ b;
    while (x) {
      dist += x & 1;
      x >>= 1;
    }
  }
  return dist;
}

export function getLanAddresses(): Array<{ interfaceName: string; address: string; isPrimary: boolean }> {
  const nets = os.networkInterfaces();
  const results: Array<{ interfaceName: string; address: string; isPrimary: boolean }> = [];
  for (const [name, list] of Object.entries(nets)) {
    if (!list) continue;
    for (const net of list) {
      if (net.family === 'IPv4' && !net.internal) {
        const isLan =
          net.address.startsWith('192.168.') ||
          net.address.startsWith('10.') ||
          /^172\.(1[6-9]|2\d|3[0-1])\./.test(net.address);
        results.push({ interfaceName: name, address: net.address, isPrimary: isLan });
      }
    }
  }
  results.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
  return results;
}

export function csvEscape(value: unknown): string {
  const str = String(value ?? '');
  // Guard against spreadsheet formula injection
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}
