"use client";

import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import type { QualityName } from "@/components/replay/engine/quality";
import { START, type Options } from "@/lib/game/options";
import { cleanCode } from "@/lib/game/talk";

// The 3D engine is a large download, so it only loads in the browser and only on this page.
const Root = dynamic(() => import("@/components/game/Root"), { ssr: false, loading: () => <div className="fixed inset-0 bg-[#070809]" /> });

function Page() {
  const q = useSearchParams(), quality = q.get("quality"), [start] = useState<Options | null>(() => {
    // a link can lead straight to a session: /play?go=1&circuit=7&mode=race&weather=heavy
    if (!q.get("go")) return null;
    const o: Record<string, unknown> = { ...START };
    q.forEach((v, k) => { if (k in START) o[k] = typeof START[k as keyof Options] === "number" ? Number(v) : typeof START[k as keyof Options] === "boolean" ? v === "true" : v; });
    return o as unknown as Options;
  });
  return <Root start={start} join={cleanCode(q.get("join")) || null} quality={quality && ["low", "medium", "high", "ultra"].includes(quality) ? (quality as QualityName) : null} />;
}

export default function PlayPage() {
  return <Suspense><Page /></Suspense>;
}
