import { analyze, createTargetEngine, type ChartIndex } from "./core/rating";
import type { Chart, RatingAnalysis, ScoreMap } from "./core/types";

export type Standing = "behind" | "ahead" | "tied" | "onlyTheirs" | "onlyMine";

export interface CompareRow {
  chart: Chart;
  mine: number | null;
  theirs: number | null;
  standing: Standing;
  /** mine − theirs; a missing score counts as 0. */
  diff: number;
  /** Rating I would gain by scoring what they did on this chart (0 unless I'm behind). */
  gain: number;
}

export interface Comparison {
  mine: RatingAnalysis;
  theirs: RatingAnalysis;
  /** Every chart at least one of us has played, biggest possible gain first. */
  rows: CompareRow[];
  counts: Record<Standing, number>;
  /** Rating I would have with the better of the two scores on every chart. */
  combined: number;
}

export function compareScores(index: ChartIndex, mine: ScoreMap, theirs: ScoreMap): Comparison {
  const a = analyze(index, mine);
  const b = analyze(index, theirs);
  const engine = createTargetEngine(index, mine, a);
  const counts: Record<Standing, number> = { behind: 0, ahead: 0, tied: 0, onlyTheirs: 0, onlyMine: 0 };
  const rows: CompareRow[] = [];
  const best: ScoreMap = { ...mine };
  for (const chart of index.charts) {
    if (chart.deleted) continue;
    const m = mine[chart.id]?.score ?? null;
    const t = theirs[chart.id]?.score ?? null;
    if (m === null && t === null) continue;
    const standing: Standing = m === null ? "onlyTheirs" : t === null ? "onlyMine" : m < t ? "behind" : m > t ? "ahead" : "tied";
    counts[standing]++;
    const behind = t !== null && (m ?? 0) < t;
    if (behind) best[chart.id] = { score: t, lamp: mine[chart.id]?.lamp ?? "none" };
    rows.push({ chart, mine: m, theirs: t, standing, diff: (m ?? 0) - (t ?? 0), gain: behind ? Math.max(0, engine.totalWith(chart.id, t) - a.totalMicro) / 1e6 : 0 });
  }
  rows.sort((x, y) => y.gain - x.gain || x.diff - y.diff || y.chart.constant - x.chart.constant || x.chart.defaultOrder - y.chart.defaultOrder);
  return { mine: a, theirs: b, rows, counts, combined: analyze(index, best).rating };
}
