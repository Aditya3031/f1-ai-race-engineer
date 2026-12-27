"use client";
import { useEffect, useRef } from "react";
import type { Stage } from "../engine/stage";
import { fmtLap, lapAt } from "@/lib/replay/timing";
import type { ReplayDriver } from "@/lib/replay/types";

/** Live car data for the driver on screen. Written straight to the DOM each frame; React renders it once per driver. */
export function Telemetry({ stage, d, pos, t }: { stage: Stage; d: ReplayDriver; pos: number; t: number }) {
  const speed = useRef<HTMLSpanElement>(null), gear = useRef<HTMLSpanElement>(null), thr = useRef<HTMLDivElement>(null), brk = useRef<HTMLDivElement>(null), rpm = useRef<HTMLDivElement>(null), drs = useRef<HTMLSpanElement>(null), est = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const paint = () => {
      const c = stage.motion.byNumber.get(d.number);
      if (!c?.ok || !speed.current) return;
      speed.current.textContent = String(Math.round(c.speed));
      gear.current!.textContent = c.gear ? String(c.gear) : "N";
      thr.current!.style.transform = `scaleX(${Math.min(1, c.throttle / 100)})`;
      brk.current!.style.opacity = c.brake ? "1" : "0.12";
      rpm.current!.style.transform = `scaleX(${Math.min(1, Math.max(0, (c.rpm - 4000) / 8500))})`;
      drs.current!.style.opacity = c.drs ? "1" : "0.25";
      est.current!.style.display = c.measured ? "none" : "inline";
    };
    stage.painters.add(paint);
    return () => void stage.painters.delete(paint);
  }, [stage, d.number]);
  const { lap } = lapAt(d, t);
  const L = d.lap_start;
  const last = lap > 1 && L[lap - 1] != null ? L[lap - 1] - L[lap - 2] : null;
  const done = d.sectors[lap - 2]?.slice(0, 3);
  return (
    <section aria-label={`${d.name} car data`} className="w-[340px] max-w-[92vw] bg-black/70 text-neutral-100">
      <div className="flex items-center gap-3 px-3 pt-2">
        <span className="font-display text-3xl font-black italic leading-none" style={{ color: d.color }}>{d.number}</span>
        <div className="min-w-0 leading-tight">
          <div className="truncate font-display text-lg font-bold">{d.name}</div>
          <div className="truncate text-[12px] text-neutral-400">{d.team}</div>
        </div>
        <span className="ml-auto font-display text-2xl font-bold">P{pos}</span>
      </div>
      <div className="flex items-end gap-4 px-3 pb-2 pt-1.5">
        <div className="w-[74px] leading-none"><span ref={speed} className="font-display text-4xl font-bold tabular-nums">0</span><span className="ml-1 text-[11px] text-neutral-400">km/h</span></div>
        <div className="w-6 text-center font-display text-4xl font-bold leading-none"><span ref={gear}>N</span></div>
        <div className="flex-1 space-y-1 text-[11px] text-neutral-400">
          <Bar label="Throttle"><div ref={thr} className="h-full origin-left bg-emerald-400" /></Bar>
          <Bar label="Brake"><div ref={brk} className="h-full bg-red-500" /></Bar>
          <Bar label="Revs"><div ref={rpm} className="h-full origin-left bg-neutral-200" /></Bar>
        </div>
        <span ref={drs} className="bg-emerald-400 px-1.5 text-[12px] font-semibold text-black">DRS</span>
      </div>
      <div className="flex gap-4 border-t border-white/10 px-3 py-1.5 text-[12px] tabular-nums text-neutral-300">
        <span>Last lap <b className="font-semibold text-white">{fmtLap(last) || "–"}</b></span>
        {done?.some((s) => s != null) && <span className="hidden whitespace-pre text-neutral-400 sm:inline">{done.map((s, i) => `S${i + 1} ${s == null ? "–" : s.toFixed(1)}`).join("  ")}</span>}
        <span ref={est} className="ml-auto text-amber-300" title="The position feed has a hole here; the path is estimated from speed" style={{ display: "none" }}>Position estimated</span>
      </div>
    </section>
  );
}

const Bar = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex items-center gap-2"><span className="w-12">{label}</span><div className="h-[7px] flex-1 overflow-hidden bg-white/15">{children}</div></div>
);
