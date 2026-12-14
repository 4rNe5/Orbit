import { describe, expect, it } from "vitest";
import chartsJson from "../src/data/charts.json";
import { analyze, indexCharts } from "../src/lib/core/rating";
import type { Chart, ScoreMap } from "../src/lib/core/types";
import { verifiedStatus } from "../src/lib/verified";

const index = indexCharts(chartsJson as Chart[]);
const top = (chartsJson as Chart[]).filter((c) => !c.deleted && c.difficulty === "IV").sort((a, b) => b.constant - a.constant).slice(0, 45);
const fill = (score: number): ScoreMap => Object.fromEntries(top.map((c) => [c.id, { score, lamp: "none" as const }]));

describe("verified status", () => {
  const entered = fill(1_005_000);
  const a = analyze(index, entered);

  it("nothing verified", () => {
    const s = verifiedStatus(index, a, {});
    expect(s).toMatchObject({ rating: 0, count: 0, full: false });
    expect(s.uncovered).toHaveLength(a.best.length);
  });

  it("cloud save shows the same scores: fully verified", () => {
    const s = verifiedStatus(index, a, fill(1_005_000));
    expect(s.rating).toBe(a.rating);
    expect(s.full).toBe(true);
    expect(s.uncovered).toHaveLength(0);
  });

  it("cloud save shows higher scores: still verified", () => {
    const s = verifiedStatus(index, a, fill(1_008_000));
    expect(s.rating).toBeGreaterThan(a.rating);
    expect(s.full).toBe(true);
    expect(s.uncovered).toHaveLength(0);
  });

  it("one entered score above the cloud save: not verified, and it is named", () => {
    const bumped = { ...entered, [top[0].id]: { score: 1_010_000, lamp: "ap" as const } };
    const b = analyze(index, bumped);
    const s = verifiedStatus(index, b, entered);
    expect(s.full).toBe(false);
    expect(s.rating).toBe(a.rating);
    expect(s.rating).toBeLessThan(b.rating);
    expect(s.uncovered.map((r) => r.chart.id)).toEqual([top[0].id]);
  });

  it("a score typed in without any cloud record is uncovered", () => {
    const partial = { ...entered };
    delete partial[top[3].id];
    const s = verifiedStatus(index, a, partial);
    expect(s.full).toBe(false);
    expect(s.uncovered.map((r) => r.chart.id)).toEqual([top[3].id]);
  });
});
