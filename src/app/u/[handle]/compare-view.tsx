"use client";

import { useMemo, useState } from "react";
import { Jacket } from "@/components/jacket";
import { SongButton } from "@/components/song-dialog";
import { Chip, DiffMark, Panel } from "@/components/ui";
import { compareScores, type Standing } from "@/lib/compare";
import type { ChartIndex } from "@/lib/core/rating";
import type { ScoreMap } from "@/lib/core/types";
import { fmtScore, fmtSigned } from "@/lib/format";
import { defineDict, useT } from "@/lib/i18n";

const T = defineDict({
  ko: {
    me: "나",
    gap: "레이팅 차이",
    combined: "상대 점수를 전부 따라잡으면",
    behind: "상대가 높음",
    ahead: "내가 높음",
    tied: "같은 점수",
    onlyTheirs: "상대만 플레이",
    onlyMine: "나만 플레이",
    all: "전체",
    filter: "보기",
    gain: "따라잡으면",
    none: "여기에 해당하는 채보가 없습니다.",
    capped: "위에서 {n}개만 보여줍니다.",
    lead: "따라잡았을 때 내 레이팅이 가장 많이 오르는 채보부터 나옵니다.",
  },
  ja: {
    me: "自分",
    gap: "レート差",
    combined: "相手のスコアにすべて追いつくと",
    behind: "相手が上",
    ahead: "自分が上",
    tied: "同スコア",
    onlyTheirs: "相手のみプレイ",
    onlyMine: "自分のみプレイ",
    all: "すべて",
    filter: "表示",
    gain: "追いつくと",
    none: "該当する譜面はありません。",
    capped: "上位 {n} 件のみ表示しています。",
    lead: "追いついたときに自分のレートが最も上がる譜面から並びます。",
  },
  zh: {
    me: "我",
    gap: "Rating 差",
    combined: "全部追上对方的分数后",
    behind: "对方更高",
    ahead: "我更高",
    tied: "分数相同",
    onlyTheirs: "仅对方游玩",
    onlyMine: "仅我游玩",
    all: "全部",
    filter: "显示",
    gain: "追上后",
    none: "没有符合条件的谱面。",
    capped: "仅显示前 {n} 个。",
    lead: "按追上后我的 Rating 提升最多的谱面排序。",
  },
});

type Filter = Standing | "all";
const ORDER: Filter[] = ["behind", "onlyTheirs", "ahead", "onlyMine", "tied", "all"];
const CAP = 150;
const signed3 = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toFixed(3)}`;

/** My scores against another traveler's, chart by chart. */
export function CompareView({ index, mine, theirs, name }: { index: ChartIndex; mine: ScoreMap; theirs: ScoreMap; name: string }) {
  const t = useT(T);
  const cmp = useMemo(() => compareScores(index, mine, theirs), [index, mine, theirs]);
  const [filter, setFilter] = useState<Filter>("behind");
  const rows = useMemo(() => (filter === "all" ? cmp.rows : cmp.rows.filter((r) => r.standing === filter)), [cmp, filter]);
  const gap = cmp.mine.rating - cmp.theirs.rating;
  const count = (f: Filter) => (f === "all" ? cmp.rows.length : cmp.counts[f]);

  return (
    <div>
      <Panel className="p-5 sm:p-6">
        <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
          <div>
            <div className="text-[13px] text-mist">{t("me")}</div>
            <div className="num mt-1 text-[26px] font-bold leading-none tracking-[-0.02em]">{cmp.mine.rating.toFixed(3)}</div>
          </div>
          <div>
            <div className="max-w-[12rem] truncate text-[13px] text-mist">{name}</div>
            <div className="num mt-1 text-[26px] font-bold leading-none tracking-[-0.02em]">{cmp.theirs.rating.toFixed(3)}</div>
          </div>
          <div>
            <div className="text-[13px] text-mist">{t("gap")}</div>
            <div className={`num mt-1 text-[20px] font-semibold leading-none ${gap > 0 ? "text-ok" : gap < 0 ? "text-danger" : "text-mist"}`}>{signed3(gap)}</div>
          </div>
          {cmp.combined > cmp.mine.rating && (
            <div className="min-w-0">
              <div className="truncate text-[13px] text-mist">{t("combined")}</div>
              <div className="num mt-1 text-[20px] font-semibold leading-none">
                {cmp.combined.toFixed(3)} <span className="text-[14px] text-ok">{signed3(cmp.combined - cmp.mine.rating)}</span>
              </div>
            </div>
          )}
        </div>
      </Panel>

      <div className="mt-4 flex flex-wrap gap-1.5" role="group" aria-label={t("filter")}>
        {ORDER.map((f) => (
          <Chip key={f} active={filter === f} onClick={() => setFilter(f)}>
            {t(f)} <span className="num opacity-70">{count(f).toLocaleString()}</span>
          </Chip>
        ))}
      </div>
      {filter === "behind" && rows.length > 0 && <p className="mt-2 text-[13px] text-mist">{t("lead")}</p>}

      {rows.length === 0 ? (
        <p className="mt-4 text-[13px] text-mist">{t("none")}</p>
      ) : (
        <ol className="mt-2 divide-y divide-line overflow-hidden rounded-[var(--radius-panel)] border border-line bg-paper">
          {rows.slice(0, CAP).map((r) => (
            <li key={r.chart.id} className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
              <SongButton songId={r.chart.songId} label={r.chart.title} className="group flex min-w-0 flex-1 items-center gap-3">
                <Jacket songId={r.chart.songId} title={r.chart.songTitle || r.chart.title} difficulty={r.chart.difficulty} rounded="rounded-[6px]" className="w-10 ring-1 ring-inset ring-line" thumb />
                <div className="min-w-0 flex-1">
                  <DiffMark d={r.chart.difficulty} constant={r.chart.constant} />
                  <div className="mt-0.5 truncate text-[14px] font-medium group-hover:text-accent">{r.chart.title}</div>
                </div>
              </SongButton>
              <div className="shrink-0 text-right">
                <div className="num text-[14px]">
                  <span className={r.standing === "ahead" || r.standing === "onlyMine" ? "font-semibold" : ""}>{fmtScore(r.mine)}</span>
                  <span className="px-1 text-mist">:</span>
                  <span className={r.standing === "behind" || r.standing === "onlyTheirs" ? "font-semibold" : ""}>{fmtScore(r.theirs)}</span>
                </div>
                <div className="num text-[12px]">
                  {r.mine !== null && r.theirs !== null && r.diff !== 0 && <span className={r.diff > 0 ? "text-ok" : "text-danger"}>{fmtSigned(r.diff)}</span>}
                  {r.gain > 0 && (
                    <span className="ml-2 font-semibold text-orbit">
                      {t("gain")} +{r.gain.toFixed(3)}
                    </span>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
      {rows.length > CAP && <p className="mt-3 text-[12px] text-mist">{t("capped", { n: CAP })}</p>}
    </div>
  );
}
