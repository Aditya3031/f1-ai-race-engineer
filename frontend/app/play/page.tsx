"use client";

import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import type { QualityName } from "@/components/replay/engine/quality";
import { START, type Options } from "@/lib/game/options";

// The 3D engine is a large download, so it only loads once somebody drives.
const Game = dynamic(() => import("@/components/game/Game"), { ssr: false, loading: () => <div className="fixed inset-0 bg-[#0b0c0f]" /> });

function Page() {
  const q = useSearchParams(), [playing, setPlaying] = useState<Options | null>(() => {
    if (!q.get("go")) return null;
    const o: Record<string, unknown> = { ...START };
    q.forEach((v, k) => { if (k in START) o[k] = typeof START[k as keyof Options] === "number" ? Number(v) : typeof START[k as keyof Options] === "boolean" ? v === "true" : v; });
    return o as unknown as Options;
  });
  const quality = q.get("quality");
  if (playing) return <Game options={playing} quality={quality && ["low", "medium", "high", "ultra"].includes(quality) ? (quality as QualityName) : null} onExit={() => setPlaying(null)} />;
  return <main className="p-10"><button onClick={() => setPlaying(START)}>Drive</button></main>;
}

export default function PlayPage() {
  return <Suspense><Page /></Suspense>;
}
