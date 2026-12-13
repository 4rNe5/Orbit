/**
 * Stabilizer worker: decodes the picked video, rotates every frame by the angle read from the corner
 * blocks and encodes the result — all inside this worker, nothing leaves the device.
 *
 * Durability: the output is produced in SEGMENT_SECONDS-long pieces, each a small fragmented MP4 in the
 * origin private file system. A segment counts once it is finalized and recorded in the job file, so a
 * killed tab loses at most the segment in progress; the next run continues at `job.next`. When every
 * segment exists they are joined (packets copied, no re-encode) with the original audio into output.mp4.
 */
import {
  ALL_FORMATS,
  BlobSource,
  CanvasSource,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
  StreamTarget,
  VideoSampleSink,
  getFirstEncodableVideoCodec,
  type AudioCodec,
  type EncodedPacket,
  type InputAudioTrack,
  type InputVideoTrack,
  type StreamTargetChunk,
} from "mediabunny";
import {
  CELL,
  NO_CROP,
  accumulateEdges,
  blockRects,
  cropFromEdges,
  decodeCells,
  decodePixels,
  drawStabilized,
  measureBlocks,
  outputSize,
  pickBlock,
  type Detect,
  type EdgeAcc,
  type PixelAt,
} from "./core";
import {
  JOB_DIR,
  OUTPUT_FILE,
  SEGMENT_SECONDS,
  fingerprint,
  sameSource,
  type AnalyzeResult,
  type ErrorCode,
  type Job,
  type Reply,
  type Request,
  type Settings,
  type SourceInfo,
  type VideoCodecName,
  type WorkerEvent,
} from "./types";

// lib.dom has no worker-only types; declare the little that is used.
interface SyncAccessHandle {
  write(data: BufferSource, options?: { at?: number }): number;
  truncate(size: number): void;
  flush(): void;
  close(): void;
}
type SyncFileHandle = FileSystemFileHandle & { createSyncAccessHandle(): Promise<SyncAccessHandle> };
const scope = self as unknown as { postMessage(m: unknown, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<Request>) => void) | null };

class StabError extends Error {
  constructor(
    message: string,
    public code?: ErrorCode,
  ) {
    super(message);
  }
}

const emit = (e: WorkerEvent) => scope.postMessage(e);
const segName = (i: number) => `seg-${String(i).padStart(5, "0")}.mp4`;
const CODECS: VideoCodecName[] = ["avc", "hevc", "vp9", "av1"];

// ── opened source ──────────────────────────────────────────────────────────

let file: File | null = null;
let input: Input | null = null;
let vtrack: InputVideoTrack | null = null;
let atrack: InputAudioTrack | null = null;
let sink: VideoSampleSink | null = null;
let info: SourceInfo | null = null;
let busy = false;
let stopFlag = false;

async function open(f: File): Promise<SourceInfo> {
  input?.dispose();
  file = f;
  input = new Input({ formats: ALL_FORMATS, source: new BlobSource(f) });
  vtrack = await input.getPrimaryVideoTrack();
  if (!vtrack) throw new StabError("no video track", "no-video");
  atrack = await input.getPrimaryAudioTrack();
  sink = new VideoSampleSink(vtrack);
  const [width, height, start, duration, stats, codec, canDecode] = await Promise.all([
    vtrack.getDisplayWidth(),
    vtrack.getDisplayHeight(),
    vtrack.getFirstTimestamp(),
    vtrack.computeDuration(),
    vtrack.computePacketStats(240),
    vtrack.getCodec(),
    vtrack.canDecode(),
  ]);
  const audioCodec = atrack ? await atrack.getCodec() : null;
  const audioCopy = !!audioCodec && new Mp4OutputFormat().getSupportedCodecs().includes(audioCodec);
  info = {
    ...fingerprint(f),
    width,
    height,
    start: Math.max(0, start),
    end: duration,
    fps: stats.averagePacketRate || 30,
    codec,
    canDecode,
    audioCodec,
    audioCopy,
  };
  return info;
}

function need() {
  if (!file || !input || !vtrack || !sink || !info) throw new StabError("no file open");
  return { file, input, vtrack, sink, info };
}

/** One frame as an ImageBitmap in display orientation (for the preview). */
async function frameAt(time: number): Promise<ImageBitmap | null> {
  const { sink, info } = need();
  const sample = await sink.getSample(Math.max(info.start, time));
  if (!sample) return null;
  try {
    const c = new OffscreenCanvas(info.width, info.height);
    sample.draw(c.getContext("2d")!, 0, 0, info.width, info.height);
    return c.transferToImageBitmap();
  } finally {
    sample.close();
  }
}

// ── auto-detection ─────────────────────────────────────────────────────────

/** The four corner regions of one sampled frame, kept so block size can be measured after the crop is known. */
interface Corners {
  q: number;
  /** TL, TR, BL, BR — each q×q RGBA. */
  data: Uint8ClampedArray[];
}

function cornerPixels(c: Corners, w: number, h: number): PixelAt {
  const { q } = c;
  return (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return null;
    const right = x >= w - q;
    const bottom = y >= h - q;
    if ((!right && x >= q) || (!bottom && y >= q)) return null;
    const d = c.data[(bottom ? 2 : 0) + (right ? 1 : 0)];
    const p = ((bottom ? y - (h - q) : y) * q + (right ? x - (w - q) : x)) * 4;
    return [d[p], d[p + 1], d[p + 2]];
  };
}

async function analyze(): Promise<AnalyzeResult> {
  const { sink, info } = need();
  const { width: w, height: h } = info;
  const N = 12;
  const span = info.end - info.start;
  const times = Array.from({ length: N }, (_, i) => info.start + (span * (i + 0.5)) / N);
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const q = Math.floor(Math.min(w, h) * 0.3);
  let edges: EdgeAcc | undefined;
  const kept: Corners[] = [];
  for await (const sample of sink.samplesAtTimestamps(times)) {
    if (!sample) continue;
    try {
      sample.draw(ctx, 0, 0, w, h);
    } finally {
      sample.close();
    }
    edges = accumulateEdges(ctx.getImageData(0, 0, w, h).data, w, h, edges);
    kept.push({
      q,
      data: [
        ctx.getImageData(0, 0, q, q).data,
        ctx.getImageData(w - q, 0, q, q).data,
        ctx.getImageData(0, h - q, q, q).data,
        ctx.getImageData(w - q, h - q, q, q).data,
      ],
    });
  }
  const crop = edges ? cropFromEdges(edges) : NO_CROP;
  const block = pickBlock(kept.flatMap((c) => measureBlocks(cornerPixels(c, w, h), w, h, crop)));
  const detect: Detect = { crop, block };
  const clean = kept.filter((c) => decodePixels(cornerPixels(c, w, h), w, h, detect)?.clean).length;
  return { detect, frames: kept.length, clean };
}

// ── job file ───────────────────────────────────────────────────────────────

async function jobDir() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(JOB_DIR, { create: true });
}

async function readJob(): Promise<Job | null> {
  const dir = await jobDir();
  let best: Job | null = null;
  for (const name of ["job-a.json", "job-b.json"]) {
    try {
      const j = JSON.parse(await (await (await dir.getFileHandle(name)).getFile()).text()) as Job;
      if (j?.v === 1 && (!best || j.rev > best.rev)) best = j;
    } catch {
      /* missing or half-written copy */
    }
  }
  return best;
}

/** Two copies written alternately, so a kill in the middle of a save always leaves the previous one. */
async function writeJob(job: Job) {
  job.rev++;
  job.updatedAt = Date.now();
  const dir = await jobDir();
  const handle = (await dir.getFileHandle(job.rev % 2 ? "job-a.json" : "job-b.json", { create: true })) as SyncFileHandle;
  const access = await handle.createSyncAccessHandle();
  try {
    access.truncate(0);
    access.write(new TextEncoder().encode(JSON.stringify(job)), { at: 0 });
    access.flush();
  } finally {
    access.close();
  }
}

async function removeAll() {
  const root = await navigator.storage.getDirectory();
  await root.removeEntry(JOB_DIR, { recursive: true }).catch(() => {});
}

async function fileTarget(dir: FileSystemDirectoryHandle, name: string) {
  const handle = (await dir.getFileHandle(name, { create: true })) as SyncFileHandle;
  const access = await handle.createSyncAccessHandle();
  access.truncate(0);
  const state = { bytes: 0, open: true };
  const close = () => {
    if (!state.open) return;
    state.open = false;
    access.flush();
    access.close();
  };
  const writable = new WritableStream<StreamTargetChunk>({
    write(chunk) {
      access.write(chunk.data, { at: chunk.position });
      state.bytes = Math.max(state.bytes, chunk.position + chunk.data.byteLength);
    },
    close,
    abort: close,
  });
  return { target: new StreamTarget(writable), state, close };
}

// ── encode ─────────────────────────────────────────────────────────────────

interface OpenSegment {
  i: number;
  frames: number;
  output: Output;
  source: CanvasSource;
  file: Awaited<ReturnType<typeof fileTarget>>;
}

async function encode(job: Job) {
  const { sink, info } = need();
  const s = job.settings;
  const dir = await jobDir();
  const { outW, outH } = outputSize(s.size, s.wide);
  const out = new OffscreenCanvas(outW, outH);
  const octx = out.getContext("2d", { alpha: false })!;
  octx.imageSmoothingQuality = "high";
  const read = new OffscreenCanvas(CELL * 4, CELL);
  const rctx = read.getContext("2d", { willReadFrequently: true })!;
  const rects = blockRects(info.width, info.height, s.detect);
  const render = { outW, outH, zoom: s.zoom, ring: s.ring, hideBlocks: s.hideBlocks, turn: s.turn };
  const span = s.trimEnd - s.trimStart;

  let seg: OpenSegment | null = null;
  let code = job.lastCode;
  let frames = job.segs.reduce((n, x) => n + x.frames, 0);
  const startedAt = performance.now();
  const startedFrames = frames;
  let lastReport = 0;

  const openSegment = async (i: number): Promise<OpenSegment> => {
    const file = await fileTarget(dir, segName(i));
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "fragmented" }), target: file.target });
    const source = new CanvasSource(out, { codec: job.codec, quality: new Quality(s.quality), keyFrameInterval: 2 });
    output.addVideoTrack(source);
    await output.start();
    return { i, frames: 0, output, source, file };
  };
  const closeSegment = async (g: OpenSegment) => {
    await g.output.finalize();
    g.file.close();
    job.segs = [...job.segs.filter((x) => x.i !== g.i), { i: g.i, frames: g.frames, bytes: g.file.state.bytes }];
    job.next = g.i + 1;
    job.lastCode = code;
    await writeJob(job);
  };
  const abandon = async (g: OpenSegment) => {
    await g.output.cancel().catch(() => {});
    g.file.close();
    await dir.removeEntry(segName(g.i)).catch(() => {});
  };

  try {
    const from = s.trimStart + job.next * job.segLen;
    for await (const sample of sink.samples(from, s.trimEnd)) {
      try {
        if (stopFlag) break;
        const rel = sample.timestamp - s.trimStart;
        const i = Math.floor(rel / job.segLen + 1e-6);
        // the decoder may hand over the frame that is on screen at `from`; it belongs to a finished segment
        if (i < job.next || rel < -1e-6) continue;
        if (seg && seg.i !== i) {
          await closeSegment(seg);
          seg = null;
        }
        seg ??= await openSegment(i);

        rects.forEach((r, k) => sample.draw(rctx, r.x, r.y, r.w, r.h, k * CELL, 0, CELL, CELL));
        const reading = decodeCells(rctx.getImageData(0, 0, CELL * 4, CELL).data);
        if (reading.clean) code = reading.code;
        drawStabilized(octx, (...a) => sample.draw(octx, ...a), info.width, info.height, s.detect, code, render);
        await seg.source.add(Math.max(0, rel - i * job.segLen), sample.duration > 0 ? sample.duration : 1 / info.fps);
        seg.frames++;
        frames++;

        const now = performance.now();
        if (now - lastReport > 200) {
          lastReport = now;
          emit({ event: "progress", phase: "encode", ratio: Math.min(1, rel / span), frames, fps: ((frames - startedFrames) * 1000) / (now - startedAt) });
        }
      } finally {
        sample.close();
      }
    }
  } catch (e) {
    if (seg) await abandon(seg);
    throw new StabError(e instanceof Error ? e.message : String(e), "encode");
  }

  if (stopFlag) {
    if (seg) await abandon(seg);
    return false;
  }
  if (seg) await closeSegment(seg);
  job.next = job.count;
  await writeJob(job);
  return true;
}

// ── merge ──────────────────────────────────────────────────────────────────

const sameBytes = (a?: AllowSharedBufferSource | null, b?: AllowSharedBufferSource | null) => {
  if (!a || !b) return !a && !b;
  const x = ArrayBuffer.isView(a) ? new Uint8Array(a.buffer, a.byteOffset, a.byteLength) : new Uint8Array(a);
  const y = ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : new Uint8Array(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

/** Join the finished segments and the matching stretch of the original audio into output.mp4. */
async function merge(job: Job, partial: boolean) {
  const { info } = need();
  const s = job.settings;
  const dir = await jobDir();
  const segs = [...job.segs].sort((a, b) => a.i - b.i);
  if (!segs.length) throw new StabError("nothing encoded yet", "encode");
  const videoPackets = segs.reduce((n, x) => n + x.frames, 0);
  const endRel = partial ? Math.min(s.trimEnd - s.trimStart, job.next * job.segLen) : s.trimEnd - s.trimStart;

  // audio: copy the packets that fall inside the trimmed range
  const audioCodec = atrack && info.audioCopy ? ((await atrack.getCodec()) as AudioCodec) : null;
  const audioSink = audioCodec && atrack ? new EncodedPacketSink(atrack) : null;
  let audioCount = 0;
  if (audioSink) {
    const first = (await audioSink.getPacket(s.trimStart, { metadataOnly: true })) ?? (await audioSink.getFirstPacket({ metadataOnly: true }));
    if (first) for await (const p of audioSink.packets(first, undefined, { metadataOnly: true })) {
      if (p.timestamp >= s.trimStart + endRel) break;
      if (p.timestamp >= s.trimStart - 1e-6) audioCount++;
    }
  }

  const build = async (fastStart: "reserve" | false) => {
    const file = await fileTarget(dir, OUTPUT_FILE);
    const output = new Output({ format: new Mp4OutputFormat({ fastStart }), target: file.target });
    const video = new EncodedVideoPacketSource(job.codec);
    output.addVideoTrack(video, fastStart ? { maximumPacketCount: videoPackets + 8 } : undefined);
    const audio = audioSink && audioCodec && audioCount ? new EncodedAudioPacketSource(audioCodec) : null;
    if (audio) output.addAudioTrack(audio, fastStart ? { maximumPacketCount: Math.ceil(audioCount * 1.34) + 64 } : undefined);
    try {
      await output.start();

      let audioIter: AsyncGenerator<EncodedPacket, void, unknown> | null = null;
      let pending: EncodedPacket | null = null;
      let audioFirst = true;
      if (audio && audioSink && atrack) {
        const first = (await audioSink.getPacket(s.trimStart)) ?? (await audioSink.getFirstPacket());
        if (first) audioIter = audioSink.packets(first);
      }
      const audioConfig = audio && atrack ? await atrack.getDecoderConfig() : null;
      /** Feed audio packets up to `until` (seconds from the trim start) so the tracks stay interleaved. */
      const pumpAudio = async (until: number) => {
        if (!audio || !audioIter) return;
        for (;;) {
          if (!pending) {
            const n = await audioIter.next();
            if (n.done) {
              audioIter = null;
              return;
            }
            pending = n.value;
          }
          const rel: number = pending.timestamp - s.trimStart;
          if (rel >= endRel) {
            audioIter = null;
            return;
          }
          if (rel > until) return;
          if (rel >= -1e-6) {
            await audio.add(pending.clone({ timestamp: Math.max(0, rel) }), audioFirst && audioConfig ? { decoderConfig: audioConfig } : undefined);
            audioFirst = false;
          }
          pending = null;
        }
      };

      let firstDescription: AllowSharedBufferSource | null | undefined;
      let done = 0;
      for (const g of segs) {
        const segInput = new Input({ formats: ALL_FORMATS, source: new BlobSource(await (await dir.getFileHandle(segName(g.i))).getFile()) });
        try {
          const track = await segInput.getPrimaryVideoTrack();
          if (!track) throw new StabError(`segment ${g.i} is unreadable`, "storage");
          const config = await track.getDecoderConfig();
          if (!config) throw new StabError(`segment ${g.i} has no decoder config`, "storage");
          if (firstDescription === undefined) firstDescription = config.description ?? null;
          else if (!sameBytes(firstDescription, config.description ?? null)) throw new StabError("segments were encoded with different encoder settings", "mismatch");
          let first = g === segs[0];
          for await (const p of new EncodedPacketSink(track).packets()) {
            const ts = p.timestamp + g.i * job.segLen;
            await pumpAudio(ts);
            await video.add(p.clone({ timestamp: ts }), first ? { decoderConfig: config } : undefined);
            first = false;
            if (++done % 120 === 0) emit({ event: "progress", phase: "merge", ratio: done / videoPackets, frames: done, fps: 0 });
          }
        } finally {
          segInput.dispose();
        }
      }
      await pumpAudio(Infinity);
      await output.finalize();
      file.close();
      return file.state.bytes;
    } catch (e) {
      await output.cancel().catch(() => {});
      file.close();
      throw e;
    }
  };

  let bytes: number;
  try {
    bytes = await build("reserve");
  } catch (e) {
    if (e instanceof StabError) throw e;
    // "reserve" needs exact packet bounds; fall back to metadata at the end of the file
    bytes = await build(false);
  }

  const base = job.source.name.replace(/\.[^.]+$/, "");
  job.output = { name: `${base}_stabilized.mp4`, bytes, partial, seconds: endRel };
  if (!partial) {
    job.state = "done";
    for (const g of segs) await dir.removeEntry(segName(g.i)).catch(() => {});
    job.segs = [];
  }
  await writeJob(job);
}

// ── commands ───────────────────────────────────────────────────────────────

async function start(settings: Settings, resume: boolean) {
  const { file, info } = need();
  const { outW, outH } = outputSize(settings.size, settings.wide);
  let job = resume ? await readJob() : null;
  if (job && (!sameSource(job.source, file) || job.state === "done")) job = null;
  if (!job) {
    const codec = (await getFirstEncodableVideoCodec(CODECS, { width: outW, height: outH, quality: new Quality(settings.quality) })) as VideoCodecName | null;
    if (!codec) throw new StabError("no usable video encoder", "unsupported");
    await removeAll();
    job = {
      v: 1,
      rev: 0,
      source: fingerprint(file),
      info,
      settings,
      codec,
      segLen: SEGMENT_SECONDS,
      count: Math.max(1, Math.ceil((settings.trimEnd - settings.trimStart) / SEGMENT_SECONDS - 1e-6)),
      next: 0,
      segs: [],
      lastCode: 0,
      state: "running",
      updatedAt: 0,
    };
  }
  job.state = "running";
  delete job.output;
  await (await jobDir()).removeEntry(OUTPUT_FILE).catch(() => {});
  await writeJob(job);
  try {
    void navigator.storage.persist?.();
  } catch {
    /* optional */
  }

  stopFlag = false;
  busy = true;
  const current = job;
  // runs past the reply: progress and the outcome arrive as events
  void (async () => {
    try {
      const finished = await encode(current);
      if (!finished) {
        current.state = "paused";
        await writeJob(current);
        emit({ event: "stopped", job: current });
        return;
      }
      emit({ event: "progress", phase: "merge", ratio: 0, frames: 0, fps: 0 });
      await merge(current, false);
      emit({ event: "done", job: current });
    } catch (e) {
      current.state = "paused";
      await writeJob(current).catch(() => {});
      emit({ event: "failed", error: e instanceof Error ? e.message : String(e), code: e instanceof StabError ? e.code : undefined, job: current });
    } finally {
      busy = false;
    }
  })();
}

/** Save what is finished so far as a playable file; the job stays resumable. */
async function finish() {
  const job = await readJob();
  if (!job) throw new StabError("no job");
  busy = true;
  try {
    await merge(job, true);
    return job;
  } finally {
    busy = false;
  }
}

scope.onmessage = async (e) => {
  const m = e.data;
  const reply = (r: Reply, transfer?: Transferable[]) => scope.postMessage(r, transfer);
  try {
    if (busy && m.type !== "stop") throw new StabError("busy");
    switch (m.type) {
      case "open":
        return reply({ id: m.id, ok: true, result: await open(m.file) });
      case "frame": {
        const bitmap = await frameAt(m.time);
        return reply({ id: m.id, ok: true, result: bitmap }, bitmap ? [bitmap] : undefined);
      }
      case "analyze":
        return reply({ id: m.id, ok: true, result: await analyze() });
      case "start":
        await start(m.settings, m.resume);
        return reply({ id: m.id, ok: true });
      case "stop":
        stopFlag = true;
        return reply({ id: m.id, ok: true });
      case "finish":
        return reply({ id: m.id, ok: true, result: await finish() });
      case "discard":
        await removeAll();
        return reply({ id: m.id, ok: true });
    }
  } catch (err) {
    reply({ id: m.id, ok: false, error: err instanceof Error ? err.message : String(err), code: err instanceof StabError ? err.code : undefined });
  }
};
