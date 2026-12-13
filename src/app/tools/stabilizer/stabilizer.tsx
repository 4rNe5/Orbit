"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button, Chip, PageHeader, Panel, Segmented, TextInput, cx } from "@/components/ui";
import { defineDict, useT } from "@/lib/i18n";
import {
  StabilizerClient,
  StabilizerError,
  forgetSource,
  outputFile,
  pickSource,
  readJob,
  reopenSource,
  stabilizerSupported,
} from "@/lib/stabilizer/client";
import { CELL, blockRects, decodeCells, drawStabilized, outputSize, type Detect } from "@/lib/stabilizer/core";
import { jobProgress, sameSource, type AnalyzeResult, type Job, type QualityName, type Settings, type SourceInfo, type WorkerEvent } from "@/lib/stabilizer/types";

const T = defineDict({
  ko: {
    title: "영상 안정화",
    meta: "스트리밍 모드 녹화 → 회전 없는 영상 · 기기 안에서만 처리",
    help: "Rotaeno 설정에서 스트리밍 모드를 켜고 녹화하면 화면 네 귀퉁이에 색 블록이 찍힙니다. 이 도구는 그 블록에서 기기 각도를 읽어 프레임마다 반대로 돌려 줍니다. 영상은 어디에도 올라가지 않고 이 브라우저 안에서만 변환됩니다. 변환 결과는 6초 단위로 브라우저 저장공간에 쌓이므로, 탭이 닫히거나 브라우저가 종료돼도 다시 열어 이어서 할 수 있습니다.",
    back: "도구",
    unsupported: "이 브라우저에서는 쓸 수 없습니다",
    unsupportedBody: "영상 인코딩(WebCodecs)과 브라우저 저장공간(OPFS)이 모두 필요합니다. PC 또는 안드로이드의 최신 Chrome·Edge에서 열어 주세요.",
    pick: "영상 고르기",
    pickLead: "스트리밍 모드로 녹화한 영상을 고르세요. mp4, mov, webm, mkv",
    change: "다른 영상",
    opening: "영상을 여는 중",
    analyzing: "색 블록을 찾는 중",
    cantDecode: "이 브라우저가 풀 수 없는 영상 코덱입니다 ({codec}).",
    noVideo: "영상 트랙이 없는 파일입니다.",
    detectOk: "색 블록 인식: 살펴본 {n}장 중 {c}장 · 블록 {b}px",
    detectWeak: "색 블록이 잘 읽히지 않습니다 (살펴본 {n}장 중 {c}장). 스트리밍 모드로 녹화한 영상이 맞는지, 귀퉁이가 잘리거나 가려지지 않았는지 확인하세요.",
    srcLine: "{w}×{h} · {fps}fps · {dur} · {size}",
    noAudio: "소리 없음",
    audioDrop: "소리({codec})는 mp4에 그대로 담을 수 없어 빠집니다",
    preview: "미리보기",
    angle: "{deg}°",
    unread: "이 프레임은 블록을 읽지 못함",
    shape: "화면 비율",
    square: "정사각형",
    wide: "16:9",
    height: "세로 해상도",
    zoom: "확대",
    quality: "화질",
    qMedium: "보통",
    qHigh: "높음",
    qVeryHigh: "아주 높음",
    turn: "기준 방향",
    ring: "원형 테두리 그리기",
    hide: "색 블록 가리기",
    range: "구간",
    from: "시작(초)",
    to: "끝(초)",
    advanced: "수동 보정",
    block: "블록 크기(px)",
    cropL: "왼쪽 여백",
    cropT: "위 여백",
    cropR: "오른쪽 여백",
    cropB: "아래 여백",
    redetect: "다시 자동 인식",
    start: "변환 시작",
    startOver: "변환 시작 (저장된 이전 작업은 지워짐)",
    outLine: "결과 {w}×{h} mp4",
    space: "브라우저 저장공간 여유 {free}",
    spaceNote: "합치는 동안 결과 크기의 두 배쯤이 잠시 필요합니다.",
    running: "변환 중",
    merging: "하나로 합치는 중",
    stat: "{pct}% · 초당 {fps}장 · 남은 시간 약 {eta}",
    stop: "멈추기",
    stopping: "멈추는 중",
    keepOpen: "이 탭을 열어 두세요. 화면이 꺼지지 않게 잡아 두었고, 탭을 닫으려 하면 한 번 물어봅니다. 그래도 닫히면 지금까지 한 만큼은 저장돼 있습니다.",
    saved: "저장된 작업",
    savedLine: "{name} · {pct}% 완료",
    killed: "변환 도중에 탭이 닫혔습니다. 이어서 할 수 있습니다.",
    resume: "{pct}%부터 이어서 하기",
    needSource: "원본 영상 다시 고르기",
    needSourceLead: "이어서 하려면 같은 원본 영상이 필요합니다.",
    wrongSource: "저장된 작업의 원본과 다른 파일입니다. {name} 을(를) 골라 주세요.",
    savePartial: "여기까지만 저장",
    partialNote: "앞부분 {dur}만 담긴 파일입니다. 이어서 하기는 그대로 할 수 있습니다.",
    discard: "작업 지우기",
    done: "변환이 끝났습니다",
    doneLine: "{name} · {size} · {dur}",
    download: "내려받기",
    again: "새 영상 변환",
    failed: "변환에 실패했습니다",
    errEncode: "인코딩 중 오류가 났습니다. 해상도나 화질을 낮춰 다시 해 보세요.",
    errUnsupported: "이 기기에서 쓸 수 있는 영상 인코더가 없습니다.",
    errStorage: "저장된 조각을 읽지 못했습니다. 작업을 지우고 다시 시작해 주세요.",
    errMismatch: "조각마다 인코더 설정이 달라 합칠 수 없습니다. 작업을 지우고 다시 시작해 주세요.",
    errQuota: "브라우저 저장공간이 부족합니다. 공간을 비우거나 해상도를 낮춰 주세요.",
  },
  ja: {
    title: "動画スタビライザー",
    meta: "配信モードの録画 → 回転しない動画 · 端末内だけで処理",
    help: "Rotaeno の設定で配信モードをオンにして録画すると、画面の四隅に色ブロックが入ります。このツールはそのブロックから端末の角度を読み取り、フレームごとに逆向きへ回します。動画はどこにも送信されず、このブラウザの中だけで変換されます。結果は 6 秒ごとにブラウザの保存領域へ書き込まれるので、タブが閉じたりブラウザが終了しても、開き直して続きから再開できます。",
    back: "ツール",
    unsupported: "このブラウザでは使えません",
    unsupportedBody: "動画エンコード(WebCodecs)とブラウザ保存領域(OPFS)の両方が必要です。PC または Android の最新 Chrome・Edge で開いてください。",
    pick: "動画を選ぶ",
    pickLead: "配信モードで録画した動画を選んでください。mp4, mov, webm, mkv",
    change: "別の動画",
    opening: "動画を開いています",
    analyzing: "色ブロックを探しています",
    cantDecode: "このブラウザでは再生できない動画コーデックです ({codec})。",
    noVideo: "映像トラックのないファイルです。",
    detectOk: "色ブロック認識: 確認した {n} 枚中 {c} 枚 · ブロック {b}px",
    detectWeak: "色ブロックをうまく読めません (確認した {n} 枚中 {c} 枚)。配信モードで録画した動画か、四隅が切れたり隠れたりしていないか確認してください。",
    srcLine: "{w}×{h} · {fps}fps · {dur} · {size}",
    noAudio: "音声なし",
    audioDrop: "音声({codec})は mp4 にそのまま入れられないため除かれます",
    preview: "プレビュー",
    angle: "{deg}°",
    unread: "このフレームはブロックを読めませんでした",
    shape: "画面比率",
    square: "正方形",
    wide: "16:9",
    height: "縦の解像度",
    zoom: "拡大",
    quality: "画質",
    qMedium: "標準",
    qHigh: "高い",
    qVeryHigh: "とても高い",
    turn: "基準の向き",
    ring: "円形の枠を描く",
    hide: "色ブロックを隠す",
    range: "範囲",
    from: "開始(秒)",
    to: "終了(秒)",
    advanced: "手動補正",
    block: "ブロックの大きさ(px)",
    cropL: "左の余白",
    cropT: "上の余白",
    cropR: "右の余白",
    cropB: "下の余白",
    redetect: "自動認識をやり直す",
    start: "変換を始める",
    startOver: "変換を始める (保存済みの作業は消えます)",
    outLine: "出力 {w}×{h} mp4",
    space: "ブラウザ保存領域の空き {free}",
    spaceNote: "結合中は出力サイズの約 2 倍が一時的に必要です。",
    running: "変換中",
    merging: "ひとつにまとめています",
    stat: "{pct}% · 毎秒 {fps} 枚 · 残り約 {eta}",
    stop: "止める",
    stopping: "止めています",
    keepOpen: "このタブを開いたままにしてください。画面が消えないようにしてあり、タブを閉じようとすると一度確認します。それでも閉じた場合、ここまでの分は保存されています。",
    saved: "保存済みの作業",
    savedLine: "{name} · {pct}% 完了",
    killed: "変換の途中でタブが閉じました。続きから再開できます。",
    resume: "{pct}% から再開",
    needSource: "元の動画を選び直す",
    needSourceLead: "再開するには同じ元動画が必要です。",
    wrongSource: "保存済みの作業とは別のファイルです。{name} を選んでください。",
    savePartial: "ここまでを保存",
    partialNote: "先頭 {dur} だけが入ったファイルです。再開はそのままできます。",
    discard: "作業を消す",
    done: "変換が終わりました",
    doneLine: "{name} · {size} · {dur}",
    download: "ダウンロード",
    again: "新しい動画を変換",
    failed: "変換に失敗しました",
    errEncode: "エンコード中にエラーが起きました。解像度か画質を下げてもう一度試してください。",
    errUnsupported: "この端末で使える動画エンコーダーがありません。",
    errStorage: "保存した断片を読めませんでした。作業を消して最初からやり直してください。",
    errMismatch: "断片ごとにエンコーダー設定が違うため結合できません。作業を消して最初からやり直してください。",
    errQuota: "ブラウザ保存領域が足りません。空きを作るか解像度を下げてください。",
  },
  zh: {
    title: "视频稳定",
    meta: "直播模式录像 → 不旋转的视频 · 只在设备内处理",
    help: "在 Rotaeno 设置里打开直播模式后录屏，画面四角会出现色块。本工具从色块读出设备角度，逐帧反向旋转。视频不会上传到任何地方，只在这个浏览器里转换。结果每 6 秒写入一次浏览器存储空间，所以即使标签页被关闭或浏览器退出，重新打开后也能接着转换。",
    back: "工具",
    unsupported: "此浏览器无法使用",
    unsupportedBody: "需要同时支持视频编码(WebCodecs)和浏览器存储空间(OPFS)。请用电脑或安卓上的新版 Chrome、Edge 打开。",
    pick: "选择视频",
    pickLead: "请选择用直播模式录制的视频。mp4, mov, webm, mkv",
    change: "换一个视频",
    opening: "正在打开视频",
    analyzing: "正在寻找色块",
    cantDecode: "此浏览器无法解码该视频编码 ({codec})。",
    noVideo: "文件里没有视频轨道。",
    detectOk: "色块识别: 检查的 {n} 帧中 {c} 帧 · 色块 {b}px",
    detectWeak: "色块读取不稳定 (检查的 {n} 帧中 {c} 帧)。请确认是直播模式录制的视频，且四角没有被裁掉或遮挡。",
    srcLine: "{w}×{h} · {fps}fps · {dur} · {size}",
    noAudio: "无声音",
    audioDrop: "声音({codec})无法直接放进 mp4，将被去掉",
    preview: "预览",
    angle: "{deg}°",
    unread: "这一帧没有读到色块",
    shape: "画面比例",
    square: "正方形",
    wide: "16:9",
    height: "纵向分辨率",
    zoom: "放大",
    quality: "画质",
    qMedium: "普通",
    qHigh: "高",
    qVeryHigh: "很高",
    turn: "基准方向",
    ring: "绘制圆形边框",
    hide: "遮住色块",
    range: "区间",
    from: "开始(秒)",
    to: "结束(秒)",
    advanced: "手动校正",
    block: "色块大小(px)",
    cropL: "左边距",
    cropT: "上边距",
    cropR: "右边距",
    cropB: "下边距",
    redetect: "重新自动识别",
    start: "开始转换",
    startOver: "开始转换 (已保存的任务会被删除)",
    outLine: "输出 {w}×{h} mp4",
    space: "浏览器存储空间剩余 {free}",
    spaceNote: "合并时会暂时需要约两倍于结果大小的空间。",
    running: "转换中",
    merging: "正在合并",
    stat: "{pct}% · 每秒 {fps} 帧 · 剩余约 {eta}",
    stop: "停止",
    stopping: "正在停止",
    keepOpen: "请保持此标签页打开。已阻止屏幕熄灭，关闭标签页时会先询问一次。即使被关闭，已完成的部分也已保存。",
    saved: "已保存的任务",
    savedLine: "{name} · 已完成 {pct}%",
    killed: "转换途中标签页被关闭了。可以接着转换。",
    resume: "从 {pct}% 继续",
    needSource: "重新选择原视频",
    needSourceLead: "继续转换需要同一个原视频。",
    wrongSource: "这不是已保存任务的原视频。请选择 {name}。",
    savePartial: "只保存到这里",
    partialNote: "文件只包含开头的 {dur}。之后仍可继续转换。",
    discard: "删除任务",
    done: "转换完成",
    doneLine: "{name} · {size} · {dur}",
    download: "下载",
    again: "转换新视频",
    failed: "转换失败",
    errEncode: "编码时出错。请降低分辨率或画质后重试。",
    errUnsupported: "此设备没有可用的视频编码器。",
    errStorage: "无法读取已保存的片段。请删除任务后重新开始。",
    errMismatch: "各片段的编码器设置不同，无法合并。请删除任务后重新开始。",
    errQuota: "浏览器存储空间不足。请腾出空间或降低分辨率。",
  },
});

const noSubscribe = () => () => {};

async function freeSpace(): Promise<number | null> {
  try {
    const e = await navigator.storage.estimate();
    return e.quota ? Math.max(0, e.quota - (e.usage ?? 0)) : null;
  } catch {
    return null;
  }
}

type Phase = "idle" | "opening" | "ready" | "running" | "merging";

const fmtSize = (b: number) => (b >= 1 << 30 ? `${(b / (1 << 30)).toFixed(2)} GB` : `${(b / (1 << 20)).toFixed(b >= 100 << 20 ? 0 : 1)} MB`);
const fmtDur = (s: number) => {
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};
const num = (v: string, min: number, max: number, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && v.trim() !== "" ? Math.min(max, Math.max(min, n)) : fallback;
};

function defaults(info: SourceInfo, detect: Detect): Settings {
  const h = info.height - detect.crop.t - detect.crop.b;
  return {
    detect,
    turn: 0,
    // the frame is fitted by its diagonal, so pick a size that keeps most of its detail
    size: h >= 900 ? 1440 : h >= 600 ? 1080 : 720,
    wide: false,
    zoom: 1,
    ring: true,
    hideBlocks: true,
    quality: "high",
    trimStart: info.start,
    trimEnd: info.end,
  };
}

/** Keeps the screen on and asks before the tab closes while `active`. */
function useKeepAlive(active: boolean) {
  useEffect(() => {
    if (!active) return;
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const acquire = async () => {
      try {
        if (document.visibilityState === "visible") lock = await navigator.wakeLock?.request("screen");
        if (gone) void lock?.release();
      } catch {
        /* not allowed (battery saver etc.) — conversion still runs */
      }
    };
    const onVisible = () => void acquire();
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("beforeunload", onUnload);
      void lock?.release().catch(() => {});
    };
  }, [active]);
}

export function Stabilizer() {
  const t = useT(T);
  // null on the server and during hydration, then the real answer
  const supported = useSyncExternalStore<boolean | null>(noSubscribe, stabilizerSupported, () => null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [info, setInfo] = useState<SourceInfo | null>(null);
  const [analysis, setAnalysis] = useState<AnalyzeResult | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [progress, setProgress] = useState<{ ratio: number; fps: number; eta: number } | null>(null);
  const [stopping, setStopping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needSource, setNeedSource] = useState(false);
  const [free, setFree] = useState<number | null>(null);
  const [time, setTime] = useState(0);
  const [reading, setReading] = useState<{ code: number; clean: boolean } | null>(null);

  const client = useRef<StabilizerClient | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const resumeInput = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const bitmap = useRef<ImageBitmap | null>(null);
  const runStart = useRef<{ at: number; ratio: number } | null>(null);

  useKeepAlive(phase === "running" || phase === "merging");

  const refreshSpace = useCallback(() => void freeSpace().then(setFree), []);

  const errorText = useCallback(
    (e: { message?: string; error?: string; code?: string }) => {
      const msg = e.message ?? e.error ?? "";
      if (/quota|QuotaExceeded|no space/i.test(msg)) return t("errQuota");
      if (e.code === "unsupported") return t("errUnsupported");
      if (e.code === "storage") return t("errStorage");
      if (e.code === "mismatch") return t("errMismatch");
      if (e.code === "no-video") return t("noVideo");
      if (e.code === "encode") return `${t("errEncode")} (${msg})`;
      return msg;
    },
    [t],
  );

  // worker + saved job
  useEffect(() => {
    if (!supported) return;
    const c = new StabilizerClient();
    client.current = c;
    c.onEvent = (e: WorkerEvent) => {
      if (e.event === "progress") {
        if (e.phase === "merge") {
          setPhase("merging");
          setProgress({ ratio: e.ratio, fps: 0, eta: 0 });
          return;
        }
        const s = (runStart.current ??= { at: performance.now(), ratio: e.ratio });
        const gained = e.ratio - s.ratio;
        const eta = gained > 0.002 ? (((performance.now() - s.at) / 1000) * (1 - e.ratio)) / gained : 0;
        setProgress({ ratio: e.ratio, fps: e.fps, eta });
        return;
      }
      runStart.current = null;
      setStopping(false);
      setProgress(null);
      if (e.job) setJob(e.job);
      setPhase((p) => (p === "running" || p === "merging" ? (e.event === "done" ? "idle" : "ready") : p));
      if (e.event === "failed") setError(errorText(e));
      refreshSpace();
    };
    void readJob().then(setJob);
    refreshSpace();
    return () => {
      c.terminate();
      client.current = null;
      bitmap.current?.close();
    };
  }, [supported, errorText, refreshSpace]);

  // ── preview ──────────────────────────────────────────────────────────────

  const paint = useCallback(() => {
    const cv = canvas.current;
    const bm = bitmap.current;
    if (!cv || !bm || !info || !settings) return;
    const { outW, outH } = outputSize(settings.size, settings.wide);
    const k = Math.min(1, 720 / outH);
    const w = Math.round(outW * k);
    const h = Math.round(outH * k);
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    const cells = document.createElement("canvas");
    cells.width = CELL * 4;
    cells.height = CELL;
    const cctx = cells.getContext("2d", { willReadFrequently: true })!;
    blockRects(info.width, info.height, settings.detect).forEach((r, i) => cctx.drawImage(bm, r.x, r.y, r.w, r.h, i * CELL, 0, CELL, CELL));
    const read = decodeCells(cctx.getImageData(0, 0, CELL * 4, CELL).data);
    setReading({ code: read.code, clean: read.clean });
    const ctx = cv.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    drawStabilized(ctx, (...a) => ctx.drawImage(bm, ...a), info.width, info.height, settings.detect, read.code, {
      outW: w,
      outH: h,
      zoom: settings.zoom,
      ring: settings.ring,
      hideBlocks: settings.hideBlocks,
      turn: settings.turn,
    });
  }, [info, settings]);

  useEffect(paint, [paint]);

  const seek = useCallback(
    async (at: number) => {
      const c = client.current;
      if (!c) return;
      try {
        const bm = await c.call<ImageBitmap | null>({ type: "frame", time: at });
        if (!bm) return;
        bitmap.current?.close();
        bitmap.current = bm;
        paint();
      } catch {
        /* the worker is busy converting */
      }
    },
    [paint],
  );

  // debounce the scrubber
  useEffect(() => {
    if (phase !== "ready" || !info) return;
    const id = setTimeout(() => void seek(time), 120);
    return () => clearTimeout(id);
  }, [time, phase, info, seek]);

  // ── opening ──────────────────────────────────────────────────────────────

  const open = useCallback(
    async (file: File): Promise<SourceInfo | null> => {
      const c = client.current;
      if (!c) return null;
      setError(null);
      setPhase("opening");
      setAnalysis(null);
      setSettings(null);
      setReading(null);
      try {
        const i = await c.call<SourceInfo>({ type: "open", file });
        setInfo(i);
        if (!i.canDecode) {
          setError(t("cantDecode", { codec: i.codec ?? "?" }));
          setPhase("idle");
          return null;
        }
        return i;
      } catch (e) {
        setError(errorText(e as StabilizerError));
        setPhase("idle");
        return null;
      }
    },
    [errorText, t],
  );

  const load = useCallback(
    async (file: File) => {
      const c = client.current;
      const i = await open(file);
      if (!c || !i) return;
      try {
        const a = await c.call<AnalyzeResult>({ type: "analyze" });
        setAnalysis(a);
        setSettings(defaults(i, a.detect));
        setTime(i.start + (i.end - i.start) * 0.4);
        setPhase("ready");
      } catch (e) {
        setError(errorText(e as StabilizerError));
        setPhase("idle");
      }
    },
    [errorText, open],
  );

  const choose = async () => {
    const f = await pickSource();
    if (f === "cancelled") return;
    if (f) return load(f);
    fileInput.current?.click();
  };

  const redetect = async () => {
    const c = client.current;
    if (!c || !info || !settings) return;
    setBusy(true);
    try {
      const a = await c.call<AnalyzeResult>({ type: "analyze" });
      setAnalysis(a);
      setSettings({ ...settings, detect: a.detect });
    } finally {
      setBusy(false);
    }
  };

  // ── running ──────────────────────────────────────────────────────────────

  const run = async (s: Settings, resume: boolean) => {
    const c = client.current;
    if (!c) return;
    setError(null);
    runStart.current = null;
    setProgress({ ratio: resume && job ? jobProgress(job) : 0, fps: 0, eta: 0 });
    setPhase("running");
    try {
      await c.call({ type: "start", settings: s, resume });
      setJob(await readJob());
    } catch (e) {
      setPhase("ready");
      setProgress(null);
      setError(errorText(e as StabilizerError));
    }
  };

  const resumeWith = async (file: File) => {
    if (!job) return;
    if (!sameSource(job.source, file)) {
      setError(t("wrongSource", { name: job.source.name }));
      setNeedSource(true);
      return;
    }
    setNeedSource(false);
    const i = await open(file);
    if (!i) return;
    setSettings(job.settings);
    await run(job.settings, true);
  };

  const resume = async () => {
    if (!job) return;
    // the file already open in the worker, the remembered handle, or ask again
    if (info && settings && sameSource(job.source, info)) return run(job.settings, true);
    const f = await reopenSource();
    if (f && sameSource(job.source, f)) return resumeWith(f);
    setNeedSource(true);
  };

  const stop = async () => {
    setStopping(true);
    await client.current?.call({ type: "stop" }).catch(() => {});
  };

  const savePartial = async () => {
    const c = client.current;
    if (!c) return;
    const before = phase;
    setBusy(true);
    setError(null);
    setProgress({ ratio: 0, fps: 0, eta: 0 });
    setPhase("merging");
    try {
      setJob(await c.call<Job>({ type: "finish" }));
    } catch (e) {
      setError(errorText(e as StabilizerError));
    } finally {
      setPhase(before);
      setProgress(null);
      setBusy(false);
      refreshSpace();
    }
  };

  const discard = async () => {
    setBusy(true);
    try {
      await client.current?.call({ type: "discard" });
      await forgetSource();
      setJob(null);
      setNeedSource(false);
      setError(null);
    } finally {
      setBusy(false);
      refreshSpace();
    }
  };

  const download = async () => {
    const f = await outputFile();
    if (!f || !job?.output) return;
    const url = URL.createObjectURL(f);
    const a = document.createElement("a");
    a.href = url;
    a.download = job.output.partial ? job.output.name.replace(/\.mp4$/, "_partial.mp4") : job.output.name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  // ── render ───────────────────────────────────────────────────────────────

  const header = (
    <PageHeader
      title={t("title")}
      meta={t("meta")}
      help={t("help")}
      actions={
        <Link href="/tools" className="text-[13px] font-medium text-mist hover:text-ink">
          ← {t("back")}
        </Link>
      }
    />
  );

  if (supported === null) return <div>{header}</div>;
  if (!supported)
    return (
      <div>
        {header}
        <Panel className="p-5 sm:p-6">
          <div className="text-[15px] font-semibold">{t("unsupported")}</div>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-mist">{t("unsupportedBody")}</p>
        </Panel>
      </div>
    );

  const active = phase === "running" || phase === "merging";
  const unfinished = job && job.state !== "done" ? job : null;
  const pct = (r: number) => Math.floor(r * 100);
  const set = (patch: Partial<Settings>) => setSettings((s) => (s ? { ...s, ...patch } : s));
  const setDetect = (patch: Partial<Detect["crop"]> & { block?: number }) =>
    setSettings((s) => {
      if (!s) return s;
      const { block, ...crop } = patch;
      return { ...s, detect: { block: block ?? s.detect.block, crop: { ...s.detect.crop, ...crop } } };
    });
  const out = settings ? outputSize(settings.size, settings.wide) : null;
  const weak = analysis ? analysis.clean < Math.max(2, analysis.frames / 2) : false;

  return (
    <div>
      {header}
      <input ref={fileInput} type="file" accept="video/*,.mkv" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void load(f); }} />
      <input ref={resumeInput} type="file" accept="video/*,.mkv" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void resumeWith(f); }} />

      {error && (
        <p role="alert" className="mb-4 rounded-[8px] border border-danger/40 px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}

      {/* finished or partial result */}
      {job?.output && !active && (
        <Panel className="mb-4 p-5 sm:p-6">
          <div className="text-[15px] font-semibold">{job.output.partial ? t("savePartial") : t("done")}</div>
          <div className="num mt-1 text-[13px] text-mist">{t("doneLine", { name: job.output.name, size: fmtSize(job.output.bytes), dur: fmtDur(job.output.seconds) })}</div>
          {job.output.partial && <p className="mt-1 text-[13px] text-mist">{t("partialNote", { dur: fmtDur(job.output.seconds) })}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => void download()}>
              {t("download")}
            </Button>
            {job.state === "done" && (
              <Button variant="danger" disabled={busy} onClick={() => void discard()}>
                {t("discard")}
              </Button>
            )}
          </div>
        </Panel>
      )}

      {/* saved, unfinished job */}
      {unfinished && !active && (
        <Panel className="mb-4 p-5 sm:p-6">
          <div className="text-[15px] font-semibold">{t("saved")}</div>
          <div className="num mt-1 text-[13px] text-mist">{t("savedLine", { name: unfinished.source.name, pct: pct(jobProgress(unfinished)) })}</div>
          {unfinished.state === "running" && <p className="mt-1 text-[13px] text-mist">{t("killed")}</p>}
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-line">
            <div className="h-full bg-orbit" style={{ width: `${jobProgress(unfinished) * 100}%` }} />
          </div>
          {needSource && <p className="mt-3 text-[13px] text-mist">{t("needSourceLead")}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            {needSource ? (
              <Button variant="primary" onClick={() => resumeInput.current?.click()}>
                {t("needSource")}
              </Button>
            ) : (
              <Button variant="primary" disabled={busy || phase === "opening"} onClick={() => void resume()}>
                {t("resume", { pct: pct(jobProgress(unfinished)) })}
              </Button>
            )}
            {unfinished.segs.length > 0 && (
              <Button disabled={busy} onClick={() => void savePartial()}>
                {t("savePartial")}
              </Button>
            )}
            <Button variant="danger" disabled={busy} onClick={() => void discard()}>
              {t("discard")}
            </Button>
          </div>
        </Panel>
      )}

      {/* progress */}
      {active && progress && (
        <Panel className="mb-4 p-5 sm:p-6">
          <div className="flex items-baseline justify-between gap-3">
            <div className="text-[15px] font-semibold">{phase === "merging" ? t("merging") : t("running")}</div>
            <div className="num text-[13px] text-mist" aria-live="off">
              {phase === "merging"
                ? `${pct(progress.ratio)}%`
                : t("stat", { pct: pct(progress.ratio), fps: progress.fps.toFixed(1), eta: progress.eta ? fmtDur(progress.eta) : "…" })}
            </div>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct(progress.ratio)}>
            <div className="h-full bg-orbit transition-[width] duration-200" style={{ width: `${progress.ratio * 100}%` }} />
          </div>
          <p className="mt-3 max-w-2xl text-[13px] leading-relaxed text-mist">{t("keepOpen")}</p>
          {phase === "running" && (
            <Button className="mt-4" disabled={stopping} onClick={() => void stop()}>
              {stopping ? t("stopping") : t("stop")}
            </Button>
          )}
        </Panel>
      )}

      {/* source + settings */}
      {!active && (
        <Panel className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant={info && phase === "ready" ? "quiet" : "primary"} disabled={phase === "opening"} onClick={() => void choose()}>
              {info && phase === "ready" ? t("change") : t("pick")}
            </Button>
            {phase === "opening" ? (
              <span className="text-[13px] text-mist">{info ? t("analyzing") : t("opening")}…</span>
            ) : info && phase === "ready" ? (
              <span className="min-w-0 text-[13px] text-mist">
                <span className="font-medium text-ink">{info.name}</span>
                <span className="num">
                  {" · "}
                  {t("srcLine", { w: info.width, h: info.height, fps: Math.round(info.fps), dur: fmtDur(info.end - info.start), size: fmtSize(info.size) })}
                </span>
                {!info.audioCodec ? ` · ${t("noAudio")}` : !info.audioCopy ? ` · ${t("audioDrop", { codec: info.audioCodec })}` : ""}
              </span>
            ) : (
              <span className="text-[13px] text-mist">{t("pickLead")}</span>
            )}
          </div>

          {phase === "ready" && info && settings && analysis && out && (
            <div className="mt-5 grid gap-6 border-t border-line pt-5 lg:grid-cols-[minmax(0,1fr)_320px]">
              <div className="min-w-0">
                <p className={cx("text-[13px]", weak ? "font-semibold text-danger" : "text-mist")} role={weak ? "alert" : undefined}>
                  {weak ? t("detectWeak", { n: analysis.frames, c: analysis.clean }) : t("detectOk", { n: analysis.frames, c: analysis.clean, b: settings.detect.block })}
                </p>
                <div className="mt-3 overflow-hidden rounded-[8px] border border-line bg-black">
                  <canvas ref={canvas} aria-label={t("preview")} className="mx-auto block max-h-[60vh] w-auto max-w-full" />
                </div>
                <div className="mt-2 flex items-center gap-3">
                  <input
                    type="range"
                    aria-label={t("preview")}
                    min={info.start}
                    max={Math.max(info.start, info.end - 0.05)}
                    step={0.05}
                    value={time}
                    onChange={(e) => setTime(Number(e.target.value))}
                    className="min-w-0 flex-1 accent-[var(--accent)]"
                  />
                  <span className="num w-28 shrink-0 text-right text-[13px] text-mist">
                    {fmtDur(time - info.start)}
                    {reading && ` · ${reading.clean ? t("angle", { deg: ((reading.code / 4096) * 360).toFixed(1) }) : "—"}`}
                  </span>
                </div>
                {reading && !reading.clean && <p className="mt-1 text-[12px] text-mist">{t("unread")}</p>}
              </div>

              <div className="flex flex-col gap-4 text-[13px]">
                <Field label={t("shape")}>
                  <Segmented label={t("shape")} value={settings.wide ? "wide" : "square"} onChange={(v) => set({ wide: v === "wide" })} options={[{ value: "square", label: t("square") }, { value: "wide", label: t("wide") }]} />
                </Field>
                <Field label={t("height")}>
                  <Segmented label={t("height")} value={String(settings.size)} onChange={(v) => set({ size: Number(v) })} options={["720", "1080", "1440"].map((v) => ({ value: v, label: v }))} />
                </Field>
                <Field label={t("quality")}>
                  <Segmented<QualityName>
                    label={t("quality")}
                    value={settings.quality}
                    onChange={(v) => set({ quality: v })}
                    options={[{ value: "medium", label: t("qMedium") }, { value: "high", label: t("qHigh") }, { value: "very-high", label: t("qVeryHigh") }]}
                  />
                </Field>
                <Field label={`${t("zoom")} ×${settings.zoom.toFixed(2)}`}>
                  <input type="range" aria-label={t("zoom")} min={1} max={2} step={0.05} value={settings.zoom} onChange={(e) => set({ zoom: Number(e.target.value) })} className="w-full accent-[var(--accent)]" />
                </Field>
                <Field label={t("turn")}>
                  <Segmented label={t("turn")} value={String(settings.turn)} onChange={(v) => set({ turn: Number(v) })} options={["0", "1", "2", "3"].map((v) => ({ value: v, label: `${Number(v) * 90}°` }))} />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <Chip active={settings.ring} onClick={() => set({ ring: !settings.ring })}>
                    {t("ring")}
                  </Chip>
                  <Chip active={settings.hideBlocks} onClick={() => set({ hideBlocks: !settings.hideBlocks })}>
                    {t("hide")}
                  </Chip>
                </div>
                <Field label={t("range")}>
                  <div className="flex items-center gap-2">
                    <NumberBox label={t("from")} value={settings.trimStart - info.start} step={0.1} onCommit={(v) => set({ trimStart: info.start + num(v, 0, settings.trimEnd - info.start - 0.5, 0) })} />
                    <span className="text-mist">–</span>
                    <NumberBox label={t("to")} value={settings.trimEnd - info.start} step={0.1} onCommit={(v) => set({ trimEnd: info.start + num(v, settings.trimStart - info.start + 0.5, info.end - info.start, info.end - info.start) })} />
                  </div>
                </Field>
                <details className="rounded-[8px] border border-line px-3 py-2">
                  <summary className="cursor-pointer font-medium text-mist">{t("advanced")}</summary>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <NumberBox wide label={t("block")} value={settings.detect.block} onCommit={(v) => setDetect({ block: Math.round(num(v, 0, info.height / 3, settings.detect.block)) })} />
                    <span />
                    {(["l", "t", "r", "b"] as const).map((k) => (
                      <NumberBox
                        key={k}
                        wide
                        label={t(k === "l" ? "cropL" : k === "t" ? "cropT" : k === "r" ? "cropR" : "cropB")}
                        value={settings.detect.crop[k]}
                        onCommit={(v) => setDetect({ [k]: Math.round(num(v, 0, (k === "l" || k === "r" ? info.width : info.height) * 0.4, settings.detect.crop[k])) })}
                      />
                    ))}
                  </div>
                  <Button size="sm" className="mt-3" disabled={busy} onClick={() => void redetect()}>
                    {t("redetect")}
                  </Button>
                </details>

                <div className="border-t border-line pt-4">
                  <Button variant="primary" className="w-full" onClick={() => void run(settings, false)}>
                    {unfinished ? t("startOver") : t("start")}
                  </Button>
                  <p className="num mt-2 text-[12px] leading-relaxed text-mist">
                    {t("outLine", { w: out.outW, h: out.outH })}
                    {free !== null && ` · ${t("space", { free: fmtSize(free) })}`}
                    <br />
                    {t("spaceNote")}
                  </p>
                </div>
              </div>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-mist">{label}</span>
      {children}
    </div>
  );
}

/** Number input that commits on blur / Enter, so half-typed values never reach the settings. */
function NumberBox({ label, value, step, wide, onCommit }: { label: string; value: number; step?: number; wide?: boolean; onCommit: (v: string) => void }) {
  const shown = step && step < 1 ? value.toFixed(1) : String(value);
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className={cx("flex flex-col gap-1 text-[12px] text-mist", wide ? "w-full" : "w-24")}>
      {label}
      <TextInput
        inputMode="decimal"
        value={draft ?? shown}
        onChange={(e) => setDraft(e.target.value.replace(/[^0-9.]/g, ""))}
        onBlur={() => {
          if (draft !== null) onCommit(draft);
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        className="num h-9 w-full"
      />
    </label>
  );
}
