"use client";

import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import RacePicker from "@/components/replay/RacePicker";
import type { QualityName } from "@/components/replay/engine/quality";

// The 3D engine is a large download, so it only loads once a race is chosen.
const ReplayPlayer = dynamic(() => import("@/components/replay/ReplayPlayer"), { ssr: false, loading: () => <div className="fixed inset-0 bg-[#0b0c0f]" /> });

function Page() {
  const q = useSearchParams();
  const year = Number(q.get("year")), round = Number(q.get("round")), t = q.get("t"), ql = q.get("quality");
  if (!year || !round) return <RacePicker />;
  return <ReplayPlayer key={`${year}-${round}`} year={year} round={round} quality={ql && ["low", "medium", "high", "ultra"].includes(ql) ? (ql as QualityName) : null} start={t !== null && Number.isFinite(Number(t)) ? Number(t) : null} />;
}

export default function ReplayPage() {
  return <Suspense><Page /></Suspense>;
}
