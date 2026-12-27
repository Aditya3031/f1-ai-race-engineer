"use client";

import { useEffect, useRef, useState } from "react";
import { RaceClock } from "@/lib/replay/clock";
import { ReplayData } from "@/lib/replay/data";
import { Stage } from "./engine/stage";
import { QUALITY, type QualityName } from "./engine/quality";

export default function ReplayPlayer({ year, round, quality }: { year: number; round: number; quality: QualityName }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [msg, setMsg] = useState("Loading");
  useEffect(() => {
    let stage: Stage | null = null, dead = false;
    const el = canvas.current!, host = box.current!;
    (async () => {
      const data = await ReplayData.load(year, round, setMsg);
      if (dead) return;
      const clock = new RaceClock(data.manifest.t_min, data.manifest.t_max);
      const s = await Stage.create(el, data, clock, QUALITY[quality], setMsg);
      if (dead) return s.dispose();
      stage = s;
      const fit = () => s.resize(host.clientWidth, host.clientHeight);
      fit();
      s.start();
      clock.set({ playing: true });
      setMsg("");
      Object.assign(window, { replay: { stage: s, clock, data } });
    })().catch((e) => { console.error(e); setMsg(String(e.message)); });
    return () => { dead = true; stage?.dispose(); };
  }, [year, round, quality]);
  return <div ref={box} className="fixed inset-0 bg-black"><canvas ref={canvas} className="h-full w-full block" /><div className="absolute left-6 bottom-6">{msg}</div></div>;
}
