import { describe, expect, it } from "vitest";
import chartsJson from "../src/data/charts.json";
import historyJson from "../src/data/constant-history.json";
import { analyze, indexCharts } from "../src/lib/core/rating";
import type { Chart, ScoreMap } from "../src/lib/core/types";
import type { ConstantHistory } from "../src/lib/data/charts";
import { eraVersion, pastEras, updateImpact } from "../src/lib/impact";

const charts = chartsJson as Chart[];
const history = historyJson as unknown as ConstantHistory;
const era300 = history.eras.findIndex((e) => e.startsWith("v3.0.0前"));

/** Everything at 1,005,000 — enough to fill a best 40 with the highest constants. */
const flat: ScoreMap = Object.fromEntries(charts.filter((c) => !c.deleted).map((c) => [c.id, { score: 1_005_000, lamp: "none" as const }]));

describe("update impact", () => {
  it("reads era versions", () => {
    expect(eraVersion("v3.0.0前定数，截至2026/12/10")).toBe("3.0.0");
    expect(eraVersion("v1.6.0前定数 截至2023/01/16")).toBe("1.6.0");
    expect(eraVersion("现版本定数")).toBeNull();
    expect(pastEras(history).map((e) => e.version)).toEqual(["1.6.0", "2.0.0", "2.6.0", "2.23.0", "3.0.0"]);
    expect(updateImpact(charts, flat, history, history.eras.length - 1)).toBeNull();
  });

  it("3.0.0: the 26 constant changes, and nothing released in 3.0.0 counts as existing", () => {
    const r = updateImpact(charts, flat, history, era300)!;
    expect(r.version).toBe("3.0.0");
    expect(r.changed).toHaveLength(26);
    expect(r.changed.filter((c) => c.to > c.from)).toHaveLength(22);
    expect(r.changed.filter((c) => c.to < c.from)).toHaveLength(4);
    expect(r.newCharts).toBe(charts.filter((c) => c.version === "3.0.0" && !c.deleted).length);
    expect(Object.keys(r.before.byId).some((id) => r.now.byId[id].chart.version === "3.0.0")).toBe(false);
    // same score, so each chart's rating moves exactly by its constant change
    for (const c of r.changed) expect(c.ratingTo - c.ratingFrom).toBeCloseTo(c.to - c.from, 4);
  });

  it("the three ratings are the engine's own results", () => {
    const r = updateImpact(charts, flat, history, era300)!;
    expect(r.now.rating).toBe(analyze(indexCharts(charts), flat).rating);
    const kept = charts.filter((c) => c.version !== "3.0.0");
    expect(r.rebalanced.rating).toBe(analyze(indexCharts(kept), flat).rating);
    // new charts can only add to a best 40; the constant changes can go either way
    expect(r.now.rating).toBeGreaterThanOrEqual(r.rebalanced.rating);
    const moved = r.changed.filter((c) => c.bestFrom || c.bestTo);
    if (moved.every((c) => c.to < c.from)) expect(r.rebalanced.rating).toBeLessThanOrEqual(r.before.rating);
    if (moved.every((c) => c.to > c.from)) expect(r.rebalanced.rating).toBeGreaterThanOrEqual(r.before.rating);
    // charts that entered today's best 40 are new ones, and each pushed one out
    expect(r.added.every((a) => a.chart.version === "3.0.0")).toBe(true);
    expect(r.pushedOut).toHaveLength(r.added.length);
  });

  it("scores on unchanged charts only: no rating change from constants", () => {
    const changed = new Set(updateImpact(charts, flat, history, era300)!.changed.map((c) => c.chart.id));
    const some: ScoreMap = Object.fromEntries(charts.filter((c) => !changed.has(c.id) && c.version !== "3.0.0" && !c.deleted).slice(0, 60).map((c) => [c.id, { score: 990_000, lamp: "none" as const }]));
    const r = updateImpact(charts, some, history, era300)!;
    expect(r.rebalanced.rating).toBe(r.before.rating);
    expect(r.now.rating).toBe(r.before.rating);
    expect(r.changed.every((c) => c.score === null && !c.bestFrom && !c.bestTo)).toBe(true);
    expect(r.added).toHaveLength(0);
  });

  it("older eras work too", () => {
    for (const e of pastEras(history)) {
      const r = updateImpact(charts, flat, history, e.index)!;
      expect(r.before.rating).toBeGreaterThan(0);
      expect(r.before.rating).toBeLessThanOrEqual(r.now.rating);
    }
  });
});
