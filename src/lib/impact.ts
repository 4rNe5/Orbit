import { analyze, indexCharts } from "./core/rating";
import type { Chart, ChartResult, RatingAnalysis, ScoreMap } from "./core/types";
import type { ConstantHistory } from "./data/charts";
import { compareVersion } from "./songs";

/** "v3.0.0前定数，截至2026/12/10" → "3.0.0"; the current era ("现版本定数") has no version. */
export function eraVersion(label: string): string | null {
  return /^v(\d+(?:\.\d+)*)/.exec(label)?.[1] ?? null;
}

/** Eras that can be compared with today: every column of the history except the current one. */
export function pastEras(history: ConstantHistory): { index: number; version: string }[] {
  const out: { index: number; version: string }[] = [];
  history.eras.forEach((e, index) => {
    const version = eraVersion(e);
    if (version) out.push({ index, version });
  });
  return out;
}

export interface ChangedChart {
  chart: Chart;
  from: number;
  to: number;
  score: number | null;
  /** Single-chart rating with the old and the new constant. */
  ratingFrom: number;
  ratingTo: number;
  /** Counted in the best 40 before / after the constants changed. */
  bestFrom: boolean;
  bestTo: boolean;
}

export interface UpdateImpact {
  version: string;
  /** Same scores, constants of that update's eve, charts added since left out. */
  before: RatingAnalysis;
  /** Same charts as `before`, today's constants: the effect of the constant changes alone. */
  rebalanced: RatingAnalysis;
  /** Today: adds the charts released since. */
  now: RatingAnalysis;
  /** Every chart whose constant differs, played ones first by how much their rating moved. */
  changed: ChangedChart[];
  /** Charts released since that are in today's best 40. */
  added: ChartResult[];
  /** Charts those pushed out of the best 40. */
  pushedOut: ChartResult[];
  /** Released since, played or not. */
  newCharts: number;
}

const inBest = (a: RatingAnalysis, id: string) => {
  const r = a.byId[id];
  return !!r && r.score !== null && r.effective > 0 && r.rank <= 40;
};

/**
 * What the update that ended era `era` did to a rating, holding the scores fixed.
 * The history only tracks IV and IV-α; a chart without a row keeps today's constant.
 */
export function updateImpact(charts: Chart[], scores: ScoreMap, history: ConstantHistory, era: number): UpdateImpact | null {
  const version = eraVersion(history.eras[era] ?? "");
  if (!version) return null;
  const old = new Map<string, number | null>();
  for (const r of history.rows) if (r.chartId) old.set(r.chartId, r.values[era] ?? null);

  const then: Chart[] = [];
  const same: Chart[] = [];
  for (const c of charts) {
    if (compareVersion(c.version, version) >= 0) continue; // released in or after that update
    const v = old.get(c.id);
    if (v === null) continue; // tracked, but had no constant yet (e.g. an IV-α added later)
    then.push(v === undefined || v === c.constant ? c : { ...c, constant: v });
    same.push(c);
  }
  const known = new Set(same.map((c) => c.id));

  const before = analyze(indexCharts(then), scores);
  const rebalanced = analyze(indexCharts(same), scores);
  const now = analyze(indexCharts(charts), scores);

  const changed: ChangedChart[] = [];
  for (const c of then) {
    const cur = rebalanced.byId[c.id].chart;
    if (cur.constant === c.constant) continue;
    const a = before.byId[c.id];
    const b = rebalanced.byId[c.id];
    changed.push({ chart: cur, from: c.constant, to: cur.constant, score: b.score, ratingFrom: a.rating, ratingTo: b.rating, bestFrom: inBest(before, c.id), bestTo: inBest(rebalanced, c.id) });
  }
  const weight = (x: ChangedChart) => (x.bestFrom || x.bestTo ? 2 : x.score !== null ? 1 : 0);
  changed.sort((x, y) => weight(y) - weight(x) || Math.abs(y.ratingTo - y.ratingFrom) - Math.abs(x.ratingTo - x.ratingFrom) || y.to - x.to || x.chart.defaultOrder - y.chart.defaultOrder);

  const added = now.best.filter((r) => !known.has(r.chart.id));
  const nowBest = new Set(now.best.map((r) => r.chart.id));
  const pushedOut = rebalanced.best.filter((r) => !nowBest.has(r.chart.id));

  return { version, before, rebalanced, now, changed, added, pushedOut, newCharts: charts.filter((c) => !known.has(c.id) && !c.deleted).length };
}
