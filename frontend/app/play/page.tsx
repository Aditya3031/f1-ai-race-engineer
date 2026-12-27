"use client";

import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import type { Page as MenuPage } from "@/components/game/menu/Menu";
import type { QualityName } from "@/components/replay/engine/quality";
import { START, type Options } from "@/lib/game/options";

// The 3D engine is a large download, so it only loads in the browser and only on this page.
const dark = () => <div className="fixed inset-0 bg-[#070809]" />;
const Game = dynamic(() => import("@/components/game/Game"), { ssr: false, loading: dark });
const Menu = dynamic(() => import("@/components/game/menu/Menu"), { ssr: false, loading: dark });

function Page() {
  const q = useSearchParams(), [from, setFrom] = useState<MenuPage>("home"), [playing, setPlaying] = useState<Options | null>(() => {
    // a link can lead straight to a session: /play?go=1&circuit=7&mode=race&weather=heavy
    if (!q.get("go")) return null;
    const o: Record<string, unknown> = { ...START };
    q.forEach((v, k) => { if (k in START) o[k] = typeof START[k as keyof Options] === "number" ? Number(v) : typeof START[k as keyof Options] === "boolean" ? v === "true" : v; });
    return o as unknown as Options;
  });
  const quality = q.get("quality");
  if (playing) return <Game options={playing} quality={quality && ["low", "medium", "high", "ultra"].includes(quality) ? (quality as QualityName) : null} onExit={() => setPlaying(null)} />;
  return <Menu page={from} onStart={(o, p) => { setFrom(p); setPlaying(o); }} />;
}

export default function PlayPage() {
  return <Suspense><Page /></Suspense>;
}
