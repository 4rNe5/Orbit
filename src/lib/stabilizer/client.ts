"use client";

/** Main-thread side of the stabilizer: talks to the worker and reads what it left in the private file system. */
import { JOB_DIR, OUTPUT_FILE, type ErrorCode, type Job, type Reply, type Request, type WorkerEvent } from "./types";

type Distribute<T> = T extends unknown ? Omit<T, "id"> : never;
export type Command = Distribute<Request>;

export class StabilizerError extends Error {
  constructor(
    message: string,
    public code?: ErrorCode,
  ) {
    super(message);
  }
}

/** WebCodecs, OffscreenCanvas, module workers and the origin private file system are all required. */
export function stabilizerSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "VideoEncoder" in window &&
    "VideoDecoder" in window &&
    "OffscreenCanvas" in window &&
    typeof navigator.storage?.getDirectory === "function" &&
    typeof Worker !== "undefined"
  );
}

export class StabilizerClient {
  private worker: Worker;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  onEvent: ((e: WorkerEvent) => void) | null = null;

  constructor() {
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (e: MessageEvent<Reply | WorkerEvent>) => {
      const m = e.data;
      if ("event" in m) return this.onEvent?.(m);
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.ok) p.resolve(m.result);
      else p.reject(new StabilizerError(m.error, m.code));
    };
    this.worker.onerror = (e) => {
      const err = new StabilizerError(e.message || "worker crashed");
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
      this.onEvent?.({ event: "failed", error: err.message, job: null });
    };
  }

  call<T = void>(cmd: Command): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.worker.postMessage({ ...cmd, id });
    });
  }

  terminate() {
    this.worker.terminate();
    this.pending.clear();
  }
}

async function jobDir(create = false) {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(JOB_DIR, { create });
}

/** The saved conversion, if any (the newer of the two job copies). */
export async function readJob(): Promise<Job | null> {
  let best: Job | null = null;
  try {
    const dir = await jobDir();
    for (const name of ["job-a.json", "job-b.json"]) {
      try {
        const j = JSON.parse(await (await (await dir.getFileHandle(name)).getFile()).text()) as Job;
        if (j?.v === 1 && (!best || j.rev > best.rev)) best = j;
      } catch {
        /* missing or half-written copy */
      }
    }
  } catch {
    /* nothing saved */
  }
  return best;
}

/** The merged result as a disk-backed File (not loaded into memory). */
export async function outputFile(): Promise<File | null> {
  try {
    return await (await (await jobDir()).getFileHandle(OUTPUT_FILE)).getFile();
  } catch {
    return null;
  }
}

// ── remembered source file (desktop Chromium) ──────────────────────────────
// A file picked with showOpenFilePicker can be reopened after a reload without asking the user to
// find it again. Browsers without the picker fall back to re-selecting the file.

const DB = "orbit-stabilizer";
const STORE = "handles";

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  try {
    const d = await db();
    return await new Promise<T>((resolve, reject) => {
      const r = run(d.transaction(STORE, mode).objectStore(STORE));
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  } catch {
    return undefined;
  }
}

export const rememberSource = (h: FileSystemFileHandle) => idb("readwrite", (s) => s.put(h, "source"));
export const forgetSource = () => idb("readwrite", (s) => s.delete("source"));

type PermissionHandle = FileSystemFileHandle & {
  queryPermission?(o: { mode: "read" }): Promise<PermissionState>;
  requestPermission?(o: { mode: "read" }): Promise<PermissionState>;
};

/** Reopen the remembered file. Must run from a click (the browser may ask for permission again). */
export async function reopenSource(): Promise<File | null> {
  const h = (await idb<FileSystemFileHandle>("readonly", (s) => s.get("source"))) as PermissionHandle | undefined;
  if (!h) return null;
  try {
    let state = (await h.queryPermission?.({ mode: "read" })) ?? "granted";
    if (state !== "granted") state = (await h.requestPermission?.({ mode: "read" })) ?? "denied";
    return state === "granted" ? await h.getFile() : null;
  } catch {
    return null;
  }
}

type Picker = (o: { types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileSystemFileHandle[]>;

/** Pick with the File System Access picker when there is one; null means "use an <input type=file>". */
export async function pickSource(): Promise<File | null | "cancelled"> {
  const picker = (window as unknown as { showOpenFilePicker?: Picker }).showOpenFilePicker;
  if (!picker) return null;
  try {
    const [h] = await picker({ types: [{ description: "Video", accept: { "video/*": [".mp4", ".mov", ".webm", ".mkv"] } }] });
    await rememberSource(h);
    return await h.getFile();
  } catch (e) {
    return e instanceof DOMException && e.name === "AbortError" ? "cancelled" : null;
  }
}
