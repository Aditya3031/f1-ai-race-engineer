"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { RaceClock } from "@/lib/replay/clock";
import type { Stage } from "../engine/stage";
import { fmtTime } from "@/lib/replay/timing";
import type { Manifest } from "@/lib/replay/types";

const FLAG: Record<string, string> = { SC: "#f5b301", VSC: "#f5b301", RED: "#e0232b", YELLOW: "#f5e04a" };

export function Timeline({ m, clock, stage }: { m: Manifest; clock: RaceClock; stage: Stage }) {
  const bar = useRef<HTMLDivElement>(null), head = useRef<HTMLDivElement>(null), fill = useRef<HTMLDivElement>(null), time = useRef<HTMLSpanElement>(null);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const span = m.t_max - m.t_min;
  const pct = (t: number) => ((t - m.t_min) / span) * 100;
  const code = useMemo(() => new Map(m.drivers.map((d) => [d.number, d.code])), [m]);
  const passes = useMemo(() => m.overtakes.filter((o) => o.kind === "track" && (o.pos ?? 99) <= 10), [m]);
  const spans = useMemo(() => m.status.map(([t, s], i) => ({ s, a: t, b: m.status[i + 1]?.[0] ?? m.t_max })).filter((x) => FLAG[x.s]), [m]);
  useEffect(() => {
    let shown = "";
    const paint = () => {
      const p = pct(clock.t);
      if (!head.current) return;
      head.current.style.left = `${p}%`;
      fill.current!.style.transform = `scaleX(${p / 100})`;
      const s = fmtTime(clock.t);
      if (s !== shown) { shown = s; time.current!.textContent = s; bar.current!.setAttribute("aria-valuenow", String(Math.round(clock.t))); bar.current!.setAttribute("aria-valuetext", s); }
    };
    stage.painters.add(paint);
    return () => void stage.painters.delete(paint);
  });
  const at = (e: { clientX: number }) => {
    const r = bar.current!.getBoundingClientRect();
    return m.t_min + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * span;
  };
  const near = hover && passes.reduce<(typeof passes)[number] | null>((b, o) => (Math.abs(o.t - hover.t) < span * 0.004 && (!b || Math.abs(o.t - hover.t) < Math.abs(b.t - hover.t)) ? o : b), null);
  const status = hover && spans.find((s) => hover.t >= s.a && hover.t <= s.b);
  return (
    <div className="flex items-center gap-3">
      <span ref={time} className="w-16 text-right text-[13px] tabular-nums text-neutral-200">0:00</span>
      <div
        ref={bar} role="slider" tabIndex={0} aria-label="Race time" aria-valuemin={Math.round(m.t_min)} aria-valuemax={Math.round(m.t_max)} aria-valuenow={0}
        className="group relative h-7 flex-1 cursor-pointer touch-none"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); clock.seek(at(e)); }}
        onPointerMove={(e) => { const t = at(e); setHover({ x: pct(t), t }); if (e.buttons & 1) clock.seek(t); }}
        onPointerLeave={() => setHover(null)}
      >
        <div className="absolute inset-x-0 top-[11px] h-[5px] overflow-hidden bg-white/25">
          <div ref={fill} className="absolute inset-0 origin-left bg-white" />
        </div>
        {spans.map((s, i) => <div key={i} className="absolute top-[8px] h-[3px]" style={{ left: `${pct(s.a)}%`, width: `${Math.max(0.15, pct(s.b) - pct(s.a))}%`, background: FLAG[s.s] }} />)}
        {passes.map((o, i) => <div key={i} className="absolute top-[18px] h-[5px] w-px bg-neutral-300/80" style={{ left: `${pct(o.t)}%` }} />)}
        <div ref={head} className="absolute top-[5px] h-[17px] w-[3px] -translate-x-1/2 bg-signal" />
        {hover && (
          <div className="pointer-events-none absolute bottom-8 -translate-x-1/2 whitespace-nowrap bg-black/90 px-2 py-1 text-[12px] text-neutral-100" style={{ left: `clamp(60px, ${hover.x}%, calc(100% - 60px))` }}>
            {fmtTime(hover.t)}{near ? ` · ${code.get(near.by)} passes ${code.get(near.on)} for P${near.pos}` : status ? ` · ${LABEL[status.s]}` : ""}
          </div>
        )}
      </div>
      <span className="w-14 text-[13px] tabular-nums text-neutral-400">{fmtTime(m.t_max)}</span>
    </div>
  );
}
export const LABEL: Record<string, string> = { GRID: "On the grid", GREEN: "Green flag", YELLOW: "Yellow flag", SC: "Safety car", VSC: "Virtual safety car", RED: "Red flag", FINISHED: "Chequered flag" };
