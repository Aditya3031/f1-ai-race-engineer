"use client";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
const Player = dynamic(() => import("@/components/replay/ReplayPlayer"), { ssr: false });
function Page() {
  const q = useSearchParams();
  return <Player year={Number(q.get("year") ?? 2024)} round={Number(q.get("round") ?? 14)} quality={(q.get("quality") as "high") ?? "high"} />;
}
export default function ReplayPage() { return <Suspense><Page /></Suspense>; }
