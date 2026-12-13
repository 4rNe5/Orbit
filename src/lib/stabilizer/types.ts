import type { Detect } from "./core";

export type VideoCodecName = "avc" | "hevc" | "vp9" | "av1" | "vp8";
export type QualityName = "medium" | "high" | "very-high";

/** What the worker learned about the picked file. */
export interface SourceInfo {
  name: string;
  size: number;
  lastModified: number;
  /** Display size (rotation metadata applied). */
  width: number;
  height: number;
  /** First video timestamp and the end of the video, in seconds. */
  start: number;
  end: number;
  fps: number;
  codec: string | null;
  canDecode: boolean;
  audioCodec: string | null;
  /** The audio can be copied into the MP4 as is. */
  audioCopy: boolean;
}

export interface Settings {
  detect: Detect;
  turn: number;
  /** Output height: 720, 1080 or 1440. */
  size: number;
  /** 16:9 instead of square. */
  wide: boolean;
  zoom: number;
  ring: boolean;
  hideBlocks: boolean;
  quality: QualityName;
  /** Source timestamps, seconds. */
  trimStart: number;
  trimEnd: number;
}

export interface SegmentInfo {
  i: number;
  frames: number;
  bytes: number;
}

/**
 * A conversion that survives the tab: kept as job-a.json / job-b.json in the origin private file
 * system next to the finished segments (seg-00000.mp4 …) and the merged output.mp4.
 */
export interface Job {
  v: 1;
  /** Bumped on every save; the copy with the higher rev wins. */
  rev: number;
  source: { name: string; size: number; lastModified: number };
  info: SourceInfo;
  settings: Settings;
  codec: VideoCodecName;
  /** Seconds of video per segment. */
  segLen: number;
  /** Number of segments in the trimmed range. */
  count: number;
  /** First segment that is not finished yet. */
  next: number;
  segs: SegmentInfo[];
  /** Last trusted rotation code, so a resumed run starts from the right angle. */
  lastCode: number;
  state: "running" | "paused" | "done";
  output?: { name: string; bytes: number; partial: boolean; seconds: number };
  updatedAt: number;
}

export const JOB_DIR = "stabilizer";
export const OUTPUT_FILE = "output.mp4";
export const SEGMENT_SECONDS = 6;

export const fingerprint = (f: { name: string; size: number; lastModified: number }) => ({ name: f.name, size: f.size, lastModified: f.lastModified });
export const sameSource = (a: Job["source"], f: { name: string; size: number; lastModified: number }) => a.name === f.name && a.size === f.size && a.lastModified === f.lastModified;

/** Fraction of the trimmed range that is already encoded. */
export const jobProgress = (j: Job) => {
  const span = j.settings.trimEnd - j.settings.trimStart;
  return span > 0 ? Math.min(1, (j.next * j.segLen) / span) : 0;
};

// ── worker protocol ────────────────────────────────────────────────────────

export type Request =
  | { id: number; type: "open"; file: File }
  | { id: number; type: "frame"; time: number }
  | { id: number; type: "analyze" }
  | { id: number; type: "start"; settings: Settings; resume: boolean }
  | { id: number; type: "stop" }
  | { id: number; type: "finish" }
  | { id: number; type: "discard" };

export interface AnalyzeResult {
  detect: Detect;
  /** Sampled frames, and how many of them decoded cleanly. */
  frames: number;
  clean: number;
}

export type Reply =
  | { id: number; ok: true; result?: unknown }
  | { id: number; ok: false; error: string; code?: ErrorCode };

export type ErrorCode = "unsupported" | "no-video" | "decode" | "encode" | "mismatch" | "storage";

export type WorkerEvent =
  | { event: "progress"; phase: "encode" | "merge"; ratio: number; frames: number; fps: number }
  | { event: "done"; job: Job }
  | { event: "stopped"; job: Job }
  | { event: "failed"; error: string; code?: ErrorCode; job: Job | null };
