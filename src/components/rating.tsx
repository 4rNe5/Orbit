"use client";

import { defineDict, useLocale, useT } from "@/lib/i18n";
import { tierOf, tierRange, tierStyle } from "@/lib/tiers";
import { cx } from "./ui";

const T = defineDict({
  ko: { alt: "레이팅 휘장 ({range})", title: "레이팅 휘장 · {range}", verified: "인증", verifiedTitle: "게임 클라우드 세이브에서 읽은 점수만으로 이 레이팅이 나옵니다", partial: "인증 {r}", partialTitle: "게임 클라우드 세이브에서 읽은 점수만으로 계산한 레이팅" },
  ja: { alt: "レートエンブレム ({range})", title: "レートエンブレム · {range}", verified: "認証", verifiedTitle: "ゲームのクラウドセーブから読み取ったスコアだけでこのレートになります", partial: "認証 {r}", partialTitle: "ゲームのクラウドセーブから読み取ったスコアだけで計算したレート" },
  zh: { alt: "Rating 徽标 ({range})", title: "Rating 徽标 · {range}", verified: "已认证", verifiedTitle: "仅用从游戏云存档读取的分数即可得到此 Rating", partial: "认证 {r}", partialTitle: "仅用从游戏云存档读取的分数计算的 Rating" },
});

/** The in-game rating emblem for this rating. */
export function TierBadge({ rating, size = 28, className }: { rating: number; size?: number; className?: string }) {
  const t = tierOf(rating);
  const tr = useT(T);
  const range = tierRange(t, useLocale());
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={t.icon}
      alt={tr("alt", { range })}
      title={tr("title", { range })}
      width={size}
      height={size}
      className={cx("inline-block shrink-0 object-contain [filter:drop-shadow(0_0_1px_rgb(0_0_0/0.55))_drop-shadow(0_1px_2px_rgb(0_0_0/0.3))]", className)}
      style={{ width: size, height: size }}
    />
  );
}

/** Rating numeral painted with its tier's emblem colours. */
export function RatingNumber({ rating, digits = 3, className }: { rating: number; digits?: number; className?: string }) {
  return (
    <span className={cx("num tier-text", className)} style={tierStyle(rating)}>
      {rating.toFixed(digits)}
    </span>
  );
}

/**
 * Verification next to a rating: a check when the verified rating (cloud-save scores only) backs the
 * shown rating in full, the verified rating itself when it is lower, nothing when nothing was verified.
 */
export function VerifiedMark({ rating, verified, className }: { rating: number; verified: number | null | undefined; className?: string }) {
  const t = useT(T);
  if (verified === null || verified === undefined) return null;
  if (verified >= rating)
    return (
      <span title={t("verifiedTitle")} className={cx("inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[12px] font-semibold text-ok", className)}>
        <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden>
          <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M4.8 8.3l2.2 2.2 4.2-4.6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {t("verified")}
      </span>
    );
  return (
    <span title={t("partialTitle")} className={cx("num shrink-0 whitespace-nowrap text-[12px] text-mist", className)}>
      {t("partial", { r: verified.toFixed(3) })}
    </span>
  );
}
