import { analyze, type ChartIndex } from "./core/rating";
import type { ChartResult, Lamp, RatingAnalysis, ScoreMap } from "./core/types";
import { selectAll, supabase } from "./supabase";

/**
 * Verified scores are what the game's cloud save showed when it was imported (public.verified_scores,
 * written only by the server). The verified rating is the rating of those scores alone; an entered
 * rating counts as verified when the verified rating is at least as high.
 */
export interface VerifiedStatus {
  /** Rating from the verified scores alone. */
  rating: number;
  /** Charts with a verified score. */
  count: number;
  /** The entered rating is fully backed by the cloud save. */
  full: boolean;
  /** Best-40 charts whose entered score is higher than the verified one (or has none). */
  uncovered: ChartResult[];
}

export function verifiedStatus(index: ChartIndex, analysis: RatingAnalysis, verified: ScoreMap): VerifiedStatus {
  const count = Object.keys(verified).length;
  const rating = count ? analyze(index, verified).rating : 0;
  const uncovered = analysis.best.filter((r) => (verified[r.chart.id]?.score ?? -1) < (r.score ?? 0));
  return { rating, count, full: count > 0 && analysis.played > 0 && rating >= analysis.rating, uncovered };
}

/** Verified scores of a user (own, or a public profile's). Empty when there are none or they can't be read. */
export async function loadVerified(userId: string): Promise<{ scores: ScoreMap; at: string | null }> {
  try {
    const rows = await selectAll<{ chart_id: string; score: number; lamp: Lamp; verified_at: string }>((from, to) =>
      supabase().from("verified_scores").select("chart_id, score, lamp, verified_at").eq("user_id", userId).order("chart_id").range(from, to),
    );
    const scores: ScoreMap = {};
    let at: string | null = null;
    for (const r of rows) {
      scores[r.chart_id] = { score: r.score, lamp: r.lamp };
      if (!at || r.verified_at > at) at = r.verified_at;
    }
    return { scores, at };
  } catch {
    return { scores: {}, at: null };
  }
}
