"use client";
/** Everything a driver reads at a glance. Numbers that change every picture are written straight to the page. */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { COMPOUND } from "@/lib/replay/livery";
import { Engineer, type Say } from "@/lib/game/engineer";
import { NOSE, REAR, WHEEL } from "@/lib/game/damage";
import { type Car, STORE } from "@/lib/game/car";
import { BACK } from "@/lib/game/control";
import type { Entry, Session } from "@/lib/game/session";
import { teamOf } from "@/lib/game/teams";
import { RUBBER } from "@/lib/game/tyres";
import { TrackMap } from "@/components/replay/hud/TrackMap";
import type { Online } from "@/lib/game/online";
import { PHRASES } from "@/lib/game/talk";
import type { GameStage } from "../engine/stage";
import { keyName } from "../Ready";
import { loadMapping } from "../input";

export const lapText = (time: number | null | undefined, digits = 3) => { if (time == null || !Number.isFinite(time)) return "–:––.–––"; const t = Math.round(time * 10 ** digits) / 10 ** digits; return `${Math.floor(t / 60)}:${(t % 60).toFixed(digits).padStart(digits + 3, "0")}`; };
const gapText = (g: number) => (!Number.isFinite(g) || g <= 0 ? "" : g > 200 ? "lapped" : `+${g.toFixed(g < 10 ? 3 : 1)}`);

/** Runs `paint` with every picture while mounted. */
export function usePaint(stage: GameStage, paint: () => void) {
  const f = useRef(paint);
  f.current = paint;
  // taken off in the same moment as the page elements it writes to
  useLayoutEffect(() => {
    const p = () => f.current();
    stage.painters.add(p);
    return () => void stage.painters.delete(p);
  }, [stage]);
}
/** Re-renders `hz` times a second. */
function useBeat(stage: GameStage, hz: number) {
  const [, set] = useState(0), at = useRef(0);
  usePaint(stage, () => { const n = performance.now(); if (n - at.current > 1000 / hz) { at.current = n; set((x) => x + 1); } });
}
const text = (el: HTMLElement | null, s: string) => { if (el && el.textContent !== s) el.textContent = s; };

const signed = (v: number) => (v > 0 ? `+${v}` : `\u2212${-v}`);
/** What the driver has set on the wheel; differential and engine braking only when they are not as usual. */
const settings = (c: Car) => `Brakes ${(c.bias * 100).toFixed(1)}% front${c.diff ? `, diff ${signed(c.diff)}` : ""}${c.coast ? `, engine braking ${signed(c.coast)}` : ""}`;
const LEDS = Array.from({ length: 15 }, (_, i) => (i < 5 ? "#25e06a" : i < 10 ? "#ff2a1c" : "#5b6bff"));

/** Revs, gear, speed, battery and DRS, laid out like the screen on a steering wheel. */
function Dash({ stage }: { stage: GameStage }) {
  const share = useRef<HTMLSpanElement>(null), leds = useRef<(HTMLSpanElement | null)[]>([]), gear = useRef<HTMLSpanElement>(null), speed = useRef<HTMLSpanElement>(null), gas = useRef<HTMLDivElement>(null), stop = useRef<HTMLDivElement>(null), wheel = useRef<HTMLDivElement>(null), bat = useRef<HTMLDivElement>(null), pct = useRef<HTMLSpanElement>(null), mode = useRef<HTMLSpanElement>(null), drs = useRef<HTMLDivElement>(null);
  usePaint(stage, () => {
    const e = stage.shown, c = e.car, h = e === stage.me ? e.hands : { throttle: c.gas, brake: c.stop, steer: c.steer * 3 }, k = Math.max(0, Math.min(15, Math.ceil(((c.rpm - 8600) / 3200) * 15))), flash = c.rpm > 11800 && performance.now() % 120 < 55;
    leds.current.forEach((el, i) => { if (el) el.style.opacity = i < k && !flash ? "1" : "0.13"; });
    text(gear.current, c.gear < 0 ? "R" : c.gear === 0 ? "N" : String(c.gear));
    text(speed.current, String(Math.round(Math.abs(c.speed) * 3.6)));
    gas.current!.style.transform = `scaleY(${h.throttle.toFixed(3)})`;
    stop.current!.style.transform = `scaleY(${h.brake.toFixed(3)})`;
    wheel.current!.style.transform = `translateX(${(-h.steer * 50).toFixed(1)}%)`;
    const b = c.ers / STORE;
    bat.current!.style.transform = `scaleX(${b.toFixed(3)})`;
    bat.current!.style.background = e.ctl.ers === 2 ? "#ffd21f" : e.ctl.ers === 0 ? "#25e06a" : "#e9edf2";
    text(pct.current, `${Math.round(b * 100)}%`);
    text(mode.current, e.ctl.ers === 2 ? "Overtake" : e.ctl.ers === 0 ? "Recharging" : "Battery");
    text(share.current, settings(c));
    const open = c.flap > 0.5, d = drs.current!;
    d.style.background = open ? "#25e06a" : "transparent";
    d.style.color = open ? "#04140a" : e.drsOk ? "#25e06a" : "rgba(255,255,255,.28)";
    d.style.boxShadow = `inset 0 0 0 2px ${open || e.drsOk ? "#25e06a" : "rgba(255,255,255,.16)"}`;
  });
  return (
    <section aria-label="Car" className="w-[300px] bg-black/70 px-4 pb-3 pt-3 text-white">
      <div className="flex justify-between" aria-hidden>{LEDS.map((c, i) => <span key={i} ref={(el) => { leds.current[i] = el; }} className="h-[11px] w-[11px] rounded-full" style={{ background: c, opacity: 0.13 }} />)}</div>
      <div className="mt-1.5 text-right text-[12px] leading-none text-neutral-300"><span ref={share} className="tabular-nums">Brakes 56.0% front</span></div>
      <div className="mt-1 flex items-end">
        <span ref={gear} className="w-[74px] font-display text-[92px] font-black leading-[0.86]">1</span>
        <div className="flex-1 leading-none">
          <span ref={speed} className="font-display text-[58px] font-bold tabular-nums leading-[0.9]">0</span><span className="ml-1.5 text-[13px] text-neutral-300">km/h</span>
        </div>
        <div className="flex h-[66px] gap-1.5" aria-hidden>
          <div className="w-3 bg-white/15"><div ref={stop} className="h-full w-full origin-bottom bg-[#ff2a1c]" /></div>
          <div className="w-3 bg-white/15"><div ref={gas} className="h-full w-full origin-bottom bg-[#25e06a]" /></div>
        </div>
      </div>
      <div className="relative mt-2 h-[3px] overflow-hidden bg-white/15" aria-hidden><div ref={wheel} className="absolute inset-0"><div className="mx-auto h-full w-8 bg-white" /></div></div>
      <div className="mt-2.5 flex items-center gap-3">
        <div ref={drs} className="px-2.5 py-0.5 font-display text-[19px] font-black leading-tight">DRS</div>
        <div className="flex-1">
          <div className="flex justify-between text-[12px] leading-tight text-neutral-300"><span ref={mode}>Battery</span><span ref={pct} className="tabular-nums">100%</span></div>
          <div className="mt-1 h-[7px] bg-white/15"><div ref={bat} className="h-full origin-left bg-white" /></div>
        </div>
      </div>
    </section>
  );
}

/** Seen from over the driver's head, what matters most stands where the eyes are: on the halo. */
function Near({ stage }: { stage: GameStage }) {
  const leds = useRef<(HTMLSpanElement | null)[]>([]), gear = useRef<HTMLSpanElement>(null), speed = useRef<HTMLSpanElement>(null), pct = useRef<HTMLSpanElement>(null), ring = useRef<SVGCircleElement>(null), drs = useRef<HTMLSpanElement>(null), share = useRef<HTMLParagraphElement>(null);
  usePaint(stage, () => {
    const e = stage.shown, c = e.car, k = Math.max(0, Math.min(15, Math.ceil(((c.rpm - 8600) / 3200) * 15))), flash = c.rpm > 11800 && performance.now() % 120 < 55, b = c.ers / STORE, open = c.flap > 0.5;
    leds.current.forEach((el, i) => { if (el) el.style.opacity = i < k && !flash ? "1" : "0.15"; });
    text(gear.current, c.gear < 0 ? "R" : c.gear === 0 ? "N" : String(c.gear));
    text(speed.current, String(Math.round(Math.abs(c.speed) * 3.6)));
    text(pct.current, String(Math.round(b * 100)));
    text(share.current, settings(c));
    ring.current!.style.strokeDashoffset = (100 - 100 * b).toFixed(1);
    ring.current!.style.stroke = e.ctl.ers === 2 ? "#ffd21f" : c.flow > 0 ? "#25e06a" : "#e9edf2";
    drs.current!.style.color = open ? "#04140a" : e.drsOk ? "#25e06a" : "rgba(255,255,255,.3)";
    drs.current!.style.background = open ? "#25e06a" : "transparent";
  });
  return (
    <section aria-label="Car" className="bg-black/65 px-4 pb-1.5 pt-2 text-white">
      <div className="flex justify-between gap-[5px]" aria-hidden>{LEDS.map((c, i) => <span key={i} ref={(el) => { leds.current[i] = el; }} className="h-[8px] w-[11px]" style={{ background: c, opacity: 0.15 }} />)}</div>
      <div className="mt-1.5 flex items-center justify-between">
        <span className="relative grid h-[52px] w-[52px] place-items-center" title="Battery">
          <svg viewBox="0 0 40 40" className="absolute inset-0 -rotate-90" aria-hidden><circle cx="20" cy="20" r="17" fill="none" stroke="rgba(255,255,255,.16)" strokeWidth="4" /><circle ref={ring} cx="20" cy="20" r="17" fill="none" pathLength={100} strokeDasharray="100" strokeWidth="4" /></svg>
          <span ref={pct} className="font-display text-[19px] font-bold leading-none tabular-nums">100</span>
        </span>
        <span ref={gear} className="w-[60px] text-center font-display text-[66px] font-black leading-[0.86]">1</span>
        <span className="flex w-[62px] flex-col items-end leading-none"><span ref={speed} className="font-display text-[34px] font-bold leading-[0.95] tabular-nums">0</span><span ref={drs} className="mt-0.5 px-1.5 font-display text-[16px] font-black leading-tight">DRS</span></span>
      </div>
      <p ref={share} className="mt-1 text-center text-[11px] leading-none tabular-nums text-neutral-300">Brakes 56.0% front</p>
    </section>
  );
}
/** The car's figures, in the corner or on the halo, whichever suits the camera. */
function Figures({ stage, scale }: { stage: GameStage; scale: (origin: string) => CSSProperties }) {
  useBeat(stage, 8);
  const near = stage.eye.view === "tcam" && stage.eye.onboard >= 0;
  return near ? <div className="absolute left-1/2 top-[70%] -translate-x-1/2"><div style={scale("top center")}><Near stage={stage} /></div></div> : <div className="absolute bottom-4 right-4" style={scale("bottom right")}><Dash stage={stage} /></div>;
}

/** White while whole, then yellow, orange and red. */
const ill = (v: number, quiet = 0.35) => (v > 0.93 ? `rgba(255,255,255,${quiet})` : v > 0.75 ? "#ffd84a" : v > 0.45 ? "#ff9a1f" : "#ff3b20");
const glows = (t: number) => (t < 190 ? "#6f8fb5" : t < 650 ? "#8b9098" : t < 1000 ? "#ff9a1f" : "#ff3b20");
/** Tyre temperature by colour and how much of each is worn away; what is damaged on the car. */
function Tyres({ stage }: { stage: GameStage }) {
  useBeat(stage, 4);
  const me = stage.shown, c = me.car, r = RUBBER[c.tyre], next = me.stint + 1 < me.plan.length && !me.finished && stage.play.session.weather.wet < 0.08 ? me.laps - c.age + me.plan[me.stint].laps : 0;
  const spot = Math.max(...c.spot), rash = Math.max(...c.rash), scar = Math.max(...c.scar), disc = Math.max(...c.disc), ail = spot > 0.12 ? "Flat spot" : scar > 0.12 ? "Blistering" : rash > 0.16 ? "Graining" : disc > 1130 ? "Brakes too hot" : Math.max(...c.pad) > 0.85 ? "Brakes worn out" : c.cogs < 0.8 ? "Gearbox damaged" : c.cooling > 122 ? "Engine too hot" : disc < 170 && c.speed > 30 ? "Brakes cold" : "";
  const tint = (t: number) => { const k = t < r.lo ? (t - r.lo) / 30 : t > r.hi ? (t - r.hi) / 25 : 0; return k < 0 ? `color-mix(in srgb, #3f8cff ${Math.min(100, -k * 100)}%, #35c46a)` : `color-mix(in srgb, #ff3b20 ${Math.min(100, k * 100)}%, #35c46a)`; };
  return (
    <section aria-label="Tyres" className="flex items-center gap-3 bg-black/70 px-3 py-2.5 text-white">
      <svg viewBox="0 0 72 96" className="h-[96px]" role="img" aria-label={`Tyre wear ${Math.round(Math.max(...c.wear) * 100)} percent`}>
        <path d="M31 27 L30 40 L22 52 L22 74 L29 84 L43 84 L50 74 L50 52 L42 40 L41 27 Z" fill={ill(c.body, 0.16)} />
        <path d="M32 70 L40 70 L40 84 L32 84 Z" fill={c.power > 0.9 ? "none" : ill(c.power)} />
        {c.lost & NOSE ? null : <path d="M34 7 L38 7 L41 26 L31 26 Z" fill={ill(c.nose, 0.22)} />}
        {[c.wingL, c.wingR].map((v, i) => (v > 0 ? <rect key={i} x={i ? 38 : 17} y="6" width="17" height="5" fill={ill(v)} /> : null))}
        {c.lost & REAR ? null : <rect x="22" y="87" width="28" height="5" fill={ill(c.tail)} />}
        {[[6, 14], [54, 14], [4, 60], [54, 60]].map(([x, y], i) => (c.lost & (WHEEL << i) ? <path key={i} d={`M${x + 2} ${y + 8} l8 10 m0 -10 l-8 10`} stroke="#ff3b20" strokeWidth="2.5" /> : (
          <g key={i} transform={`rotate(${(-c.bend[i] * 24).toFixed(0)} ${x + 6} ${y + 13})`}>
            {Math.abs(c.bend[i]) > 0.08 && <path d={`M${i % 2 ? x : x + 12} ${y + 13} H${i % 2 ? 44 : 28}`} stroke={ill(1 - Math.abs(c.bend[i]))} strokeWidth="3" />}
            <rect x={x} y={y} width={i < 2 ? 12 : 14} height="26" fill={c.flat[i] ? "none" : tint(0.5 * (c.core[i] + c.surf[i]))} stroke={c.flat[i] ? "#ff3b20" : "none"} strokeWidth="2.5" />
            {/* the brake disc beside its wheel: grey when cool, orange at work, white hot when it fades */}
            <rect x={i % 2 ? x - 3.5 : x + (i < 2 ? 12.5 : 14.5)} y={y + 7} width="3" height="12" fill={glows(c.disc[i])} />
            {c.spot[i] > 0.08 && <path d={`M${x} ${y + 26} h${i < 2 ? 12 : 14}`} stroke="#ffffff" strokeWidth={1.5 + 3 * c.spot[i]} />}
            {(c.rash[i] > 0.12 || c.scar[i] > 0.08) && [4, 9, 14, 19].map((q) => <path key={q} d={`M${x + 2} ${y + q} h${i < 2 ? 8 : 10}`} stroke={c.scar[i] > 0.08 ? "#5a1208" : "#10240f"} strokeWidth="1.6" strokeDasharray="2 1.5" />)}
          </g>
        )))}
      </svg>
      <div className="leading-tight">
        <div className="flex items-center gap-1.5"><span className="h-3.5 w-3.5 rounded-full border-[3px]" style={{ borderColor: COMPOUND[c.tyre] }} /><span className="font-display text-[17px] font-bold">{c.tyre[0] + c.tyre.slice(1).toLowerCase()}</span></div>
        <div className="mt-1 text-[12px] text-neutral-300">{c.age} {c.age === 1 ? "lap" : "laps"} old</div>
        <div className="mt-0.5 font-display text-[22px] font-bold tabular-nums">{Math.round((1 - Math.min(1, Math.max(...c.wear))) * 100)}%</div>
        <div className="text-[12px] text-neutral-300">tread left</div>
        <div className="mt-0.5 text-[12px] tabular-nums text-neutral-300" title="Tyre pressure, front and rear">{((c.psi(0) + c.psi(1)) / 2).toFixed(1)} / {((c.psi(2) + c.psi(3)) / 2).toFixed(1)} psi</div>
        {ail && <div className="mt-1 text-[12px] font-semibold text-[#ffd84a]">{ail}</div>}
        {next > 0 && <div className="mt-1 text-[12px] text-neutral-300">Stop: lap <b className="font-semibold text-white">{next}</b></div>}
      </div>
    </section>
  );
}

/** The lap in progress against the driver's own best. */
function Clock({ stage }: { stage: GameStage }) {
  const now = useRef<HTMLSpanElement>(null), diff = useRef<HTMLSpanElement>(null), bar = useRef<HTMLDivElement>(null);
  useBeat(stage, 5);
  const { session } = stage.play, e = stage.shown;
  usePaint(stage, () => {
    const run = e.timing && !e.finished;
    text(now.current, run ? lapText(session.t - e.lapT, 1) : e.finished ? lapText(e.last?.time) : session.phase === "grid" || session.phase === "lights" ? "Grid" : "Out lap");
    const g = e === stage.me ? stage.ghost : null, d = run ? (g?.lap ? g.delta(e, session.t) : session.delta(e)) : null, el = diff.current!;
    text(el, d === null ? "" : `${d < 0 ? "−" : "+"}${Math.abs(d).toFixed(2)}`);
    el.style.color = d !== null && d < 0 ? "#25e06a" : "#ff7a5c";
    bar.current!.style.transform = `scaleX(${d === null ? 0 : Math.max(-1, Math.min(1, -d))})`;
    bar.current!.style.background = d !== null && d < 0 ? "#25e06a" : "#ff4a2e";
  });
  const f = session.track.facts, done = e.sectors, before = e.last?.sectors ?? [];
  return (
    <section aria-label="Lap time" className="bg-black/70 px-4 py-2 text-white">
      <div className="flex items-baseline gap-4"><span ref={now} className="min-w-[128px] font-display text-[40px] font-black leading-none tabular-nums" /><span ref={diff} className="min-w-[64px] font-display text-[26px] font-bold leading-none tabular-nums" /></div>
      <div className="relative mt-1.5 h-[4px] bg-white/15"><div ref={bar} className="absolute left-1/2 top-0 h-full w-1/2 origin-left" /></div>
      <div className="mt-1.5 flex justify-between gap-4 text-[13px] tabular-nums text-neutral-300">
        {[0, 1, 2].map((k) => {
          const v = done[k] ?? (done.length === 0 ? before[k] : undefined), own = e.bestSector[k], all = session.bestSector[k];
          return <span key={k} style={{ color: v === undefined ? undefined : v <= all + 1e-6 ? "#c77dff" : v <= own + 1e-6 ? "#25e06a" : "#ffd84a" }}>S{k + 1} {v === undefined ? "–" : v.toFixed(3)}</span>;
        })}
      </div>
      <div className="mt-1 flex justify-between text-[13px] tabular-nums text-neutral-300"><span>Best <b className="font-semibold text-white">{lapText(e.best?.time)}</b></span><span>Last <b className={`font-semibold ${e.last && !e.last.valid ? "text-neutral-500 line-through" : "text-white"}`}>{lapText(e.last?.time)}</b></span></div>
      {stage.ghost?.lap && e === stage.me && <div className="mt-1 text-[13px] text-neutral-300">Ghost: {stage.ghost.who === "computer" ? "the computer" : "your best lap"} <b className="font-semibold tabular-nums text-white">{lapText(stage.ghost.lap.time)}</b></div>}
      {session.entries.length === 1 && session.left !== null && <div className="mt-1 text-[13px] text-neutral-300">Time left <b className="font-semibold tabular-nums text-white"><Left s={session.left} /></b></div>}
      {e.timing && !e.valid && !e.finished && !e.retired && e === stage.me && <div className="mt-1 text-[13px] font-semibold text-[#ff7a5c]">Lap won&apos;t count</div>}
      <span className="sr-only">{f.name}</span>
    </section>
  );
}

const ROW = 26;
/** Who is where. Rows slide when the order changes. */
function Board({ session, me, rows }: { session: Session; me: Entry; rows: number }) {
  const race = session.setup.mode === "race", order = session.order, at = me.pos - 1;
  // everybody when there is room, else the leaders and the cars around the player
  const keep = new Set<number>();
  if (order.length <= rows) order.forEach((_, i) => keep.add(i));
  else { for (let i = 0; i < 3; i++) keep.add(i); for (let k = 0; keep.size < rows; k++) { if (at + k < order.length) keep.add(at + k); if (keep.size < rows && at - k >= 0) keep.add(at - k); } }
  const show = [...keep].sort((a, b) => a - b), place = new Map(show.map((i, k) => [order[i].id, k]));
  return (
    <ul className="relative overflow-hidden bg-black/60" style={{ height: show.length * ROW }}>
      {session.entries.filter((e) => place.has(e.id)).map((e) => {
        const mine = e === me, i = e.pos - 1;
        const right = e.retired ? "Out" : race ? (e.finished ? (i ? gapText(e.gap) : "Winner") : i === 0 ? `Lap ${Math.min(session.setup.laps, e.laps + 1)}` : gapText(e.interval)) : e.best ? (i ? gapText(e.gap) : lapText(e.best.time)) : "No time";
        return (
          <li key={e.id} className={`absolute inset-x-0 flex items-center gap-2 pr-2.5 tabular-nums transition-transform duration-500 ease-out ${mine ? "z-10 bg-white text-black" : "text-white"} ${e.retired ? "opacity-45" : ""}`} style={{ height: ROW, transform: `translateY(${place.get(e.id)! * ROW}px)` }}>
            <span className="w-7 text-right font-display text-[17px] font-bold">{e.pos}</span>
            <span className="h-[16px] w-[4px]" style={{ background: teamOf(e.racer.team).color }} />
            <span className="w-10 font-display text-[17px] font-bold leading-none">{e.racer.code}</span>
            <span className="ml-auto text-[13px]">{right}</span>
            <span className="h-[11px] w-[11px] shrink-0 rounded-full border-[2.5px]" style={{ borderColor: mine && e.car.tyre === "HARD" ? "#999" : COMPOUND[e.car.tyre] }} title={`${e.car.tyre.toLowerCase()} tyres, ${e.car.age} laps old`} />
          </li>
        );
      })}
    </ul>
  );
}

function Order({ stage, tall }: { stage: GameStage; tall: boolean }) {
  useBeat(stage, 4);
  const { session } = stage.play, e = stage.me, { flag } = session.control;
  return (
    <section aria-label="Order" className="w-[214px]">
      <div className="flex items-end justify-between bg-black/75 px-3 pb-1.5 pt-1 text-white">
        <span className="font-display text-[40px] font-black leading-[0.95]">P{e.pos}<span className="text-[20px] text-neutral-400"> / {session.entries.length}</span></span>
        <span className="pb-0.5 text-right font-display text-[21px] font-bold leading-none tabular-nums">{session.left !== null ? <Left s={session.left} /> : <>Lap {Math.min(session.setup.laps, e.laps + 1)}<span className="text-neutral-400"> / {session.setup.laps}</span></>}</span>
      </div>
      {flag !== "green" && <p className="bg-[#ffd21f] px-3 font-display text-[18px] font-bold leading-[1.35] text-black">{flag === "vsc" ? "Virtual safety car" : "Safety car"}</p>}
      <Board session={session} me={e} rows={tall ? 20 : 9} />
    </section>
  );
}

/** Time left in practice or qualifying. */
const Left = ({ s }: { s: number }) => (s > 0 ? <>{Math.floor(s / 60)}:{String(Math.floor(s % 60)).padStart(2, "0")}</> : <span className="text-[17px]">Last lap</span>);

/** Five red lights, as on the gantry, for cameras that cannot see it. */
function Lights({ stage }: { stage: GameStage }) {
  useBeat(stage, 30);
  const { session: s } = stage.play, { me } = stage, waiting = s.phase === "grid" || s.phase === "lights", go = s.green && s.t - s.green < 1.1, alone = me.human && !me.assists.tc;
  // with help the car leaves by itself when the throttle is already down: nothing to be proud of
  const took = me.launch !== null && s.t - s.green < 4.5 && (alone || me.launch > me.react + 0.03) ? me.launch : null;
  if (took !== null) return <p role="status" className="bg-black/80 px-4 py-2 text-[17px] text-neutral-200"><b className="mr-2 font-display text-[30px] font-black leading-none tabular-nums text-white">{took.toFixed(2)} s</b>to react to the lights</p>;
  if (waiting && alone && !s.lights) return <p role="status" className="max-w-[440px] bg-black/80 px-4 py-2.5 text-[16px] leading-snug text-white">Hold the brake and set the revs with the throttle. Let go of the brake when the lights go out, no sooner.</p>;
  if (s.phase !== "lights" && !go) return null;
  return (
    <div className="flex gap-2 bg-black/80 p-2.5" role="status" aria-label={go ? "Go" : `${s.lights} lights`}>
      {[1, 2, 3, 4, 5].map((k) => <span key={k} className="h-9 w-9 rounded-full" style={{ background: s.lights >= k ? "#ff1a0e" : "#26080a", boxShadow: s.lights >= k ? "0 0 18px #ff1a0e" : "none" }} />)}
    </div>
  );
}

function Choked({ stage }: { stage: GameStage }) {
  useBeat(stage, 2);
  return stage.choked ? <div role="status" className="max-w-[380px] bg-[#ffd23f] px-4 py-2.5 text-[15px] leading-snug text-black"><b>The picture keeps freezing.</b> Another game or program is probably using the graphics card. Close it and this stops.</div> : null;
}

/** The player's own race is over, or the car has to be put back on the road. */
function Wrecked({ stage }: { stage: GameStage }) {
  useBeat(stage, 4);
  const e = stage.me, s = stage.play.session;
  if (stage.watching >= 0) {
    const k = loadMapping().keys, key = (a: "tyre" | "view") => <kbd className="mx-1 bg-white px-1.5 font-sans text-[13px] font-semibold text-black">{keyName(k[a][0])}</kbd>;
    return <p role="status" className="bg-black/80 px-4 py-1.5 text-[16px] text-white">{e.finished ? "You are home. " : ""}Watching <b className="font-display text-[20px]">{stage.shown.racer.name}</b><span className="ml-3 text-neutral-300">{key("tyre")}next car{key("view")}camera</span></p>;
  }
  const seen = stage.book?.crash, again = seen && s.t - seen.at < 30 ? <><kbd className="mx-0.5 bg-white px-1.5 font-sans text-[14px] font-semibold text-black">{keyName(loadMapping().keys.replay[0])}</kbd> to see it again</> : null;
  if (!e.dead && again && s.t - seen!.to < 6 && !stage.way) return <p role="status" className="bg-black/80 px-4 py-1.5 text-[16px] text-neutral-200">Press {again}</p>;
  if (!e.dead || s.t - e.dead < 1.6 || stage.way) return null;
  const why = { wheel: "The car has lost a wheel", wing: "The rear wing has come off", engine: "The engine is broken", over: "The car is on its side", fuel: "The tank is empty", bent: "The suspension is broken" }[e.why ?? "over"];
  return (
    <div role="status" className="bg-black/85 px-6 py-3 text-center text-white">
      <p className="font-display text-[40px] font-black leading-none">{s.counts ? "Out of the race" : "Crashed"}</p>
      <p className="mt-1 text-[16px] text-neutral-200">{why}.{s.counts ? "" : <> Press <kbd className="mx-0.5 bg-white px-1.5 font-sans text-[14px] font-semibold text-black">{keyName(loadMapping().keys.rescue[0])}</kbd> to go on with a new car.</>}</p>
      {!!stage.rewind?.left && <p className="mt-0.5 text-[16px] text-neutral-200">Hold <kbd className="mx-0.5 bg-white px-1.5 font-sans text-[14px] font-semibold text-black">{keyName(loadMapping().keys.rewind[0])}</kbd> to go back to before it happened.</p>}
      {again && <p className="mt-0.5 text-[16px] text-neutral-200">Press {again}.</p>}
    </div>
  );
}

/** The clock runs backwards: how far, and how far it can go. */
function Turning({ stage }: { stage: GameStage }) {
  useBeat(stage, 30);
  const { way: w, rewind: r } = stage;
  if (!w || !r) return null;
  const gone = w.from - w.t, all = Math.max(gone + r.reach, 0.1), key = loadMapping().keys.rewind[0];
  return (
    <div role="status" className="w-[520px] bg-black/80 px-6 pb-4 pt-3 text-white">
      <div className="flex items-end justify-between"><span className="font-display text-[60px] font-black leading-[0.9] tabular-nums">−{gone.toFixed(1)}<span className="ml-1 text-[26px] font-bold text-neutral-300">s</span></span><span className="pb-1 text-right text-[15px] leading-snug text-neutral-200">{w.end ? "This is as far back as it goes" : `Let go of ${key ? keyName(key) : "the button"} to drive on from here`}{Number.isFinite(r.left) && <b className="block font-semibold text-white">{r.left === 0 ? "This was the last time" : r.left === 1 ? "Once more after this" : `${r.left} more after this`}</b>}</span></div>
      <div className="relative mt-3 h-[5px] bg-white/20"><div className="absolute inset-y-0 right-0 bg-white" style={{ width: `${Math.min(100, (gone / all) * 100)}%` }} /><div className="absolute -top-[5px] h-[15px] w-[3px] bg-signal" style={{ right: `${Math.min(100, (gone / all) * 100)}%` }} /></div>
    </div>
  );
}

/** Race control: the flag that is out, how the driver does against the speed everybody has to keep to, and places to be given back. */
function Flags({ stage }: { stage: GameStage }) {
  useBeat(stage, 10);
  const { session: s } = stage.play, { control: c } = s, e = stage.me, race = s.phase === "run", drives = !e.retired && !e.finished && stage.watching < 0;
  const owed = drives ? [...e.owes][0] : undefined, slow = c.flag === "vsc" || c.flag === "sc", first = c.flag === "restart" && c.first === e;
  const front = c.first === e ? (c.safety?.onRoad ? c.safety.car : null) : s.order.slice(0, e.pos - 1).reverse().find((o) => !o.retired && !o.pilot)?.car, back = front ? s.track.gap(e.car.mid.s, front.mid.s) : 1e3, queued = c.flag === "sc" && back > 0 && back < 75;
  const again = race && c.flag === "green" && c.calls > 0 && s.t - c.since < 5, here = race && drives && !e.pilot && c.flag === "green" && c.yellow(e.car.mid.s) && s.t > s.green + 12;
  const seen = useRef({ n: 0, t: -99 });
  if (e.strikes !== seen.current.n) seen.current = { n: e.strikes, t: e.strikes % 3 === 2 ? s.t : -99 };
  const warned = race && drives && s.t - seen.current.t < 6 && s.t >= seen.current.t, laps = race && drives ? s.lapping(e) : null;
  if (!slow && c.flag === "green" && !again && !here && !owed && !warned && !laps) return null;
  const fast = slow && drives && !e.pilot && e.slack < -0.15, title = again ? "Green flag" : here ? "Yellow flag" : c.flag === "vsc" ? "Virtual safety car" : c.flag === "restart" ? "Safety car is in" : c.flag === "green" ? "" : "Safety car";
  const line = fast ? "Too fast, slow down" : again ? "Racing again" : here ? "Slow down, no overtaking" : c.flag === "vsc" ? (c.ends ? "It ends in a moment, be ready" : "No overtaking, keep the number green") : c.flag === "sc" ? (queued ? "Stay in the queue" : "No overtaking, catch up with the queue") : c.flag === "in" ? "It comes in at the end of this lap" : first ? "You set the pace now. Go when you like" : "No overtaking before the finish line";
  return (
    <div className="flex flex-col items-center gap-2" role="status">
      {title && <div className="min-w-[330px]">
        <div className="flex items-stretch">
          <span className={`flex-1 px-4 py-1 font-display text-[34px] font-black leading-[1.05] ${again ? "bg-[#1fd65f] text-black" : "bg-[#ffd21f] text-black"}`}>{title}</span>
          {slow && drives && !e.pilot && !queued && <span className="min-w-[96px] bg-black px-3 py-1 text-right font-display text-[34px] font-bold leading-[1.05] tabular-nums" style={{ color: e.slack < -0.02 ? "#ff5a3c" : "#25e06a" }}>{e.slack < 0 ? "−" : "+"}{Math.abs(e.slack).toFixed(2)}</span>}
        </div>
        <p className={`px-4 py-0.5 text-[16px] text-white ${fast ? "bg-[#c81400] font-semibold" : "bg-black/80"}`}>{line}</p>
      </div>}
      {laps && <div className="flex items-stretch"><span className="bg-[#1457e6] px-4 py-1 font-display text-[28px] font-black leading-[1.05] text-white">Blue flag</span><span className="flex items-center bg-black/80 px-3 text-[16px] text-white">Let {laps.racer.name} by</span></div>}
      {warned && <div className="flex items-stretch"><span className="w-[58px]" style={{ background: "linear-gradient(to bottom right, #000 50%, #fff 50.5%)" }} aria-hidden /><span className="flex items-center bg-black/80 px-3 py-1.5 text-[16px] text-white"><b className="mr-2">Black and white flag</b>Track limits. The next one costs 5 seconds</span></div>}
      {owed && <p className="bg-[#c81400] px-4 py-1 text-[18px] font-semibold text-white">Let {s.entries[owed[0]].racer.name} by again: {Math.max(0, Math.ceil(BACK - (s.t - owed[1])))} s, or 5 seconds are added</p>}
    </div>
  );
}

function PitStatus({ stage }: { stage: GameStage }) {
  useBeat(stage, 8);
  const e = stage.me, p = e.pilot;
  if (!e.pitRequested && !p) return null;
  const tyre = <span className="inline-flex items-center gap-1.5"><span className="h-[13px] w-[13px] rounded-full border-[3px]" style={{ borderColor: COMPOUND[e.nextTyre] }} />{e.nextTyre[0] + e.nextTyre.slice(1).toLowerCase()}</span>;
  return (
    <div className="flex items-center gap-3 bg-black/85 px-4 py-1.5 font-display text-[19px] font-bold text-white" role="status">
      {p?.phase === "box" ? <><span className="w-[62px] text-[30px] leading-none tabular-nums">{(p.work - p.left).toFixed(1)}</span>{p.left > 0 ? tyre : "Waiting for a gap"}</>
        : p ? <><span className="text-[30px] leading-none tabular-nums">{Math.round(e.car.speed * 3.6)}</span>{p.phase === "in" ? <>Pit lane {tyre}</> : "Out of the pits"}</>
        : <>{e.auto ? "Into the pits" : "Box this lap"} {tyre}</>}
    </div>
  );
}

function Radio({ stage, name }: { stage: GameStage; name: string }) {
  const [say, setSay] = useState<Say | null>(null), eng = useRef<Engineer | null>(null), at = useRef(0);
  useEffect(() => {
    const e = (eng.current = new Engineer(stage.play.session, stage.me)), hear = e.hear.bind(e);
    stage.play.ears.add(hear);
    stage.rewind?.also.add(e);
    return () => { stage.play.ears.delete(hear); stage.rewind?.also.delete(e); };
  }, [stage]);
  usePaint(stage, () => {
    const n = performance.now();
    if (n - at.current < 250 || !eng.current) return;
    at.current = n;
    if (stage.way || stage.again) { setSay(null); return; }
    eng.current.think();
    setSay(eng.current.now);
  });
  if (!say) return null;
  return (
    <div className="max-w-[460px] bg-black/80 px-4 py-2 text-white" role="status">
      <span className="text-[12px] text-neutral-400">Race engineer to {name}</span>
      <p className="text-[17px] leading-snug" style={{ color: say.good ? "#7df0a8" : undefined }}>{say.text}</p>
    </div>
  );
}

function Air({ stage }: { stage: GameStage }) {
  useBeat(stage, 1);
  const w = stage.play.session.weather;
  const now = w.rain > 0.55 ? "Heavy rain" : w.rain > 0.04 ? "Light rain" : w.wet > 0.45 ? "Wet track" : w.wet > 0.04 ? "Drying track" : "Dry";
  // the arrow shows where the wind blows as seen from the car: up is from behind, down is head on
  const kmh = Math.round(Math.hypot(w.windX, w.windY) * 3.6), to = Math.atan2(w.windY, w.windX) - stage.shown.car.yaw;
  return (
    <div className="flex items-center gap-1.5 bg-black/65 px-2.5 py-0.5 text-[13px] text-neutral-200">
      <span>{now}, air {Math.round(w.air)}°, track {Math.round(w.track)}°{kmh > 0 && `, wind ${kmh} km/h`}</span>
      {kmh > 0 && <svg viewBox="0 0 12 12" className="h-3 w-3" style={{ transform: `rotate(${((-to * 180) / Math.PI).toFixed(0)}deg)` }} aria-hidden><path d="M6 11 V2 M2.5 5.5 L6 1.5 L9.5 5.5" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>}
    </div>
  );
}

/** Online: how the partner in the other car is doing. */
function Mate({ stage, mate }: { stage: GameStage; mate: Entry }) {
  useBeat(stage, 3);
  const me = stage.me, race = stage.play.session.setup.mode === "race", c = mate.car, gap = mate.pos < me.pos ? me.gap - mate.gap : mate.gap - me.gap, both = me.last && mate.last, diff = both ? me.last!.time - mate.last!.time : 0, stop = mate.stint + 1 < mate.plan.length && !mate.finished ? mate.laps - c.age + mate.plan[mate.stint].laps : 0;
  const line = mate.retired ? "Out of the race" : mate.away ? "The computer drives" : mate.pilot ? "In the pits" : mate.finished ? "Finished" : race && Number.isFinite(gap) && gap > 0 ? `${gap.toFixed(1)} s ${mate.pos < me.pos ? "ahead of" : "behind"} you` : "";
  return (
    <section aria-label={`Team-mate ${mate.racer.name}`} className="w-[230px] bg-black/70 px-3 py-2 text-white">
      <div className="flex items-baseline gap-2"><span className="font-display text-[26px] font-black leading-none">P{mate.pos}</span><span className="flex-1 truncate font-display text-[20px] font-bold leading-none">{mate.racer.name}</span><span className="h-3 w-3 self-center rounded-full border-[3px]" style={{ borderColor: COMPOUND[c.tyre] }} /></div>
      <p className="mt-1 text-[13px] text-neutral-300">{line || "On track"}</p>
      <div className="mt-1.5 grid grid-cols-3 gap-x-3 text-[12px] text-neutral-300"><span>Tyres<b className="block font-display text-[18px] font-bold leading-tight text-white tabular-nums">{Math.round((1 - Math.min(1, Math.max(...c.wear))) * 100)}%</b></span><span>Battery<b className="block font-display text-[18px] font-bold leading-tight text-white tabular-nums">{Math.round((c.ers / STORE) * 100)}%</b></span><span>{stop ? "Stop" : "Last lap"}<b className="block font-display text-[18px] font-bold leading-tight text-white tabular-nums">{stop ? `Lap ${stop}` : mate.last ? lapText(mate.last.time, 1) : "–"}</b></span></div>
      {both && <p className="mt-1 text-[13px] text-neutral-300">Last lap: you <b className="font-semibold tabular-nums" style={{ color: diff <= 0 ? "#25e06a" : "#ff7a5c" }}>{diff <= 0 ? "−" : "+"}{Math.abs(diff).toFixed(3)}</b></p>}
    </section>
  );
}

/** Online: short words to the others, by number, and what they say; and anything wrong with the line. */
function Talk({ stage, online, menu }: { stage: GameStage; online: Online; menu?: boolean }) {
  const [open, setOpen] = useState(false), keys = useRef(loadMapping().keys);
  useBeat(stage, 4);
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (keys.current.radio.includes(e.code) && !e.repeat) { setOpen((v) => !v); return; }
      const n = /^(?:Digit|Numpad)(\d)$/.exec(e.code);
      if (!open || !n) return;
      online.ask({ k: "say", n: (Number(n[1]) + 9) % 10 });
      setOpen(false);
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, [open, online]);
  const said = online.said && performance.now() - online.said.at < 6500 ? online.said : null, e = stage.me, off = online.line !== "on";
  return (
    <>
      {off ? <p role="alert" className="bg-[#ffd23f] px-4 py-2 text-[16px] font-semibold text-black">Connection lost. The computer drives your car until you are back.</p>
        : e.away && !e.finished && !menu ? <p role="status" className="bg-[#ffd23f] px-4 py-2 text-[16px] font-semibold text-black">The computer is driving. Touch the throttle to take over.</p>
        : online.ping > 260 ? <p role="status" className="bg-black/80 px-4 py-1.5 text-[14px] text-[#ffd84a]">Slow connection, {Math.round(online.ping)} ms. Other cars may jump.</p> : null}
      {said && <div role="status" className="max-w-[460px] bg-white px-4 py-2 text-black"><span className="text-[12px] text-neutral-600">{said.name} on the radio</span><p className="text-[18px] font-semibold leading-snug">{PHRASES[said.n]}</p></div>}
      {open && <ol className="grid grid-cols-2 gap-x-6 gap-y-1 bg-black/85 px-4 py-3 text-[15px] text-white">{PHRASES.map((p, i) => <li key={p} className="flex items-center gap-2"><kbd className="min-w-[22px] bg-white px-1 text-center font-sans text-[13px] font-semibold text-black">{(i + 1) % 10}</kbd>{p}</li>)}</ol>}
    </>
  );
}

export function Hud({ stage, size, online, menu }: { stage: GameStage; size: { w: number; h: number }; online?: Online; menu?: boolean }) {
  const small = size.w < 900 || size.h < 560, solo = stage.play.session.entries.length === 1, k = Math.max(0.62, Math.min(1.25, size.h / 940));
  const at = (origin: string) => ({ transform: `scale(${k})`, transformOrigin: origin }), mate = online && stage.play.session.entries.find((e) => e.human && e !== stage.me && e.racer.team === stage.me.racer.team);
  return (
    <div className="pointer-events-none absolute inset-0 select-none">
      {!solo && <div className="absolute left-4 top-4" style={at("top left")}><Order stage={stage} tall={!small} /></div>}
      <div className={`absolute top-4 ${solo ? "left-4" : "left-1/2"}`} style={{ transform: `${solo ? "" : "translateX(-50%) "}scale(${k})`, transformOrigin: solo ? "top left" : "top center" }}><Clock stage={stage} /></div>
      <div className="absolute left-1/2 top-[19%] flex flex-col items-center gap-3" style={{ transform: `translateX(-50%) scale(${k})`, transformOrigin: "top center" }}><Turning stage={stage} /><Choked stage={stage} />{online && <Talk stage={stage} online={online} menu={menu} />}<Lights stage={stage} /><Flags stage={stage} /><PitStatus stage={stage} /><Radio stage={stage} name={stage.me.racer.name} /></div>
      {!small && <div className="absolute right-4 top-4 flex flex-col items-end gap-1.5" style={at("top right")}><TrackMap stage={stage} car={stage.me.number} flags={() => ({ all: stage.play.session.control.flag !== "green", at: stage.play.session.control.yellows })} /><Air stage={stage} />{mate && <Mate stage={stage} mate={mate} />}{online && <span className="text-[12px] text-neutral-300">{keyName(loadMapping().keys.radio[0])} for the radio</span>}</div>}
      {!small && <div className="absolute bottom-4 left-4" style={at("bottom left")}><Tyres stage={stage} /></div>}
      <div className="absolute bottom-[13%] left-1/2" style={{ transform: `translateX(-50%) scale(${k})`, transformOrigin: "bottom center" }}><Wrecked stage={stage} /></div>
      <Figures stage={stage} scale={at} />
    </div>
  );
}
