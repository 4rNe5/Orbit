import { describe, expect, it } from "vitest";
import chartsJson from "../src/data/charts.json";
import { compareScores } from "../src/lib/compare";
import { analyze, indexCharts } from "../src/lib/core/rating";
import type { Chart, ScoreMap } from "../src/lib/core/types";

const charts = (chartsJson as Chart[]).filter((c) => !c.deleted);
const index = indexCharts(chartsJson as Chart[]);
const top = [...charts].filter((c) => c.difficulty === "IV").sort((a, b) => b.constant - a.constant);
const fill = (list: Chart[], score: number): ScoreMap => Object.fromEntries(list.map((c) => [c.id, { score, lamp: "none" as const }]));

describe("compare", () => {
  const mine = { ...fill(top.slice(0, 50), 1_000_000), [top[60].id]: { score: 990_000, lamp: "none" as const } };
  const theirs = { ...fill(top.slice(0, 50), 1_000_000), [top[0].id]: { score: 1_008_000, lamp: "none" as const }, [top[1].id]: { score: 995_000, lamp: "none" as const }, [top[70].id]: { score: 1_010_000, lamp: "ap" as const } };
  const r = compareScores(index, mine, theirs);

  it("classifies every chart either of us played", () => {
    expect(r.counts).toEqual({ behind: 1, ahead: 1, tied: 48, onlyTheirs: 1, onlyMine: 1 });
    expect(r.rows).toHaveLength(52);
    const by = Object.fromEntries(r.rows.map((x) => [x.chart.id, x]));
    expect(by[top[0].id]).toMatchObject({ standing: "behind", diff: -8000, mine: 1_000_000, theirs: 1_008_000 });
    expect(by[top[1].id]).toMatchObject({ standing: "ahead", diff: 5000, gain: 0 });
    expect(by[top[60].id]).toMatchObject({ standing: "onlyMine", theirs: null, gain: 0 });
    expect(by[top[70].id]).toMatchObject({ standing: "onlyTheirs", mine: null, diff: -1_010_000 });
  });

  it("gain is the real rating change from matching their score", () => {
    for (const row of r.rows.filter((x) => x.gain > 0)) {
      const after = analyze(index, { ...mine, [row.chart.id]: { score: row.theirs!, lamp: "none" } });
      expect(row.gain).toBeCloseTo((after.totalMicro - r.mine.totalMicro) / 1e6, 9);
    }
    expect(r.rows.filter((x) => x.gain > 0).map((x) => x.chart.id).sort()).toEqual([top[0].id, top[70].id].sort());
    // sorted by gain, so the rows worth chasing come first
    expect(r.rows[0].gain).toBeGreaterThanOrEqual(r.rows[1].gain);
    expect(r.rows[2].gain).toBe(0);
  });

  it("combined = my rating with the better score on every chart", () => {
    const best: ScoreMap = { ...mine, [top[0].id]: { score: 1_008_000, lamp: "none" }, [top[70].id]: { score: 1_010_000, lamp: "none" } };
    expect(r.combined).toBe(analyze(index, best).rating);
    expect(r.combined).toBeGreaterThan(r.mine.rating);
    expect(r.mine.rating).toBe(analyze(index, mine).rating);
    expect(r.theirs.rating).toBe(analyze(index, theirs).rating);
  });

  it("identical scores: nothing to chase", () => {
    const same = compareScores(index, mine, mine);
    expect(same.counts.tied).toBe(51);
    expect(same.rows.every((x) => x.gain === 0 && x.diff === 0)).toBe(true);
    expect(same.combined).toBe(same.mine.rating);
  });
});
