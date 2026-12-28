"use client";
/** Calendar, what the team wants, and the tables of a championship. */
import { circuitFacts } from "@/lib/game/circuits";
import { drivers, goalText, nameOf, teams, type Season } from "@/lib/game/season";
import { teamOf } from "@/lib/game/teams";
import { Outline } from "../menu/Outline";

const HOUR = { morning: "in the morning", afternoon: "in the afternoon", sunset: "at sunset", night: "at night" }, SKY = { dry: "", cloudy: ", cloudy", light: ", light rain", heavy: ", heavy rain", changing: ", showers expected", drying: ", wet road" };
const FORMAT = { race: "Race", quali: "Qualifying and race", sprint: "Qualifying, sprint and race" };
export const roundText = (s: Season, k: number) => { const r = s.rounds[k]; return `${FORMAT[r.format]}, ${r.laps} laps ${HOUR[r.hour]}${SKY[r.weather]}`; };

export function Calendar({ season: s }: { season: Season }) {
  const own = (k: number) => s.results.filter((e) => e.round === k && e.leg === "race").flatMap((e) => e.rows.filter((r) => teamOf(s.team).name === s.team && s.people.some((p) => p.driver === r.racer))).map((r) => `P${r.pos}`).join(" and ");
  return (
    <ol className="flex flex-col gap-[2px]">
      {s.rounds.map((r, k) => {
        const next = k === s.at, done = k < s.at;
        return (
          <li key={k} aria-current={next ? "step" : undefined} className={`flex items-center gap-4 px-3 py-[clamp(5px,0.9vh,10px)] ${next ? "bg-white text-black" : "bg-black/45 text-white"}`}>
            <span className="h-9 w-12 shrink-0"><Outline circuit={r.circuit} width={46} flat={next ? "#000" : done ? "rgba(255,255,255,.45)" : "#fff"} className="h-full w-full" /></span>
            <span className="min-w-0 flex-1"><b className={`block truncate font-display text-[clamp(18px,2.1vh,22px)] font-bold leading-tight ${done ? "text-neutral-400" : ""}`}>{r.title}</b>{next && <span className="block text-[14px] leading-tight">{roundText(s, k)}</span>}</span>
            {done ? <span className="font-display text-[20px] font-bold tabular-nums">{own(k) || "–"}</span> : !next && <span className="text-[14px] text-neutral-400">{circuitFacts(r.circuit).country}</span>}
          </li>
        );
      })}
    </ol>
  );
}

export function Goals({ season: s, round = Math.min(s.at, s.rounds.length - 1) }: { season: Season; round?: number }) {
  return (
    <ul className="flex flex-col gap-1.5 text-[17px]">
      {s.goals[round].map((g, i) => <li key={i} className="flex items-baseline gap-2.5"><span aria-hidden className="w-4 font-bold" style={{ color: g.done ? "#25e06a" : g.done === false ? "#ff7a5c" : "rgba(255,255,255,.5)" }}>{g.done ? "✓" : g.done === false ? "✕" : "–"}</span><span className={g.done === false ? "text-neutral-400" : ""}>{goalText(g)}<span className="sr-only">{g.done === null ? "" : g.done ? ", done" : ", missed"}</span></span></li>)}
    </ul>
  );
}

export function Tables({ season: s, rows = 10 }: { season: Season; rows?: number }) {
  const d = drivers(s), t = teams(s), people = s.people.map((p) => p.driver);
  // the first few, and always the people themselves
  const show = d.map((x, i) => ({ ...x, i })).filter((x) => x.i < rows || people.includes(x.racer));
  const cell = "flex items-center gap-2.5 px-3 py-[clamp(2px,0.4vh,5px)] tabular-nums";
  return (
    <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
      <section aria-label="Constructors">
        <h3 className="mb-2 text-[14px] text-neutral-300">Constructors</h3>
        <ol>{t.map((x, i) => <li key={x.team} className={`${cell} ${x.team === s.team ? "bg-white text-black" : ""}`}><span className="w-6 text-right font-display text-[18px] font-bold">{i + 1}</span><i className="h-4 w-1" style={{ background: teamOf(x.team).color }} /><span className="flex-1 font-display text-[18px] font-bold leading-tight">{teamOf(x.team).short}</span><b className="font-display text-[18px]">{x.points}</b></li>)}</ol>
      </section>
      <section aria-label="Drivers">
        <h3 className="mb-2 text-[14px] text-neutral-300">Drivers</h3>
        <ol>{show.map((x) => <li key={x.racer} className={`${cell} ${people.includes(x.racer) ? "bg-white text-black" : ""}`}><span className="w-6 text-right font-display text-[18px] font-bold">{x.i + 1}</span><i className="h-4 w-1" style={{ background: teamOf(x.team).color }} /><span className="flex-1 truncate font-display text-[18px] font-bold leading-tight">{nameOf(s, x.racer)}</span><b className="font-display text-[18px]">{x.points}</b></li>)}</ol>
      </section>
    </div>
  );
}
