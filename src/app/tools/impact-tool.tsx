"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/app-provider";
import { Jacket } from "@/components/jacket";
import { SongButton } from "@/components/song-dialog";
import { Button, ButtonLink, DiffMark, Empty, Loading, Panel, Segmented } from "@/components/ui";
import type { ChartResult } from "@/lib/core/types";
import { loadConstantHistory, type ConstantHistory } from "@/lib/data/charts";
import { fmtScore } from "@/lib/format";
import { defineDict, useT } from "@/lib/i18n";
import { pastEras, updateImpact, type ChangedChart } from "@/lib/impact";

const T = defineDict({
  ko: {
    lead: "점수는 그대로 두고, 업데이트 직전 정수와 지금 정수로 레이팅을 각각 계산해 비교합니다. 정수 기록은 IV·IV-α만 있어서 I~III의 정수 변동은 반영되지 않습니다.",
    era: "기준 업데이트",
    before: "v{v} 직전",
    rebalanced: "정수 변동 후",
    now: "신곡 포함 (지금)",
    noScores: "점수를 넣으면 업데이트가 내 레이팅에 준 영향을 계산합니다",
    enter: "점수 입력하기",
    import: "가져오기",
    changedTitle: "정수가 바뀐 채보 {n}개",
    changedNone: "이 업데이트 이후 정수가 바뀐 IV·IV-α 채보가 없습니다.",
    played: "플레이한 채보 {n}개",
    unplayed: "플레이하지 않은 채보 {n}개 보기",
    unplayedHide: "플레이하지 않은 채보 접기",
    noPlayed: "정수가 바뀐 채보 중 플레이한 것이 없습니다.",
    best: "B40",
    entered: "B40 진입",
    left: "B40 이탈",
    constant: "정수",
    single: "단곡 레이팅",
    addedTitle: "B40에 들어온 신곡 {n}개",
    addedNone: "v{v} 이후 나온 채보 {n}개 중 B40에 들어온 것이 없습니다.",
    pushedTitle: "밀려난 채보",
  },
  ja: {
    lead: "スコアはそのままに、アップデート直前の定数と現在の定数でレートをそれぞれ計算して比べます。定数の記録は IV・IV-α のみのため、I〜III の定数変更は反映されません。",
    era: "基準のアップデート",
    before: "v{v} 直前",
    rebalanced: "定数変更後",
    now: "新曲込み (現在)",
    noScores: "スコアを入力すると、アップデートがレートに与えた影響を計算します",
    enter: "スコアを入力する",
    import: "インポート",
    changedTitle: "定数が変わった譜面 {n}件",
    changedNone: "このアップデート以降、定数が変わった IV・IV-α 譜面はありません。",
    played: "プレイ済み {n}件",
    unplayed: "未プレイの {n}件を表示",
    unplayedHide: "未プレイの譜面を閉じる",
    noPlayed: "定数が変わった譜面のうち、プレイ済みのものはありません。",
    best: "B40",
    entered: "B40 入り",
    left: "B40 落ち",
    constant: "定数",
    single: "単曲レート",
    addedTitle: "B40 に入った新曲 {n}件",
    addedNone: "v{v} 以降に追加された {n}譜面のうち、B40 に入ったものはありません。",
    pushedTitle: "押し出された譜面",
  },
  zh: {
    lead: "分数保持不变，分别用更新前的定数和当前定数计算 Rating 并比较。定数记录只包含 IV·IV-α，I～III 的定数变化不会计入。",
    era: "基准更新",
    before: "v{v} 之前",
    rebalanced: "定数调整后",
    now: "含新曲 (当前)",
    noScores: "录入分数后，会计算更新对你 Rating 的影响",
    enter: "去录入分数",
    import: "导入",
    changedTitle: "定数变化的谱面 {n} 个",
    changedNone: "此更新之后没有定数变化的 IV·IV-α 谱面。",
    played: "已游玩 {n} 个",
    unplayed: "显示未游玩的 {n} 个",
    unplayedHide: "收起未游玩的谱面",
    noPlayed: "定数变化的谱面中没有已游玩的。",
    best: "B40",
    entered: "进入 B40",
    left: "掉出 B40",
    constant: "定数",
    single: "单曲 Rating",
    addedTitle: "进入 B40 的新曲 {n} 个",
    addedNone: "v{v} 之后新增的 {n} 个谱面中没有进入 B40 的。",
    pushedTitle: "被挤出的谱面",
  },
});

const signed = (v: number, digits = 3) => `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toFixed(digits)}`;
const tone = (v: number) => (v > 0 ? "text-ok" : v < 0 ? "text-danger" : "text-mist");

function Step({ label, rating, delta }: { label: string; rating: number; delta?: number }) {
  return (
    <div className="min-w-0">
      <div className="text-[13px] text-mist">{label}</div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
        <span className="num text-[26px] font-bold leading-none tracking-[-0.02em]">{rating.toFixed(3)}</span>
        {delta !== undefined && <span className={`num text-[14px] font-semibold ${tone(delta)}`}>{signed(delta)}</span>}
      </div>
    </div>
  );
}

function ChangedRow({ c }: { c: ChangedChart }) {
  const t = useT(T);
  const d = c.to - c.from;
  const mark = c.bestFrom && c.bestTo ? t("best") : c.bestTo ? t("entered") : c.bestFrom ? t("left") : null;
  return (
    <li className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
      <SongButton songId={c.chart.songId} label={c.chart.title} className="group flex min-w-0 flex-1 items-center gap-3">
        <Jacket songId={c.chart.songId} title={c.chart.songTitle || c.chart.title} difficulty={c.chart.difficulty} rounded="rounded-[6px]" className="w-10 ring-1 ring-inset ring-line" thumb />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <DiffMark d={c.chart.difficulty} compact />
            {mark && <span className={`rounded-[4px] px-1 text-[11px] font-semibold ${c.bestTo ? "bg-accent-soft text-accent" : "bg-line text-mist"}`}>{mark}</span>}
          </div>
          <div className="mt-0.5 truncate text-[14px] font-medium group-hover:text-accent">{c.chart.title}</div>
        </div>
      </SongButton>
      <div className="w-[104px] shrink-0 text-right">
        <div className="num text-[14px]">
          {c.from.toFixed(1)} <span className="text-mist">→</span> <span className="font-semibold">{c.to.toFixed(1)}</span>
        </div>
        <div className={`num text-[12px] font-semibold ${tone(d)}`}>{signed(d, 1)}</div>
      </div>
      {c.score !== null && (
        <div className="hidden w-[150px] shrink-0 text-right sm:block">
          <div className="num text-[14px]">
            {c.ratingFrom.toFixed(3)} <span className="text-mist">→</span> {c.ratingTo.toFixed(3)}
          </div>
          <div className="num text-[12px] text-mist">{fmtScore(c.score)}</div>
        </div>
      )}
    </li>
  );
}

function ResultRow({ r }: { r: ChartResult }) {
  return (
    <li className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
      <SongButton songId={r.chart.songId} label={r.chart.title} className="group flex min-w-0 flex-1 items-center gap-3">
        <Jacket songId={r.chart.songId} title={r.chart.songTitle || r.chart.title} difficulty={r.chart.difficulty} rounded="rounded-[6px]" className="w-10 ring-1 ring-inset ring-line" thumb />
        <div className="min-w-0 flex-1">
          <DiffMark d={r.chart.difficulty} constant={r.chart.constant} />
          <div className="mt-0.5 truncate text-[14px] font-medium group-hover:text-accent">{r.chart.title}</div>
        </div>
      </SongButton>
      <div className="shrink-0 text-right">
        <div className="num text-[14px] font-semibold">{r.effective.toFixed(3)}</div>
        <div className="num text-[12px] text-mist">{fmtScore(r.score)}</div>
      </div>
    </li>
  );
}

const listClass = "mt-2 divide-y divide-line overflow-hidden rounded-[var(--radius-panel)] border border-line bg-paper";

export function ImpactTool() {
  const { charts, scores, analysis } = useApp();
  const t = useT(T);
  const [history, setHistory] = useState<ConstantHistory | null>(null);
  const [era, setEra] = useState<number | null>(null);
  const [showUnplayed, setShowUnplayed] = useState(false);

  useEffect(() => {
    loadConstantHistory()
      .then((h) => setHistory(h ?? { eras: [], rows: [] }))
      .catch(() => setHistory({ eras: [], rows: [] }));
  }, []);

  const eras = useMemo(() => (history ? pastEras(history) : []), [history]);
  const picked = era ?? eras.at(-1)?.index ?? null;
  const impact = useMemo(() => (history && picked !== null ? updateImpact(charts, scores, history, picked) : null), [charts, scores, history, picked]);

  if (!history) return <Loading />;
  if (!analysis?.played)
    return (
      <Empty
        title={t("noScores")}
        action={
          <span className="flex gap-2">
            <ButtonLink href="/scores" variant="primary">
              {t("enter")}
            </ButtonLink>
            <ButtonLink href="/import">{t("import")}</ButtonLink>
          </span>
        }
      />
    );
  if (!impact || picked === null) return <Empty title={t("changedNone")} />;

  const played = impact.changed.filter((c) => c.score !== null);
  const unplayed = impact.changed.filter((c) => c.score === null);

  return (
    <div>
      <Panel className="p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-2xl text-[13px] leading-relaxed text-mist">{t("lead")}</p>
          <Segmented label={t("era")} value={String(picked)} onChange={(v) => setEra(Number(v))} options={[...eras].reverse().map((e) => ({ value: String(e.index), label: `v${e.version}` }))} />
        </div>
        <div className="mt-5 grid gap-5 border-t border-line pt-5 sm:grid-cols-3">
          <Step label={t("before", { v: impact.version })} rating={impact.before.rating} />
          <Step label={t("rebalanced")} rating={impact.rebalanced.rating} delta={impact.rebalanced.rating - impact.before.rating} />
          <Step label={t("now")} rating={impact.now.rating} delta={impact.now.rating - impact.rebalanced.rating} />
        </div>
      </Panel>

      <h2 className="mt-7 text-[15px] font-semibold">{t("changedTitle", { n: impact.changed.length })}</h2>
      {impact.changed.length === 0 ? (
        <p className="mt-2 text-[13px] text-mist">{t("changedNone")}</p>
      ) : (
        <>
          <p className="mt-1 text-[13px] text-mist">{played.length ? t("played", { n: played.length }) : t("noPlayed")}</p>
          {played.length > 0 && (
            <ol className={listClass}>
              {played.map((c) => (
                <ChangedRow key={c.chart.id} c={c} />
              ))}
            </ol>
          )}
          {unplayed.length > 0 && (
            <>
              <Button size="sm" className="mt-3" aria-expanded={showUnplayed} onClick={() => setShowUnplayed((v) => !v)}>
                {showUnplayed ? t("unplayedHide") : t("unplayed", { n: unplayed.length })}
              </Button>
              {showUnplayed && (
                <ol className={listClass}>
                  {unplayed.map((c) => (
                    <ChangedRow key={c.chart.id} c={c} />
                  ))}
                </ol>
              )}
            </>
          )}
        </>
      )}

      <h2 className="mt-7 text-[15px] font-semibold">{t("addedTitle", { n: impact.added.length })}</h2>
      {impact.added.length === 0 ? (
        <p className="mt-2 text-[13px] text-mist">{t("addedNone", { v: impact.version, n: impact.newCharts })}</p>
      ) : (
        <div className="grid gap-x-4 lg:grid-cols-2">
          <ol className={listClass}>
            {impact.added.map((r) => (
              <ResultRow key={r.chart.id} r={r} />
            ))}
          </ol>
          {impact.pushedOut.length > 0 && (
            <div>
              <h3 className="mt-3 text-[13px] text-mist lg:hidden">{t("pushedTitle")}</h3>
              <ol className={listClass} aria-label={t("pushedTitle")}>
                {impact.pushedOut.map((r) => (
                  <ResultRow key={r.chart.id} r={r} />
                ))}
              </ol>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
