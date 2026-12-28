"use client";
/** Everybody who will race together, what they race, and who is ready. */
import { useEffect, useState } from "react";
import { CIRCUITS, circuitFacts } from "@/lib/game/circuits";
import type { Online } from "@/lib/game/online";
import type { Options } from "@/lib/game/options";
import { over } from "@/lib/game/season";
import type { Member, Room } from "@/lib/game/talk";
import { FIELD, mateOf, racer, RACERS, TEAMS, teamOf } from "@/lib/game/teams";
import { LEG_NAME, LEGS, sprintLaps } from "@/lib/game/weekend";
import { HOURS, LAPS, strength, WEATHERS } from "../menu/Event";
import { BUILT, builtHere, type Built } from "../own/built";
import { chooseCar, chosenCar, shownCar } from "../own/choice";
import { Outline } from "../menu/Outline";
import { DAMAGES, HELPS, LINES, TROUBLES } from "../Pause";
import { Big, Choice, Slide } from "../ui";
import { Calendar, Goals, Tables } from "./SeasonView";

const named = <T extends string>(l: readonly (readonly [T, string])[], v: T) => l.find(([k]) => k === v)?.[1].toLowerCase() ?? "";

export function Lobby({ online: o, room: r, line, onLine, onLeave }: { online: Online; room: Room; line: Options["line"]; onLine: (l: Options["line"]) => void; onLeave: () => void }) {
  const me = r.people.find((p) => p.id === o.id), s = r.season, f = circuitFacts(r.options.circuit), legs = r.options.mode === "race" ? LEGS[r.options.format] : [], [tab, setTab] = useState<"next" | "tables">("next"), [seats, setSeats] = useState(false), [copied, setCopied] = useState(false);
  const missing = r.people.filter((p) => p.here && !p.ready), left = r.size - r.people.length, done = !!s && over(s), counting = r.state === "count", [n, setN] = useState(r.count);
  useEffect(() => { setN(r.count); if (!counting) return; const id = setInterval(() => setN((v) => Math.max(0, v - 1)), 1000); return () => clearInterval(id); }, [counting, r.count]);
  // the others are told which car this is, and again after a dropped line
  const [built, setBuilt] = useState<Built[]>([]), [car, setCar] = useState(chosenCar);
  useEffect(() => { void builtHere().then(setBuilt); }, []);
  const shown = me?.car ?? "team", told = !!me;
  useEffect(() => { if (told && shown !== shownCar()) o.ask({ k: "seat", car: shownCar() }); }, [o, told, shown, car]);
  const invite = async () => { const link = `${location.origin}/play?join=${r.code}`; try { await navigator.clipboard.writeText(link); } catch { prompt("The link to this lobby", link); } setCopied(true); setTimeout(() => setCopied(false), 2500); };
  if (!me) return null;
  const set = (options: Partial<Options>) => o.ask({ k: "options", options }), op = r.options, part = legs[r.part], what = op.mode === "race" ? (legs.length > 1 ? `${LEG_NAME[part]} next` : `${op.laps} laps`) : `${op.minutes} minutes of ${op.mode}`;
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto lg:grid lg:grid-cols-[minmax(460px,40vw)_1fr] lg:overflow-visible">
        <div className="page-in flex flex-col gap-[clamp(12px,2vh,26px)] px-6 pb-4 pt-6 [scrollbar-color:rgba(255,255,255,.25)_transparent] [scrollbar-width:thin] sm:px-12 lg:h-full lg:overflow-y-auto lg:pt-9">
          <div>
            <h1 className="font-display text-[clamp(38px,4.4vw,76px)] font-black leading-[0.9]">{done ? "Championship over" : s ? s.rounds[s.at].title : f.name}</h1>
            <p className="mt-2 text-[17px] text-neutral-200">{done ? s!.team : s ? `Round ${s.at + 1} of ${s.rounds.length} for ${s.team}. ${what}.` : `${what}, ${named(WEATHERS, op.weather)}, ${named(HOURS, op.hour)}.`}</p>
          </div>

          <ul className="flex flex-col gap-[2px]">
            {r.people.map((p) => <Seat key={p.id} p={p} mine={p === me} kick={me.host && p !== me && r.state === "lobby" && !s?.results.length ? () => o.ask({ k: "kick", id: p.id }) : undefined} />)}
            {r.kind === "duo" && left > 0 && <li className="flex min-h-[62px] items-center gap-4 bg-black/30 px-4 text-[16px] text-neutral-300"><span className="font-display text-[40px] font-black italic leading-none opacity-40">{mateOf(racer(me.driver)!)?.number}</span><span>Free for your team-mate. The computer takes this car if nobody comes.</span></li>}
            {r.kind === "open" && left > 0 && <li className="bg-black/30 px-4 py-2.5 text-[15px] text-neutral-300">{left} more can join.{op.rivals > 0 ? " The computer drives the rest of the field." : ""}</li>}
          </ul>

          {(left > 0 || r.open) && !(s && s.people.length > 1) && (
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
              <div><p className="text-[14px] text-neutral-300">Code</p><p className="select-text font-display text-[46px] font-black leading-none tracking-[0.06em]">{r.code}</p></div>
              <button type="button" onClick={invite} className="bg-white/10 px-4 py-2.5 text-[16px] font-semibold transition-colors hover:bg-white/20" aria-live="polite">{copied ? "Copied" : "Copy the invite link"}</button>
              {me.host && !s && <Choice label="Who can see this lobby" value={r.open ? "o" : "c"} options={[["c", "Whoever has the code"], ["o", "Everybody"]]} onChange={(v) => o.ask({ k: "open", open: v === "o" })} />}
            </div>
          )}

          {!done && <div className="flex flex-col gap-[clamp(10px,1.55vh,20px)]">
            {r.kind === "duo" ? !s?.results.length && <Choice label="Your car" value={me.driver} options={RACERS.filter((x) => x.team === racer(me.driver)!.team).map((x) => [x.number, `${x.number}, ${x.name}`] as const)} onChange={(driver) => o.ask({ k: "seat", driver })} />
              : <div><p className="mb-1.5 text-[14px] text-neutral-300">Your car</p><button type="button" aria-expanded={seats} onClick={() => setSeats(!seats)} className="bg-white/10 px-3 py-1.5 text-[15px] hover:bg-white/20">{me.driver}, {racer(me.driver)!.team}. {seats ? "Close" : "Take another"}</button></div>}
            {seats && r.kind === "open" && <Seats taken={r.people} mine={me.driver} onPick={(driver) => o.ask({ k: "seat", driver })} />}
            {me.host && r.kind === "duo" && !s && <label className="block text-[14px] text-neutral-300">Team <select value={racer(me.driver)!.team} onChange={(e) => o.ask({ k: "seat", driver: RACERS.find((x) => x.team === e.target.value)!.number })} className="ml-2 bg-[#1b1d22] px-2 py-1.5 text-[15px] text-white">{TEAMS.map((t) => <option key={t.name}>{t.name}</option>)}</select></label>}
            {built.length > 0 && <Choice label="Your car looks like" value={BUILT.some((b) => b.id === car) ? car : "team"} options={[["team", "Team car"], ...built.map((b) => [b.id, b.name] as const)]} onChange={(c) => { chooseCar(c); setCar(c); }} />}
            <Choice label="Driving help for you: steering, braking, grip, gears" value={me.help} options={HELPS} onChange={(help) => o.ask({ k: "seat", help })} />
            <Choice label="Racing line on your road" value={line} options={LINES} onChange={onLine} />
          </div>}

          {!s && me.host && <div className="flex flex-col gap-[clamp(10px,1.55vh,20px)] border-t border-white/15 pt-5">
            <Choice label="Circuit" value={op.circuit} options={CIRCUITS.map((c) => [c.key, c.country] as const)} onChange={(circuit) => set({ circuit, laps: LAPS[circuit].includes(op.laps) ? op.laps : 5 })} />
            <Choice label="Session" value={op.mode === "race" ? op.format : op.mode} options={[["practice", "Practice"], ["race", "The race"], ["quali", "Qualifying and race"], ["sprint", "Qualifying, sprint, race"]]} onChange={(v) => set(v === "practice" || v === "qualifying" || v === "trial" ? { mode: v } : { mode: "race", format: v as Options["format"] })} />
            {op.mode === "race" ? <Choice label={op.format === "sprint" ? `Laps of the race; the sprint has ${sprintLaps(op.laps)}` : "Laps"} value={op.laps} options={LAPS[op.circuit].map((v) => [v, String(v)] as const)} onChange={(laps) => set({ laps })} /> : <Choice label="Length" value={op.minutes} options={[[10, "10 min"], [15, "15 min"], [30, "30 min"]]} onChange={(minutes) => set({ minutes })} />}
            <div className="grid gap-5 sm:grid-cols-2"><Slide label="Computer drivers" value={op.rivals} min={0} max={FIELD - 1} show={(v) => (v ? String(v) : "None")} onChange={(rivals) => set({ rivals })} /><Slide label="Their pace" value={op.strength} min={0} max={100} step={5} show={(v) => `${strength(v)}, ${v}`} onChange={(v) => set({ strength: v })} /></div>
            <Choice label="Weather" value={op.weather} options={WEATHERS} onChange={(weather) => set({ weather })} />
            <Choice label="Time of day" value={op.hour} options={HOURS} onChange={(hour) => set({ hour })} />
            <Choice label="Damage" value={op.damage} options={DAMAGES} onChange={(damage) => set({ damage })} />
            {op.mode === "race" && <Choice label="Computer drivers break down or make mistakes" value={op.trouble} options={TROUBLES} onChange={(trouble) => set({ trouble })} />}
            {op.mode === "race" && <Choice label="Safety car" value={op.safety ? "y" : "n"} options={[["y", "When the road is blocked"], ["n", "Never"]]} onChange={(v) => set({ safety: v === "y" })} />}
          </div>}
        </div>

        <div className="flex min-h-0 flex-col gap-5 px-6 pb-4 pt-6 [scrollbar-color:rgba(255,255,255,.25)_transparent] [scrollbar-width:thin] sm:px-12 lg:overflow-y-auto lg:pt-9">
          {s ? <>
            <Choice label="" value={tab} options={[["next", "Season"], ["tables", "Standings"]]} onChange={setTab} />
            {tab === "next" ? <div className="page-in grid gap-6 xl:grid-cols-[1.4fr_1fr]"><Calendar season={s} /><div><h2 className="mb-2.5 text-[14px] text-neutral-300">{done ? "The last weekend" : "What the team wants"}</h2><Goals season={s} /></div></div> : <div className="page-in"><Tables season={s} /></div>}
          </> : <>
            <Outline circuit={op.circuit} className="m-auto hidden h-[46vh] w-full max-w-[980px] drop-shadow-2xl lg:block" />
          </>}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-[2px] bg-gradient-to-t from-black/80 to-transparent px-6 pb-6 pt-3 sm:px-12 lg:pb-9">
        {!done && <Big autoFocus quiet={me.ready} onClick={() => o.ask({ k: "ready", on: !me.ready })}>{me.ready ? "Not ready after all" : "Ready"}</Big>}
        <Big quiet onClick={onLeave}>Leave the lobby</Big>
        <p role="status" className="ml-5 font-display text-[22px] font-bold">{counting ? `Starting in ${Math.max(1, n)}` : me.ready && missing.length ? `Waiting for ${missing.map((p) => p.name).join(" and ")}` : ""}</p>
      </div>
    </div>
  );
}

function Seat({ p, mine, kick }: { p: Member; mine: boolean; kick?: () => void }) {
  const r = racer(p.driver)!, t = teamOf(r.team);
  return (
    <li className={`flex min-h-[62px] items-center gap-4 px-4 ${mine ? "bg-white text-black" : "bg-black/45"} ${p.here ? "" : "opacity-55"}`}>
      <span className="w-[52px] text-center font-display text-[40px] font-black italic leading-none" style={{ color: t.color }}>{r.number}</span>
      <span className="min-w-0 flex-1 leading-tight"><b className="block truncate font-display text-[26px] font-bold leading-none">{p.name}</b><span className={`text-[14px] ${mine ? "text-neutral-600" : "text-neutral-300"}`}>{r.team}{p.host ? ", host" : ""}{!p.here ? ", connection lost" : p.ping > 0 ? `, ${p.ping} ms` : ""}</span></span>
      {kick && <button type="button" onClick={kick} className="px-2 py-1 text-[14px] text-neutral-300 hover:bg-signal hover:text-white">Remove</button>}
      <span className="font-display text-[22px] font-bold" style={{ color: p.ready ? (mine ? "#0a8f3c" : "#25e06a") : undefined }}>{p.ready ? "Ready" : <span className={mine ? "text-neutral-500" : "text-neutral-400"}>Not ready</span>}</span>
    </li>
  );
}

function Seats({ taken, mine, onPick }: { taken: Member[]; mine: number; onPick: (n: number) => void }) {
  return (
    <div className="grid grid-cols-2 gap-[2px] sm:grid-cols-4" role="group" aria-label="Cars">
      {TEAMS.flatMap((t) => RACERS.filter((r) => r.team === t.name).map((r) => {
        const by = taken.find((p) => p.driver === r.number);
        return <button key={r.number} type="button" disabled={!!by && r.number !== mine} aria-pressed={r.number === mine} onClick={() => onPick(r.number)} className={`flex items-center gap-2 px-2.5 py-1.5 text-left text-[14px] leading-tight transition-colors ${r.number === mine ? "bg-white text-black" : by ? "bg-black/20 text-neutral-500" : "bg-black/45 hover:bg-white/20"}`}><b className="w-6 font-display text-[19px] font-black italic" style={{ color: r.number === mine ? undefined : t.color }}>{r.number}</b>{by ? by.name : t.short}</button>;
      }))}
    </div>
  );
}
