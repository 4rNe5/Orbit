import { describe, expect, it } from "vitest";
import {
  CELL,
  accumulateEdges,
  angleOf,
  blockRects,
  cropFromEdges,
  decodeCells,
  decodePixels,
  drawStabilized,
  measureBlocks,
  outputSize,
  pickBlock,
  ringOf,
  type Ctx2D,
  type Detect,
  type PixelAt,
} from "../src/lib/stabilizer/core";

/** Corner colours for a code: 3 bits per block, R is the high bit; blocks TL, TR, BL, BR. */
function colorsOf(code: number): [number, number, number][] {
  return [0, 1, 2, 3].map((blk) => {
    const bits = (code >> (9 - blk * 3)) & 7;
    return [bits & 4 ? 255 : 0, bits & 2 ? 255 : 0, bits & 1 ? 255 : 0];
  });
}

/** A synthetic recording frame: black bars, mid-grey game picture, a colour block in each corner. */
function frame(w: number, h: number, crop: Detect["crop"], block: number, code: number, noise = 0) {
  const data = new Uint8ClampedArray(w * h * 4);
  const cols = colorsOf(code);
  let seed = code + 1;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5) * 2 * noise;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const inside = x >= crop.l && x < w - crop.r && y >= crop.t && y < h - crop.b;
      let c: number[] = [0, 0, 0];
      if (inside) {
        const left = x < crop.l + block;
        const right = x >= w - crop.r - block;
        const top = y < crop.t + block;
        const bottom = y >= h - crop.b - block;
        if (top && left) c = cols[0];
        else if (top && right) c = cols[1];
        else if (bottom && left) c = cols[2];
        else if (bottom && right) c = cols[3];
        else c = [90 + ((x * 7 + y * 3) % 40), 110, 120];
      }
      data[p] = c[0] + rnd();
      data[p + 1] = c[1] + rnd();
      data[p + 2] = c[2] + rnd();
      data[p + 3] = 255;
    }
  const px: PixelAt = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? null : [data[(y * w + x) * 4], data[(y * w + x) * 4 + 1], data[(y * w + x) * 4 + 2]]);
  return { data, px };
}

describe("rotation code", () => {
  it("matches the reference bit order (TL·TR·BL·BR, each R G B, high bit first)", () => {
    // python_rotaeno_stabilizer: TL r·2048 g·1024 b·512, TR 256 128 64, BL 32 16 8, BR 4 2 1
    const cells = (cols: number[][]) => {
      const d = new Uint8ClampedArray(CELL * 4 * CELL * 4);
      for (let blk = 0; blk < 4; blk++)
        for (let y = 0; y < CELL; y++)
          for (let x = 0; x < CELL; x++) {
            const p = (y * CELL * 4 + blk * CELL + x) * 4;
            d.set([...cols[blk], 255], p);
          }
      return d;
    };
    expect(decodeCells(cells([[255, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]])).code).toBe(2048);
    expect(decodeCells(cells([[0, 0, 255], [0, 0, 0], [0, 0, 0], [0, 0, 0]])).code).toBe(512);
    expect(decodeCells(cells([[0, 0, 0], [0, 255, 0], [0, 0, 0], [0, 0, 0]])).code).toBe(128);
    expect(decodeCells(cells([[0, 0, 0], [0, 0, 0], [255, 0, 0], [0, 0, 0]])).code).toBe(32);
    expect(decodeCells(cells([[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 255]])).code).toBe(1);
    expect(decodeCells(cells([[255, 255, 255], [255, 255, 255], [255, 255, 255], [255, 255, 255]])).code).toBe(4095);
    for (const code of [0, 1, 777, 2048, 3333, 4095]) {
      const r = decodeCells(cells(colorsOf(code)));
      expect(r.code).toBe(code);
      expect(r.clean).toBe(true);
    }
    expect(angleOf(1024)).toBeCloseTo(Math.PI / 2);
  });

  it("flags washed-out or mixed blocks as unreliable", () => {
    const d = new Uint8ClampedArray(CELL * 4 * CELL * 4).fill(128);
    expect(decodeCells(d).clean).toBe(false);
    // one block half white, half black (a frame caught mid-change)
    const mixed = new Uint8ClampedArray(CELL * 4 * CELL * 4);
    for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL / 2; x++) mixed.set([255, 255, 255, 255], (y * CELL * 4 + x) * 4);
    expect(decodeCells(mixed).clean).toBe(false);
  });
});

describe("auto-detection", () => {
  const W = 640;
  const H = 360;

  it("finds black bars and the block size, then decodes through them", () => {
    const crop = { l: 0, t: 24, r: 0, b: 24 };
    const codes = [1234, 4000, 77, 2925, 3510, 819, 2047, 3072];
    let acc;
    const cands: number[] = [];
    const frames = codes.map((c) => frame(W, H, crop, 22, c, 6));
    for (const f of frames) acc = accumulateEdges(f.data, W, H, acc);
    const found = cropFromEdges(acc!);
    expect(found).toEqual(crop);
    for (const f of frames) cands.push(...measureBlocks(f.px, W, H, found));
    const block = pickBlock(cands);
    expect(Math.abs(block - 22)).toBeLessThanOrEqual(1);
    frames.forEach((f, i) => {
      const r = decodePixels(f.px, W, H, { crop: found, block })!;
      expect(r.clean).toBe(true);
      expect(r.code).toBe(codes[i]);
    });
  });

  it("works without bars and falls back to a corner patch when the size is unknown", () => {
    const crop = { l: 0, t: 0, r: 0, b: 0 };
    const f = frame(W, H, crop, 18, 2730, 4);
    expect(cropFromEdges(accumulateEdges(f.data, W, H))).toEqual(crop);
    expect(Math.abs(pickBlock(measureBlocks(f.px, W, H, crop)) - 18)).toBeLessThanOrEqual(1);
    expect(pickBlock([18, 19])).toBe(0); // two measurements are too little evidence
    expect(decodePixels(f.px, W, H, { crop, block: 0 })!.code).toBe(2730);
  });

  it("ignores a frame that is dark all over instead of cropping it away", () => {
    const data = new Uint8ClampedArray(W * H * 4);
    expect(cropFromEdges(accumulateEdges(data, W, H))).toEqual({ l: 0, t: 0, r: 0, b: 0 });
  });

  it("samples inside the blocks", () => {
    const d = { crop: { l: 10, t: 20, r: 30, b: 40 }, block: 20 };
    const [tl, tr, bl, br] = blockRects(W, H, d);
    for (const r of [tl, tr, bl, br]) expect(r.w).toBeLessThan(d.block);
    expect(tl.x).toBeGreaterThan(10);
    expect(tr.x + tr.w).toBeLessThan(W - 30);
    expect(bl.y + bl.h).toBeLessThan(H - 40);
    expect(br.x).toBeGreaterThan(W - 30 - 20);
  });
});

describe("rendering", () => {
  it("rotates counter-clockwise by the code and scales the frame diagonal to the output", () => {
    const calls: [string, ...number[]][] = [];
    const ctx: Ctx2D = {
      setTransform: (...a) => void calls.push(["setTransform", ...a]),
      translate: (...a) => void calls.push(["translate", ...a]),
      scale: (...a) => void calls.push(["scale", ...a]),
      rotate: (a) => void calls.push(["rotate", a]),
      fillRect: (...a) => void calls.push(["fillRect", ...a]),
      beginPath: () => {},
      arc: (...a) => void calls.push(["arc", ...a]),
      stroke: () => {},
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 0,
    };
    const blits: number[][] = [];
    drawStabilized(ctx, (...a) => void blits.push(a), 1920, 1080, { crop: { l: 0, t: 0, r: 0, b: 0 }, block: 40 }, 1024, {
      outW: 1080,
      outH: 1080,
      zoom: 1,
      ring: true,
      hideBlocks: true,
      turn: 0,
    });
    const find = (n: string) => calls.find((c) => c[0] === n)!;
    expect(find("translate").slice(1)).toEqual([540, 540]);
    expect(find("scale")[1]).toBeCloseTo(1080 / Math.hypot(1920, 1080));
    expect(find("rotate")[1]).toBeCloseTo(-Math.PI / 2); // canvas angles are clockwise, so negative = counter-clockwise
    expect(blits[0]).toEqual([0, 0, 1920, 1080, -960, -540, 1920, 1080]);
    expect(find("arc")[3]).toBeCloseTo(ringOf(1920, 1080).radius);
    // four blocks painted out after the background fill
    expect(calls.filter((c) => c[0] === "fillRect")).toHaveLength(5);
  });

  it("gives even output sizes", () => {
    expect(outputSize(1080, false)).toEqual({ outW: 1080, outH: 1080 });
    expect(outputSize(1080, true)).toEqual({ outW: 1920, outH: 1080 });
    expect(outputSize(720, true)).toEqual({ outW: 1280, outH: 720 });
  });
});
