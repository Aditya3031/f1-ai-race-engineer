"use client";
/** What stands on the screen while a moment is shown again: its name, how slowly it runs, how much is left, and the way out. */
import { useRef, useState } from "react";
import type { Cam } from "@/lib/game/highlights";
import type { GameStage } from "../engine/stage";
import { loadMapping } from "../input";
import { keyName } from "../Ready";
import { usePaint } from "./Hud";

const FROM: Record<Cam, string> = { tv: "From beside the road", close: "Close up", tcam: "From the car", chase: "From behind", grid: "From the front of the grid" };

export function Rerun({ stage, back }: { stage: GameStage; back: string }) {
  const [, set] = useState(0), bar = useRef<HTMLDivElement>(null), at = useRef(0), keys = useRef(loadMapping().keys);
  usePaint(stage, () => {
    if (bar.current && stage.again) bar.current.style.transform = `scaleX(${stage.again.share})`;
    const n = performance.now();
    if (n - at.current > 120) { at.current = n; set((x) => x + 1); }
  });
  const a = stage.again;
  if (!a) return null;
  const { clip, pass } = a.now, slow = a.pace < 0.92, key = (c: string) => <kbd className="mr-1.5 bg-white px-1.5 font-sans text-[14px] font-semibold text-black">{keyName(c)}</kbd>;
  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex select-none flex-col justify-between text-white">
      <div className="h-[8vh] bg-black" />
      <div className="relative flex h-[13vh] min-h-[84px] items-center gap-8 bg-black px-6 sm:px-12">
        <div className="absolute inset-x-0 top-0 h-[3px] bg-white/20"><div ref={bar} className="h-full origin-left bg-signal" />{a.list.slice(1).map((_, i) => <i key={i} className="absolute top-0 h-full w-[3px] bg-black" style={{ left: `${((i + 1) / a.list.length) * 100}%` }} />)}</div>
        <div className="min-w-0 flex-1" role="status"><p className="truncate font-display text-[30px] font-black leading-none sm:text-[44px]">{clip.title}</p><p className="mt-1.5 text-[15px] text-neutral-300">{FROM[pass.cam]}{slow ? `, slowed down to ${Math.round(a.pace * 100)}%` : ""}</p></div>
        <div className="pointer-events-auto flex shrink-0 flex-wrap items-center gap-x-6 gap-y-1 text-[15px]">
          <button type="button" className="hover:underline" onClick={() => stage.again?.skip()}>{key(keys.current.drs[0])}{a.k + 1 < a.list.length ? "Next" : "End"}</button>
          <button type="button" className="hover:underline" onClick={() => stage.again?.stop()}>{key(keys.current.pause[0])}{back}</button>
        </div>
      </div>
    </div>
  );
}
