/**
 * Rotaeno streaming-mode ("Stream Encoding V2") rotation decode and stabilized rendering.
 *
 * With streaming mode on, the game shows a square colour block in each screen corner. Every RGB channel
 * of a block is one bit (off / on). Most significant first:
 *   top-left R G B · top-right R G B · bottom-left R G B · bottom-right R G B  →  0..4095
 * and the device angle is code / 4096 of a turn. Rotating the frame counter-clockwise by that angle
 * makes the picture stand still. (Same reading as the game's official After Effects script; the ring
 * proportions follow python_rotaeno_stabilizer, Apache-2.0.)
 *
 * Everything here is pure: no DOM, no canvas creation — callers hand in pixels or a 2D context.
 */

export interface Crop {
  l: number;
  t: number;
  r: number;
  b: number;
}

/** Where the game picture and its corner blocks are inside the video frame. block 0 = size unknown. */
export interface Detect {
  crop: Crop;
  block: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Reading {
  /** 0..4095 */
  code: number;
  /** Every block is a flat, saturated colour — the code can be trusted. */
  clean: boolean;
  /** Mean colour of each block: top-left, top-right, bottom-left, bottom-right. */
  colors: [number, number, number][];
}

export interface RenderOptions {
  outW: number;
  outH: number;
  /** 1 = the whole frame always fits; larger crops the frame corners. */
  zoom: number;
  /** Continue the judgement ring outside the frame. */
  ring: boolean;
  /** Paint over the corner blocks. */
  hideBlocks: boolean;
  /** Extra quarter turns, for recordings whose "up" is off by 90° steps. */
  turn: number;
}

/** Side of one read-back cell: each block is drawn into a CELL×CELL square, the four side by side. */
export const CELL = 4;
export const NO_CROP: Crop = { l: 0, t: 0, r: 0, b: 0 };

export const angleOf = (code: number) => (code / 4096) * Math.PI * 2;

/** The part of each block that is safe to sample (TL, TR, BL, BR), in frame pixels. */
export function blockRects(w: number, h: number, d: Detect): Rect[] {
  const { l, t, r, b } = d.crop;
  // known size: the middle 40%; unknown: a small patch just inside the corner
  const inset = d.block > 0 ? d.block * 0.3 : 4;
  const size = d.block > 0 ? Math.max(2, d.block * 0.4) : 4;
  const x0 = l + inset;
  const x1 = w - r - inset - size;
  const y0 = t + inset;
  const y1 = h - b - inset - size;
  return [
    { x: x0, y: y0, w: size, h: size },
    { x: x1, y: y0, w: size, h: size },
    { x: x0, y: y1, w: size, h: size },
    { x: x1, y: y1, w: size, h: size },
  ];
}

/** Full rectangle of each block (TL, TR, BL, BR), for outlines and for painting them out. */
export function blockBoxes(w: number, h: number, d: Detect, pad = 0): Rect[] {
  const { l, t, r, b } = d.crop;
  const s = d.block + pad;
  return [
    { x: l, y: t, w: s, h: s },
    { x: w - r - s, y: t, w: s, h: s },
    { x: l, y: h - b - s, w: s, h: s },
    { x: w - r - s, y: h - b - s, w: s, h: s },
  ];
}

const LOW = 96;
const HIGH = 160;
const SPREAD = 64;

/** 12 channel means (4 blocks × RGB) and each block's worst deviation → code. */
export function decodeMeans(means: ArrayLike<number>, spreads: ArrayLike<number>, threshold = 128): Reading {
  let code = 0;
  let clean = true;
  const colors: [number, number, number][] = [];
  for (let blk = 0; blk < 4; blk++) {
    colors.push([means[blk * 3], means[blk * 3 + 1], means[blk * 3 + 2]]);
    if (spreads[blk] > SPREAD) clean = false;
    for (let ch = 0; ch < 3; ch++) {
      const v = means[blk * 3 + ch];
      code = code * 2 + (v >= threshold ? 1 : 0);
      if (v > LOW && v < HIGH) clean = false;
    }
  }
  return { code, clean, colors };
}

/** Decode from the RGBA pixels of a (4·CELL)×CELL canvas holding the four blocks left to right. */
export function decodeCells(data: ArrayLike<number>, threshold = 128): Reading {
  const means = new Float64Array(12);
  const spreads = new Float64Array(4);
  const n = CELL * CELL;
  for (let blk = 0; blk < 4; blk++) {
    for (let y = 0; y < CELL; y++)
      for (let x = 0; x < CELL; x++) {
        const p = (y * CELL * 4 + blk * CELL + x) * 4;
        for (let ch = 0; ch < 3; ch++) means[blk * 3 + ch] += data[p + ch];
      }
    for (let ch = 0; ch < 3; ch++) means[blk * 3 + ch] /= n;
    for (let y = 0; y < CELL; y++)
      for (let x = 0; x < CELL; x++) {
        const p = (y * CELL * 4 + blk * CELL + x) * 4;
        for (let ch = 0; ch < 3; ch++) spreads[blk] = Math.max(spreads[blk], Math.abs(data[p + ch] - means[blk * 3 + ch]));
      }
  }
  return decodeMeans(means, spreads, threshold);
}

/** Reads one pixel as [r, g, b], or null outside what the caller kept. */
export type PixelAt = (x: number, y: number) => readonly [number, number, number] | null;

/** Decode straight from pixels (used by auto-detection and tests). */
export function decodePixels(px: PixelAt, w: number, h: number, d: Detect, threshold = 128): Reading | null {
  const means = new Float64Array(12);
  const spreads = new Float64Array(4);
  const rects = blockRects(w, h, d);
  for (let blk = 0; blk < 4; blk++) {
    const r = rects[blk];
    const pts: (readonly [number, number, number])[] = [];
    for (let j = 0; j < 4; j++)
      for (let i = 0; i < 4; i++) {
        const p = px(Math.round(r.x + ((i + 0.5) * r.w) / 4), Math.round(r.y + ((j + 0.5) * r.h) / 4));
        if (!p) return null;
        pts.push(p);
      }
    for (let ch = 0; ch < 3; ch++) means[blk * 3 + ch] = pts.reduce((s, p) => s + p[ch], 0) / pts.length;
    for (const p of pts) for (let ch = 0; ch < 3; ch++) spreads[blk] = Math.max(spreads[blk], Math.abs(p[ch] - means[blk * 3 + ch]));
  }
  return decodeMeans(means, spreads, threshold);
}

// ── auto-detection ─────────────────────────────────────────────────────────

export interface EdgeAcc {
  w: number;
  h: number;
  /** Brightest channel seen in each row / column over every sampled frame. */
  row: Uint8Array;
  col: Uint8Array;
}

/** Fold one full RGBA frame into the per-row / per-column brightness maxima. */
export function accumulateEdges(data: ArrayLike<number>, w: number, h: number, acc?: EdgeAcc): EdgeAcc {
  const a = acc && acc.w === w && acc.h === h ? acc : { w, h, row: new Uint8Array(h), col: new Uint8Array(w) };
  for (let y = 0; y < h; y++) {
    let rowMax = a.row[y];
    let p = y * w * 4;
    for (let x = 0; x < w; x++, p += 4) {
      const v = Math.max(data[p], data[p + 1], data[p + 2]);
      if (v > rowMax) rowMax = v;
      if (v > a.col[x]) a.col[x] = v;
    }
    a.row[y] = rowMax;
  }
  return a;
}

/** Black bars around the picture. A bar wider than 40% of the frame is treated as "no bars found". */
export function cropFromEdges(a: EdgeAcc, dark = 28): Crop {
  const first = (arr: Uint8Array) => {
    let i = 0;
    while (i < arr.length && arr[i] <= dark) i++;
    return i;
  };
  const last = (arr: Uint8Array) => {
    let i = 0;
    while (i < arr.length && arr[arr.length - 1 - i] <= dark) i++;
    return i;
  };
  const c = { l: first(a.col), t: first(a.row), r: last(a.col), b: last(a.row) };
  if (c.l + c.r > a.w * 0.4) c.l = c.r = 0;
  if (c.t + c.b > a.h * 0.4) c.t = c.b = 0;
  return c;
}

const isPure = (c: readonly number[]) => c.every((v) => v < 72 || v > 183) && c.some((v) => v > 183);
const near = (a: readonly number[], b: readonly number[]) => Math.abs(a[0] - b[0]) < 70 && Math.abs(a[1] - b[1]) < 70 && Math.abs(a[2] - b[2]) < 70;

/**
 * Block-size candidates from one frame: for each corner whose block is lit, how far the same colour
 * runs along both edges. Only near-square runs count (a longer run means the background matched).
 */
export function measureBlocks(px: PixelAt, w: number, h: number, crop: Crop): number[] {
  const fh = h - crop.t - crop.b;
  const fw = w - crop.l - crop.r;
  const inset = Math.min(12, Math.max(3, Math.round(fh * 0.006)));
  const maxLen = Math.floor(Math.min(fw, fh) * 0.2);
  const out: number[] = [];
  const corners: [number, number, number, number][] = [
    [crop.l, crop.t, 1, 1],
    [w - crop.r - 1, crop.t, -1, 1],
    [crop.l, h - crop.b - 1, 1, -1],
    [w - crop.r - 1, h - crop.b - 1, -1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    const c = px(cx + dx * inset, cy + dy * inset);
    if (!c || !isPure(c)) continue;
    let run = inset;
    for (;;) {
      const p = px(cx + dx * run, cy + dy * inset);
      if (!p || !near(p, c) || run > maxLen) break;
      run++;
    }
    let rise = inset;
    for (;;) {
      const p = px(cx + dx * inset, cy + dy * rise);
      if (!p || !near(p, c) || rise > maxLen) break;
      rise++;
    }
    if (run > maxLen || rise > maxLen) continue;
    if (Math.abs(run - rise) <= Math.max(3, 0.15 * Math.max(run, rise))) out.push(Math.min(run, rise));
  }
  return out;
}

/** Median of the candidates; 0 when there are too few to trust. */
export function pickBlock(cands: number[]): number {
  if (cands.length < 3) return 0;
  const s = [...cands].sort((a, b) => a - b);
  return s[s.length >> 1];
}

// ── rendering ──────────────────────────────────────────────────────────────

/** Minimal 2D context surface used here (works for canvas and OffscreenCanvas contexts). */
export interface Ctx2D {
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  rotate(a: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  arc(x: number, y: number, r: number, a0: number, a1: number): void;
  stroke(): void;
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
}

/** Draws a source region into the context: (sx, sy, sw, sh, dx, dy, dw, dh). */
export type Blit = (sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number) => void;

/** Even output size for a preset height; square or 16:9. */
export function outputSize(size: number, wide: boolean): { outW: number; outH: number } {
  const even = (v: number) => Math.round(v / 2) * 2;
  return { outW: wide ? even((size * 16) / 9) : even(size), outH: even(size) };
}

/** Judgement-ring radius and stroke width in source pixels (proportions from python_rotaeno_stabilizer). */
export function ringOf(fw: number, fh: number): { radius: number; width: number } {
  const real = fw / fh >= 1.7763157895 ? fh : fw / 1.7763157895;
  return { radius: (1.5574 * real) / 2, width: Math.max(1, (3 / 328) * real - 46 / 41) };
}

/**
 * Paint one stabilized frame: black background, optional ring, then the cropped frame rotated
 * counter-clockwise by the decoded angle around the output centre.
 */
export function drawStabilized(ctx: Ctx2D, blit: Blit, srcW: number, srcH: number, d: Detect, code: number, o: RenderOptions) {
  const fw = srcW - d.crop.l - d.crop.r;
  const fh = srcH - d.crop.t - d.crop.b;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, o.outW, o.outH);
  const s = (Math.min(o.outW, o.outH) / Math.hypot(fw, fh)) * o.zoom;
  ctx.translate(o.outW / 2, o.outH / 2);
  ctx.scale(s, s);
  ctx.rotate(-(angleOf(code) + (o.turn * Math.PI) / 2));
  if (o.ring) {
    const ring = ringOf(fw, fh);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = ring.width;
    ctx.beginPath();
    ctx.arc(0, 0, ring.radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  blit(d.crop.l, d.crop.t, fw, fh, -fw / 2, -fh / 2, fw, fh);
  if (o.hideBlocks && d.block > 0) {
    ctx.fillStyle = "#000";
    const b = d.block + 2;
    ctx.fillRect(-fw / 2 - 1, -fh / 2 - 1, b, b);
    ctx.fillRect(fw / 2 - b + 1, -fh / 2 - 1, b, b);
    ctx.fillRect(-fw / 2 - 1, fh / 2 - b + 1, b, b);
    ctx.fillRect(fw / 2 - b + 1, fh / 2 - b + 1, b, b);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
