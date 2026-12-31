// Client-side computer vision helpers for continuous card scanning.
// Runs locally on offscreen canvas so raw video frames are NEVER sent to Gemini.

export interface Point2D {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
}

export type CardCorners = [Point2D, Point2D, Point2D, Point2D]; // [TL, TR, BR, BL]

export interface DetectedCardBounds {
  found: boolean;
  x: number; // axis-aligned bounding box (normalized 0..1)
  y: number;
  w: number;
  h: number;
  corners: CardCorners; // detected 4-corner quad [TL, TR, BR, BL]
  sharpness: number; // 0..100 normalized focus metric
  edgeEnergy: number;
  skewDeg: number; // approximate tilt angle of top edge
  aspectRatio: number; // estimated card height/width ratio
  perspectiveConfidence: number; // 0..1 confidence of quad fit
}

export type CaptureFramingMode = 'warp' | 'crop' | 'full';

/**
 * Computes a 64-bit difference hash (dHash) hex string from an image/canvas source.
 * Used for stationary duplicate frame suppression on the mobile scanner and server duplicate matching.
 */
export function computeDHashFromSource(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
  sx = 0,
  sy = 0,
  sw?: number,
  sh?: number,
  rotate180 = false
): string {
  const canvas = document.createElement('canvas');
  canvas.width = 9;
  canvas.height = 8;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '';

  const srcW =
    sw ??
    (source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
        ? source.naturalWidth
        : source.width);
  const srcH =
    sh ??
    (source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
        ? source.naturalHeight
        : source.height);

  if (!srcW || !srcH) return '';
  if (rotate180) {
    ctx.translate(9, 8);
    ctx.rotate(Math.PI);
  }
  ctx.drawImage(source, sx, sy, srcW, srcH, 0, 0, 9, 8);
  const data = ctx.getImageData(0, 0, 9, 8).data;

  const gray: number[] = [];
  for (let i = 0; i < data.length; i += 4) {
    gray.push(data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
  }

  let bits = '';
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      bits += gray[y * 9 + x] > gray[y * 9 + x + 1] ? '1' : '0';
    }
  }

  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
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

/**
 * Checks similarity against both upright (0°) and flipped (180°) fingerprints.
 */
export function minHammingWithFlip(
  fp: string,
  fp180: string | undefined,
  candidateFp: string
): number {
  const d0 = hammingDistanceHex(fp, candidateFp);
  if (!fp180) return d0;
  return Math.min(d0, hammingDistanceHex(fp180, candidateFp));
}

/**
 * Computes frame similarity (0..1) from two small downsampled grayscale arrays.
 */
export function grabSmallGrayFrame(video: HTMLVideoElement): Uint8Array | null {
  if (!video.videoWidth || !video.videoHeight) return null;
  const w = 64;
  const h = 48;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j++) {
    out[j] = Math.round(rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114);
  }
  return out;
}

export function compareGrayFrames(a: Uint8Array | null, b: Uint8Array | null): number {
  if (!a || !b || a.length !== b.length) return 0;
  let diffSum = 0;
  for (let i = 0; i < a.length; i++) {
    diffSum += Math.abs(a[i] - b[i]);
  }
  const avgDiff = diffSum / a.length;
  return Math.max(0, Math.min(1, 1 - avgDiff / 56));
}

function defaultQuad(x0 = 0.2, y0 = 0.1, x1 = 0.8, y1 = 0.9): CardCorners {
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/**
 * Computes polygon area via shoelace formula (normalized coordinates).
 */
function quadArea(q: CardCorners): number {
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

/**
 * Checks that all 4 cross products of consecutive edges share the same sign (convex quad).
 */
function isConvexQuad(q: CardCorners): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-6) return false;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

// Reusable working canvas for 60fps-friendly local frame analysis
let workCanvas: HTMLCanvasElement | null = null;
function getWorkCanvas(cw: number, ch: number): CanvasRenderingContext2D | null {
  if (!workCanvas) workCanvas = document.createElement('canvas');
  if (workCanvas.width !== cw) workCanvas.width = cw;
  if (workCanvas.height !== ch) workCanvas.height = ch;
  return workCanvas.getContext('2d', { willReadFrequently: true });
}

/**
 * Detects a trading card's 4-corner perspective quad, skew angle, aspect ratio,
 * and focus sharpness on a lightweight 160x120 working buffer.
 */
export function detectCardRegion(video: HTMLVideoElement): DetectedCardBounds {
  const fallback: DetectedCardBounds = {
    found: false,
    x: 0.2,
    y: 0.1,
    w: 0.6,
    h: 0.8,
    corners: defaultQuad(0.2, 0.1, 0.8, 0.9),
    sharpness: 0,
    edgeEnergy: 0,
    skewDeg: 0,
    aspectRatio: 1.4,
    perspectiveConfidence: 0,
  };
  if (!video.videoWidth || !video.videoHeight) return fallback;

  const cw = 160;
  const ch = 120;
  const ctx = getWorkCanvas(cw, ch);
  if (!ctx) return fallback;

  ctx.drawImage(video, 0, 0, cw, ch);
  const data = ctx.getImageData(0, 0, cw, ch).data;
  const gray = new Float32Array(cw * ch);
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    gray[j] = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
  }

  // Compute robust background mean & variance from border ring (supports white mat or dark desk)
  const borderSamples: number[] = [];
  for (let x = 0; x < cw; x += 2) {
    borderSamples.push(gray[x], gray[(ch - 1) * cw + x]);
  }
  for (let y = 2; y < ch - 2; y += 2) {
    borderSamples.push(gray[y * cw], gray[y * cw + (cw - 1)]);
  }
  borderSamples.sort((a, b) => a - b);
  const bgMedian = borderSamples[Math.floor(borderSamples.length / 2)] || 128;

  // Binary foreground mask based on luminance delta from mat + Sobel edge magnitude
  const mask = new Uint8Array(cw * ch);
  let fgPixels = 0;
  let edgeSum = 0;
  let centerSharpSum = 0;
  let centerCount = 0;

  // Diagonal extrema for 4-corner quad extraction
  let minSum = Infinity;
  let maxSum = -Infinity;
  let minDiff = Infinity;
  let maxDiff = -Infinity;
  let tlX = 0, tlY = 0;
  let brX = 0, brY = 0;
  let trX = 0, trY = 0;
  let blX = 0, blY = 0;

  let minX = cw;
  let minY = ch;
  let maxX = 0;
  let maxY = 0;

  for (let y = 3; y < ch - 3; y++) {
    for (let x = 3; x < cw - 3; x++) {
      const idx = y * cw + x;
      const gx =
        -gray[idx - cw - 1] +
        gray[idx - cw + 1] -
        2 * gray[idx - 1] +
        2 * gray[idx + 1] -
        gray[idx + cw - 1] +
        gray[idx + cw + 1];
      const gy =
        -gray[idx - cw - 1] -
        2 * gray[idx - cw] -
        gray[idx - cw + 1] +
        gray[idx + cw - 1] +
        2 * gray[idx + cw] +
        gray[idx + cw + 1];
      const mag = Math.hypot(gx, gy) * 0.25;
      edgeSum += mag;

      if (x > cw * 0.22 && x < cw * 0.78 && y > ch * 0.16 && y < ch * 0.84) {
        centerSharpSum += mag;
        centerCount++;
      }

      const contrastToBg = Math.abs(gray[idx] - bgMedian);
      if (contrastToBg > 28 || mag > 26) {
        mask[idx] = 1;
      }
    }
  }

  // Filter isolated single-pixel noise using 3x3 neighbor support before finding corners
  for (let y = 4; y < ch - 4; y++) {
    for (let x = 4; x < cw - 4; x++) {
      const idx = y * cw + x;
      if (!mask[idx]) continue;
      const neighbors =
        mask[idx - 1] +
        mask[idx + 1] +
        mask[idx - cw] +
        mask[idx + cw] +
        mask[idx - cw - 1] +
        mask[idx - cw + 1] +
        mask[idx + cw - 1] +
        mask[idx + cw + 1];
      if (neighbors >= 5) {
        fgPixels++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;

        const sum = x + y;
        const diff = x - y;
        if (sum < minSum) { minSum = sum; tlX = x; tlY = y; }
        if (sum > maxSum) { maxSum = sum; brX = x; brY = y; }
        if (diff > maxDiff) { maxDiff = diff; trX = x; trY = y; }
        if (diff < minDiff) { minDiff = diff; blX = x; blY = y; }
      }
    }
  }

  const areaFrac = fgPixels / (cw * ch);
  const edgeEnergy = edgeSum / (cw * ch);
  const rawSharp = centerCount > 0 ? centerSharpSum / centerCount : 0;
  const sharpness = Math.max(0, Math.min(100, Math.round((rawSharp / 34) * 100)));

  if (areaFrac > 0.08 && areaFrac < 0.88 && maxX > minX + 20 && maxY > minY + 20 && sharpness > 14) {
    // Add subtle breathing margin outward around each corner so card edges aren't clipped
    const cx = (tlX + trX + brX + blX) / (4 * cw);
    const cy = (tlY + trY + brY + blY) / (4 * ch);
    const expand = (px: number, py: number): Point2D => {
      const nx = px / cw;
      const ny = py / ch;
      const ex = cx + (nx - cx) * 1.045;
      const ey = cy + (ny - cy) * 1.045;
      return { x: Math.max(0.01, Math.min(0.99, ex)), y: Math.max(0.01, Math.min(0.99, ey)) };
    };

    const candidateQuad: CardCorners = [
      expand(tlX, tlY),
      expand(trX, trY),
      expand(brX, brY),
      expand(blX, blY),
    ];

    const x0 = Math.max(0, minX - 3) / cw;
    const y0 = Math.max(0, minY - 3) / ch;
    const x1 = Math.min(cw, maxX + 3) / cw;
    const y1 = Math.min(ch, maxY + 3) / ch;

    const validQuad = isConvexQuad(candidateQuad) && quadArea(candidateQuad) >= 0.08;
    const corners = validQuad ? candidateQuad : defaultQuad(x0, y0, x1, y1);

    const topW = dist(corners[0], corners[1]) * (video.videoWidth / video.videoHeight);
    const botW = dist(corners[3], corners[2]) * (video.videoWidth / video.videoHeight);
    const leftH = dist(corners[0], corners[3]);
    const rightH = dist(corners[1], corners[2]);
    const avgW = Math.max(0.01, (topW + botW) / 2);
    const avgH = Math.max(0.01, (leftH + rightH) / 2);
    const aspectRatio = avgH / avgW;

    const skewRad = Math.atan2(
      corners[1].y - corners[0].y,
      (corners[1].x - corners[0].x) * (video.videoWidth / video.videoHeight)
    );
    const skewDeg = Math.round((skewRad * 180) / Math.PI);

    // Higher confidence when quad fills expected rectangular card proportions (portrait ~1.4 or landscape ~0.71)
    const boxArea = (x1 - x0) * (y1 - y0);
    const fillRatio = boxArea > 0 ? Math.min(1, quadArea(corners) / boxArea) : 0;
    const arPenalty = Math.min(
      Math.abs(aspectRatio - 1.4),
      Math.abs(aspectRatio - 0.714)
    );
    const perspectiveConfidence = validQuad
      ? Math.max(0.25, Math.min(1, fillRatio * (1 - Math.min(0.5, arPenalty * 0.45))))
      : 0.35;

    return {
      found: true,
      x: x0,
      y: y0,
      w: x1 - x0,
      h: y1 - y0,
      corners,
      sharpness,
      edgeEnergy,
      skewDeg,
      aspectRatio,
      perspectiveConfidence,
    };
  }

  return {
    ...fallback,
    found: false,
    sharpness,
    edgeEnergy,
  };
}

/**
 * Solves an 8x8 linear system Ax = b using Gaussian elimination with partial pivoting.
 */
function solveLinearSystem8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > maxVal) {
        maxVal = Math.abs(M[r][col]);
        pivotRow = r;
      }
    }
    if (maxVal < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= pivot;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j <= n; j++) M[r][j] -= factor * M[col][j];
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Computes projective homography H mapping destination rectangle (0..dw, 0..dh)
 * back to source quad pixel coordinates for artifact-free inverse warping.
 */
function computeInverseHomography(
  dstCorners: Array<{ x: number; y: number }>,
  srcCorners: Array<{ x: number; y: number }>
): number[] | null {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const x = dstCorners[i].x;
    const y = dstCorners[i].y;
    const u = srcCorners[i].x;
    const v = srcCorners[i].y;
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  const h = solveLinearSystem8(A, b);
  if (!h) return null;
  return [...h, 1];
}

/**
 * Performs true bilinear inverse-mapped projective perspective correction on a source canvas/video.
 */
function warpPerspectiveToCanvas(
  srcCanvas: HTMLCanvasElement,
  cornersPx: Array<{ x: number; y: number }>,
  outWidth: number,
  outHeight: number
): HTMLCanvasElement | null {
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) return null;

  const dstCorners = [
    { x: 0, y: 0 },
    { x: outWidth - 1, y: 0 },
    { x: outWidth - 1, y: outHeight - 1 },
    { x: 0, y: outHeight - 1 },
  ];

  const H = computeInverseHomography(dstCorners, cornersPx);
  if (!H) return null;

  const sw = srcCanvas.width;
  const sh = srcCanvas.height;
  const srcData = srcCtx.getImageData(0, 0, sw, sh).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outWidth;
  outCanvas.height = outHeight;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return null;
  const outImg = outCtx.createImageData(outWidth, outHeight);
  const dst = outImg.data;

  const [h0, h1, h2, h3, h4, h5, h6, h7] = H;

  for (let y = 0; y < outHeight; y++) {
    const h1y2 = h1 * y + h2;
    const h4y5 = h4 * y + h5;
    const h7y1 = h7 * y + 1;
    for (let x = 0; x < outWidth; x++) {
      const denom = h6 * x + h7y1;
      const sx = (h0 * x + h1y2) / denom;
      const sy = (h3 * x + h4y5) / denom;

      const dIdx = (y * outWidth + x) * 4;
      if (sx >= 0 && sx < sw - 1 && sy >= 0 && sy < sh - 1) {
        const x0 = sx | 0;
        const y0 = sy | 0;
        const dx = sx - x0;
        const dy = sy - y0;
        const w00 = (1 - dx) * (1 - dy);
        const w10 = dx * (1 - dy);
        const w01 = (1 - dx) * dy;
        const w11 = dx * dy;

        const i00 = (y0 * sw + x0) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + sw * 4;
        const i11 = i01 + 4;

        dst[dIdx] = srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11;
        dst[dIdx + 1] =
          srcData[i00 + 1] * w00 +
          srcData[i10 + 1] * w10 +
          srcData[i01 + 1] * w01 +
          srcData[i11 + 1] * w11;
        dst[dIdx + 2] =
          srcData[i00 + 2] * w00 +
          srcData[i10 + 2] * w10 +
          srcData[i01 + 2] * w01 +
          srcData[i11 + 2] * w11;
        dst[dIdx + 3] = 255;
      } else {
        dst[dIdx] = 16;
        dst[dIdx + 1] = 20;
        dst[dIdx + 2] = 28;
        dst[dIdx + 3] = 255;
      }
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

export interface CapturedStillResult {
  dataUrl: string;
  fingerprint: string;
  fingerprint180: string;
  perspectiveCorrected: boolean;
  width: number;
  height: number;
}

/**
 * Captures a high-resolution JPEG still from the live video feed with optional
 * 4-corner perspective correction, bounding crop, and rotation.
 */
export function captureCardFromVideo(
  video: HTMLVideoElement,
  options: {
    crop?: DetectedCardBounds | null;
    framingMode?: CaptureFramingMode;
    rotateDeg?: number;
    quality?: number;
    maxDimension?: number;
  } = {}
): CapturedStillResult {
  const {
    crop,
    framingMode = 'warp',
    rotateDeg = 0,
    quality = 0.89,
    maxDimension = 1600,
  } = options;
  const vw = video.videoWidth;
  const vh = video.videoHeight;

  let workingCanvas: HTMLCanvasElement | null = null;
  let perspectiveCorrected = false;

  // 1) Try full 4-corner projective perspective warp when requested and confident
  if (framingMode === 'warp' && crop?.found && crop.perspectiveConfidence >= 0.4 && isConvexQuad(crop.corners)) {
    const snapScale = Math.min(1, 1600 / Math.max(vw, vh));
    const snapW = Math.round(vw * snapScale);
    const snapH = Math.round(vh * snapScale);
    const snapCanvas = document.createElement('canvas');
    snapCanvas.width = snapW;
    snapCanvas.height = snapH;
    const snapCtx = snapCanvas.getContext('2d');
    if (snapCtx) {
      snapCtx.drawImage(video, 0, 0, snapW, snapH);
      const cornersPx = crop.corners.map((c) => ({ x: c.x * snapW, y: c.y * snapH }));
      const estW = (dist(cornersPx[0], cornersPx[1]) + dist(cornersPx[3], cornersPx[2])) / 2;
      const estH = (dist(cornersPx[0], cornersPx[3]) + dist(cornersPx[1], cornersPx[2])) / 2;
      const isLandscape = estW > estH * 1.1;
      // Canonical trading card ratio 2.5 : 3.5 (1000 x 1400 or 1400 x 1000)
      const outW = isLandscape ? 1400 : 1000;
      const outH = isLandscape ? 1000 : 1400;
      const warped = warpPerspectiveToCanvas(snapCanvas, cornersPx, outW, outH);
      if (warped) {
        workingCanvas = warped;
        perspectiveCorrected = true;
      }
    }
  }

  // 2) Fallback to bounding crop or full high-res frame
  if (!workingCanvas) {
    const useCrop = (framingMode === 'crop' || framingMode === 'warp') && crop?.found;
    const sx = useCrop ? Math.max(0, Math.floor(crop!.x * vw)) : 0;
    const sy = useCrop ? Math.max(0, Math.floor(crop!.y * vh)) : 0;
    const sw = useCrop ? Math.min(vw - sx, Math.max(120, Math.floor(crop!.w * vw))) : vw;
    const sh = useCrop ? Math.min(vh - sy, Math.max(120, Math.floor(crop!.h * vh))) : vh;

    const scale = Math.min(1, maxDimension / Math.max(sw, sh));
    const dw = Math.round(sw * scale);
    const dh = Math.round(sh * scale);

    workingCanvas = document.createElement('canvas');
    workingCanvas.width = dw;
    workingCanvas.height = dh;
    const ctx = workingCanvas.getContext('2d');
    if (!ctx) throw new Error('Unable to create capture canvas.');
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);
  }

  // 3) Apply optional user rotation
  let finalCanvas = workingCanvas;
  const normRot = ((rotateDeg % 360) + 360) % 360;
  if (normRot !== 0) {
    const swap = normRot === 90 || normRot === 270;
    const rotCanvas = document.createElement('canvas');
    rotCanvas.width = swap ? workingCanvas.height : workingCanvas.width;
    rotCanvas.height = swap ? workingCanvas.width : workingCanvas.height;
    const ctx = rotCanvas.getContext('2d');
    if (ctx) {
      ctx.translate(rotCanvas.width / 2, rotCanvas.height / 2);
      ctx.rotate((normRot * Math.PI) / 180);
      ctx.drawImage(workingCanvas, -workingCanvas.width / 2, -workingCanvas.height / 2);
      finalCanvas = rotCanvas;
    }
  }

  const dataUrl = finalCanvas.toDataURL('image/jpeg', quality);
  const fingerprint = computeDHashFromSource(finalCanvas);
  const fingerprint180 = computeDHashFromSource(finalCanvas, 0, 0, undefined, undefined, true);

  return {
    dataUrl,
    fingerprint,
    fingerprint180,
    perspectiveCorrected,
    width: finalCanvas.width,
    height: finalCanvas.height,
  };
}

/**
 * Loads an uploaded image File into a compressed JPEG data URL + dual dHash fingerprints.
 */
export function processUploadedFile(
  file: File,
  maxDimension = 1600
): Promise<{ dataUrl: string; fingerprint: string; fingerprint180: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Selected file could not be decoded as an image.'));
      img.onload = () => {
        const scale = Math.min(1, maxDimension / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.89);
        const fingerprint = computeDHashFromSource(canvas);
        const fingerprint180 = computeDHashFromSource(canvas, 0, 0, undefined, undefined, true);
        resolve({ dataUrl, fingerprint, fingerprint180 });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function rotateDataUrl(dataUrl: string, deg: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('Failed to load image for rotation.'));
    img.onload = () => {
      const rad = ((deg % 360) * Math.PI) / 180;
      const swap = Math.abs(deg % 180) === 90;
      const canvas = document.createElement('canvas');
      canvas.width = swap ? img.naturalHeight : img.naturalWidth;
      canvas.height = swap ? img.naturalWidth : img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return reject(new Error('Canvas unavailable.'));
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(rad);
      ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
      resolve(canvas.toDataURL('image/jpeg', 0.89));
    };
    img.src = dataUrl;
  });
}
