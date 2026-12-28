"use client";
/** Choosing where, how long and under which conditions to drive. */
import { useEffect, useState } from "react";
import { CIRCUITS, circuitFacts } from "@/lib/game/circuits";
import { OUTLINES } from "@/lib/game/outlines";
import type { Options } from "@/lib/game/options";
import { recordOf } from "@/lib/game/records";
import type { Mode } from "@/lib/game/session";
import { FIELD, racer } from "@/lib/game/teams";
import { sprintLaps } from "@/lib/game/weekend";
import { lapText } from "../hud/Hud";
import { DAMAGES, GHOSTS, HELPS, LINES, TROUBLES, TURNS } from "../Pause";
import { Big, Choice, Slide } from "../ui";
import { Outline } from "./Outline";

export const MODE: Record<Mode, string> = { race: "Grand Prix", trial: "Time trial", practice: "Free practice", qualifying: "Qualifying" };
export const LAPS: Record<number, number[]> = { 63: [3, 5, 14, 29, 57], 7: [3, 5, 11, 22, 44], 14: [3, 5, 18, 36, 71] };
export const WEATHERS = [["dry", "Clear"], ["cloudy", "Cloudy"], ["light", "Light rain"], ["heavy", "Heavy rain"], ["changing", "Shower later"], ["drying", "Drying road"]] as const;
export const HOURS = [["morning", "Morning"], ["afternoon", "Afternoon"], ["sunset", "Sunset"], ["night", "Night"]] as const;
const TYRES = [["", "Best for the road"], ["SOFT", "Soft"], ["MEDIUM", "Medium"], ["HARD", "Hard"], ["INTERMEDIATE", "Intermediate"], ["WET", "Wet"]] as const;
export const strength = (v: number) => (v < 20 ? "Gentle" : v < 45 ? "Amateur" : v < 70 ? "Professional" : v < 90 ? "Expert" : "Merciless");

/** Pictures of this game, taken at each circuit in each light. */
export const photoOf = (o: Pick<Options, "circuit" | "weather" | "hour">) => `/game/${o.circuit}-${o.weather === "light" || o.weather === "heavy" ? "rain" : o.hour === "night" ? "night" : o.hour === "sunset" ? "sunset" : "day"}.webp`;

/** Fades from one picture to the next once that one has arrived. */
export function Photo({ src }: { src: string }) {
  const [shown, set] = useState<{ src: string; n: number }[]>([]);
  useEffect(() => {
    let on = true;
    const im = new Image();
    im.src = src;
    im.decode().then(() => on && set((l) => [...l.slice(-1), { src, n: (l.at(-1)?.n ?? 0) + 1 }]), () => {});
    return () => { on = false; };
  }, [src]);
  // eslint-disable-next-line @next/next/no-img-element
  return <div className="absolute inset-0 overflow-hidden bg-[#070809]" aria-hidden>{shown.map((p) => <img key={p.n} src={p.src} alt="" className="photo-in absolute inset-0 h-full w-full object-cover" />)}</div>;
}

export function Event({ value: o, onChange, onStart, onBack }: { value: Options; onChange: (o: Partial<Options>) => void; onStart: () => void; onBack: () => void }) {
  const f = circuitFacts(o.circuit), out = OUTLINES[o.circuit], race = o.mode === "race", record = recordOf(o.circuit), me = racer(o.driver);
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto lg:grid lg:grid-cols-[minmax(440px,36vw)_1fr] lg:overflow-visible">
        <div className="page-in flex flex-col gap-[clamp(10px,1.55vh,20px)] px-6 pb-4 pt-6 [scrollbar-color:rgba(255,255,255,.25)_transparent] [scrollbar-width:thin] sm:px-12 lg:h-full lg:overflow-y-auto lg:pt-9">
          <div className="flex gap-[2px]" role="group" aria-label="Circuit">
            {CIRCUITS.map((c, i) => (
              <button key={c.key} type="button" data-first={i === 0 ? "" : undefined} aria-pressed={c.key === o.circuit} onClick={() => onChange({ circuit: c.key, ...(race && !LAPS[c.key].includes(o.laps) ? { laps: 5 } : {}) })}
                className={`group flex-1 px-3 pb-2.5 pt-3 text-left transition-colors ${c.key === o.circuit ? "bg-white text-black" : "bg-black/55 text-white hover:bg-white/20"}`}>
                <span className="flex h-[clamp(48px,6vh,72px)] items-center justify-center"><Outline circuit={c.key} width={34} flat={c.key === o.circuit ? "#000" : "#fff"} className="h-full w-full" /></span>
                <span className="mt-2 block font-display text-[19px] font-bold leading-none">{c.country}</span>
              </button>
            ))}
          </div>
          {!race && <Choice label="Session" value={o.mode} options={(["trial", "practice", "qualifying"] as const).map((m) => [m, MODE[m]] as const)} onChange={(mode) => onChange({ mode })} />}
          {race && <Choice label="Weekend" value={o.format} options={[["race", "The race"], ["quali", "Qualifying and race"], ["sprint", `Qualifying, sprint and race`]]} onChange={(format) => onChange({ format })} />}
          {race && <Choice label={o.format === "sprint" ? `Laps of the race; the sprint has ${sprintLaps(o.laps)}` : "Laps"} value={o.laps} options={LAPS[o.circuit].map((n, i, a) => [n, i === a.length - 1 ? `${n}, full race` : String(n)] as const)} onChange={(laps) => onChange({ laps })} />}
          {(o.mode === "practice" || o.mode === "qualifying") && <Choice label="Length" value={o.minutes} options={[[10, "10 min"], [15, "15 min"], [30, "30 min"], [60, "60 min"]]} onChange={(minutes) => onChange({ minutes })} />}
          {o.mode !== "trial" && (
            <div className="grid gap-5 sm:grid-cols-2">
              <Slide label="Opponents" value={o.rivals} min={0} max={FIELD - 1} show={(v) => (v ? String(v) : "None")} onChange={(rivals) => onChange({ rivals, grid: Math.min(o.grid, rivals + 1) })} />
              <Slide label="Their pace" value={o.strength} min={0} max={100} step={5} show={(v) => `${strength(v)}, ${v}`} onChange={(v) => onChange({ strength: v })} />
              {race && o.format === "race" && o.rivals > 0 && <Slide label="You start" value={Math.min(o.grid, o.rivals + 1)} min={1} max={o.rivals + 1} show={(v) => (v === 1 ? "On pole" : v === o.rivals + 1 ? "Last" : `From ${v}`)} onChange={(grid) => onChange({ grid })} />}
            </div>
          )}
          {(o.mode === "trial" || o.mode === "practice") && <Choice label="Ghost car to race against" value={o.ghost} options={GHOSTS} onChange={(ghost) => onChange({ ghost })} />}
          {o.mode === "trial" && o.ghost === "computer" && <Slide label="Its pace" value={o.strength} min={0} max={100} step={5} show={(v) => `${strength(v)}, ${v}`} onChange={(v) => onChange({ strength: v })} />}
          <Choice label="Weather" value={o.weather} options={WEATHERS} onChange={(weather) => onChange({ weather })} />
          <Choice label="Time of day" value={o.hour} options={HOURS} onChange={(hour) => onChange({ hour })} />
          <Choice label="Tyres at the start" value={o.tyre ?? ""} options={TYRES} onChange={(t) => onChange({ tyre: t || null })} />
          <Choice label="Driving help: steering, braking, grip, gears" value={o.help} options={HELPS} onChange={(help) => onChange({ help })} />
          <Choice label="Racing line on the road" value={o.line} options={LINES} onChange={(line) => onChange({ line })} />
          {race && <Choice label="Tyres and fuel" value={o.scaled ? "s" : "r"} options={[["s", "Wear as if over the full distance"], ["r", "Wear as in reality"]]} onChange={(v) => onChange({ scaled: v === "s" })} />}
          <Choice label="Damage" value={o.damage} options={DAMAGES} onChange={(damage) => onChange({ damage })} />
          <Choice label="Turn back time after a mistake" value={o.rewind} options={TURNS} onChange={(rewind) => onChange({ rewind })} />
          {race && <Choice label="Opponents break down or make mistakes" value={o.trouble} options={TROUBLES} onChange={(trouble) => onChange({ trouble })} />}
          {race && <Choice label="Safety car" value={o.safety ? "y" : "n"} options={[["y", "When the road is blocked"], ["n", "Never"]]} onChange={(v) => onChange({ safety: v === "y" })} />}
        </div>
        <div className="order-first flex flex-col justify-between gap-4 px-6 pt-6 sm:px-12 lg:order-none lg:pb-4 lg:pt-9">
          <div key={o.circuit} className="page-in">
            <h1 className="font-display text-[clamp(44px,6.4vw,118px)] font-black leading-[0.86] [text-shadow:0_2px_30px_rgba(0,0,0,.45)]">{f.name}</h1>
            <p className="mt-3 text-[clamp(16px,1.15vw,20px)] text-neutral-100 [text-shadow:0_1px_10px_rgba(0,0,0,.8)]">{f.event}, {race ? `${o.laps} laps, ${(o.laps * out.km).toFixed(0)} km` : MODE[o.mode].toLowerCase()}</p>
          </div>
          <Outline circuit={o.circuit} className="mx-auto hidden h-[40vh] w-full max-w-[980px] drop-shadow-2xl lg:mb-[16vh] lg:block" />
          <dl className="flex flex-wrap items-end gap-x-9 gap-y-2 [text-shadow:0_1px_10px_rgba(0,0,0,.8)]">
            {[["Length", `${out.km.toFixed(3)} km`], ["Turns", out.turns], ["Climb", `${out.climb} m`], ["Slowest corner", `${out.slow} km/h`], ["Top speed", `${out.top} km/h`], ["Your best lap", record ? lapText(record.time) : "None yet"]].map(([k, v]) => <div key={k as string}><dt className="text-[14px] text-neutral-300">{k}</dt><dd className="font-display text-[27px] font-bold leading-none">{v}</dd></div>)}
          </dl>
        </div>
      </div>
      <div className="flex items-center gap-[2px] bg-gradient-to-t from-black/80 to-transparent px-6 pb-6 pt-3 sm:px-12 lg:pb-9">
        <Big onClick={onStart}>{race && o.format === "race" ? "To the grid" : race ? "To qualifying" : "Out on track"}</Big>
        <Big quiet onClick={onBack}>Back</Big>
        {me && <p className="ml-5 hidden text-[15px] text-neutral-200 sm:block">{me.name}, {me.team}</p>}
      </div>
    </div>
  );
}
