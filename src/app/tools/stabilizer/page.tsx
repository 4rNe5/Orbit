import type { Metadata } from "next";
import { Stabilizer } from "./stabilizer";

export const metadata: Metadata = {
  title: "영상 안정화",
  description:
    "Rotaeno 스트리밍 모드로 녹화한 플레이 영상을 회전 없이 고정된 화면으로 바꿉니다. 브라우저 안에서만 처리 · Rotaeno 配信モード録画の回転補正 · Rotaeno 直播模式录像稳定",
};

export default function StabilizerPage() {
  return <Stabilizer />;
}
