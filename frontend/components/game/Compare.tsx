"use client";
/** Two laps laid over each other: who was faster where, and why. */
import { useMemo, useState } from "react";
import type { Session } from "@/lib/game/session";
import { CELL, type Tape, type Trace } from "@/lib/game/tape";
import { teamOf } from "@/lib/game/teams";
import { lapText } from "./hud/Hud";

const W = 1000;
const line = (v: ArrayLike<number>, y: (v: number) => number) => { let d = ""; for (let i = 0; i < v.length; i++) d += `${i ? "L" : "M"}${((i / (v.length - 1)) * W).toFixed(1)} ${y(v[i]).toFixed(1)}`; return d; };

export function Compare({ session, tape, me }: { session: Session; tape: Tape; me: number }) {
  const mine = tape.best(me), others = session.order.filter((e) => e.id !== me && tape.best(e.id));
  // first the team-mate, who has the same car; else whoever was quickest
  const mate = others.find((e) => e.racer.team === session.entries[me].racer.team), quick = [...others].sort((a, b) => tape.best(a.id)!.time - tape.best(b.id)!.time)[0];
  const [with_, setWith] = useState<number | null>(null), [at, setAt] = useState<number | null>(null), other = session.entries[with_ ?? mate?.id ?? quick?.id ?? -1], theirs = other ? tape.best(other.id) : null;
  const drawn = useMemo(() => {
    if (!mine) return null;
    const top = 350, ys = (v: number) => 250 - (Math.min(top, v * 3.6) / top) * 240, gap = theirs ? Float32Array.from(mine.t, (t, i) => t - theirs.t[i]) : null, most = gap ? Math.max(0.1, ...gap.map(Math.abs)) : 1;
    const use = (t: Trace) => line(Float32Array.from(t.gas, (g, i) => g - t.stop[i]), (v) => 40 - v * 34);
    return { a: line(mine.v, ys), b: theirs ? line(theirs.v, ys) : "", ga: use(mine), gb: theirs ? use(theirs) : "", gap, most, d: gap ? line(gap, (v) => 45 + (v / most) * 38) : "" };
  }, [mine, theirs]);
  if (!mine || !drawn) return <p className="mt-7 text-lg text-neutral-300">You have no complete lap that counts, so there is nothing to compare.</p>;
  const colour = other ? (teamOf(other.racer.team) === teamOf(session.entries[me].racer.team) ? "#ffd23f" : teamOf(other.racer.team).color) : "#fff", k = at === null ? null : Math.min(tape.n - 1, Math.max(0, Math.round(at * (tape.n - 1)))), f = session.track.facts;
  const turns = f.sectors.map((s) => (s / session.track.length) * W);
  return (
    <div className="mt-6 max-w-6xl">
      <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
        <p className="font-display text-[26px] font-bold leading-none"><span className="mr-2 inline-block h-1 w-7 bg-white align-middle" />You <span className="tabular-nums">{lapText(mine.time)}</span></p>
        {other && theirs && <p className="font-display text-[26px] font-bold leading-none"><span className="mr-2 inline-block h-1 w-7 align-middle" style={{ background: colour }} />{other.racer.name} <span className="tabular-nums">{lapText(theirs.time)}</span></p>}
        {others.length > 1 && <label className="text-[14px] text-neutral-300">Compare with <select value={other?.id} onChange={(e) => setWith(Number(e.target.value))} className="ml-1 bg-[#1b1d22] px-2 py-1.5 text-[15px] text-white">{others.map((e) => <option key={e.id} value={e.id}>{e.racer.name}, {lapText(tape.best(e.id)!.time)}</option>)}</select></label>}
      </div>
      <div className="relative mt-5" onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))); }} onPointerLeave={() => setAt(null)}>
        <svg viewBox={`0 0 ${W} 256`} preserveAspectRatio="none" className="block h-[clamp(160px,30vh,320px)] w-full bg-black/45" role="img" aria-label="Speed over the lap">
          {[100, 200, 300].map((v) => <line key={v} x1="0" x2={W} y1={250 - (v / 350) * 240} y2={250 - (v / 350) * 240} stroke="rgba(255,255,255,.13)" vectorEffect="non-scaling-stroke" />)}
          {turns.map((x) => <line key={x} x1={x} x2={x} y1="0" y2="256" stroke="rgba(255,255,255,.3)" vectorEffect="non-scaling-stroke" strokeDasharray="4 5" />)}
          <path d={drawn.b} fill="none" stroke={colour} strokeWidth="2" vectorEffect="non-scaling-stroke" /><path d={drawn.a} fill="none" stroke="#fff" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
        {drawn.gap && (
          <svg viewBox={`0 0 ${W} 90`} preserveAspectRatio="none" className="mt-[2px] block h-[clamp(56px,10vh,100px)] w-full bg-black/45" role="img" aria-label="Time gained and lost">
            <line x1="0" x2={W} y1="45" y2="45" stroke="rgba(255,255,255,.3)" vectorEffect="non-scaling-stroke" /><path d={drawn.d} fill="none" stroke="#25e06a" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
          </svg>
        )}
        <svg viewBox={`0 0 ${W} 80`} preserveAspectRatio="none" className="mt-[2px] block h-[clamp(48px,8vh,84px)] w-full bg-black/45" role="img" aria-label="Throttle and brake">
          <line x1="0" x2={W} y1="40" y2="40" stroke="rgba(255,255,255,.3)" vectorEffect="non-scaling-stroke" /><path d={drawn.gb} fill="none" stroke={colour} strokeWidth="1.5" vectorEffect="non-scaling-stroke" opacity=".85" /><path d={drawn.ga} fill="none" stroke="#fff" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        </svg>
        {k !== null && <div className="pointer-events-none absolute inset-y-0 w-px bg-white/70" style={{ left: `${(k / (tape.n - 1)) * 100}%` }} />}
        <span className="pointer-events-none absolute left-2 top-1.5 text-[13px] text-neutral-300">Speed</span>
      </div>
      <p className="mt-3 min-h-[1.5em] text-[15px] tabular-nums text-neutral-200" aria-live="off">
        {k === null ? (theirs ? "Green line: below the middle you are behind, above it you are ahead. Lowest band: throttle upwards, brake downwards. Move the pointer over the lap for figures." : "Move the pointer over the lap for figures.")
          : <>{((k * CELL) / 1000).toFixed(2)} km: you {Math.round(mine.v[k] * 3.6)} km/h{theirs && other ? <>, {other.racer.name.split(" ").pop()} {Math.round(theirs.v[k] * 3.6)} km/h. You are {Math.abs(drawn.gap![k]).toFixed(3)} s {drawn.gap![k] <= 0 ? "ahead" : "behind"} here.</> : "."}</>}
      </p>
    </div>
  );
}
