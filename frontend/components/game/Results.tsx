"use client";
import { useState } from "react";
import { COMPOUND } from "@/lib/replay/livery";
import type { Session } from "@/lib/game/session";
import { teamOf } from "@/lib/game/teams";
import type { Tape } from "@/lib/game/tape";
import { classify, LEG_NAME, POINTS, type Leg, type Row } from "@/lib/game/weekend";
import { Compare } from "./Compare";
import { lapText } from "./hud/Hud";
import { Big, Choice } from "./ui";

const nth = (n: number) => `${n}${["th", "st", "nd", "rd"][n % 10 > 3 || Math.floor(n / 10) === 1 ? 0 : n % 10]}`;

/** The order at the end, with times. `next` names the session that follows, if there is one. Online `given` is the server's result, and it counts. */
export function Results({ session, me, leg, tape, given, next, again = "Race again", onNext, onAgain, onExit, onReel, exit = "Main menu" }: { session: Session; me: number; leg: Leg | null; tape?: Tape; given?: Row[]; next?: string; again?: string; onNext?: () => Promise<void> | void; onAgain?: () => void; onExit?: () => void; /** show the best moments again */ onReel?: () => void; exit?: string }) {
  const [busy, setBusy] = useState(false), [laps, setLaps] = useState(false);
  const rows = given ?? classify(session, leg), order = rows.map((r) => session.entries.find((e) => e.number === r.racer)!);
  const mine = session.entries[me], race = session.setup.mode === "race", first = order[0], pts = !!leg && POINTS[leg].length > 0, place = order.indexOf(mine) + 1, own = rows[place - 1], quick = Math.min(...rows.map((r) => r.best ?? Infinity));
  const title = race && mine.retired ? "Out of the race" : race ? (place === 1 ? "You won" : `You finished ${nth(place)}`) : session.entries.length === 1 ? "Session over" : own?.best ? (place === 1 ? "Pole position" : `${nth(place)} fastest`) : "No time set";
  const waiting = !given && session.phase !== "done" && order.some((e) => !e.finished && !e.retired);
  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-black/80">
      <div className="min-h-0 flex-1 overflow-y-auto p-6 pb-4 sm:p-12 sm:pb-4">
        <h1 className="font-display text-[56px] font-black leading-none sm:text-[84px]">{title}</h1>
        <p className="mt-1 text-lg text-neutral-300">{session.track.facts.event}{leg === "race" ? "" : `, ${leg ? LEG_NAME[leg].toLowerCase() : session.setup.mode}`}{race ? `, ${session.setup.laps} ${session.setup.laps === 1 ? "lap" : "laps"}` : ""}</p>
        {tape && <div className="mt-5"><Choice label="" value={laps ? "l" : "r"} options={[["r", "Result"], ["l", "Compare laps"]]} onChange={(v) => setLaps(v === "l")} /></div>}
        {laps && tape ? <Compare session={session} tape={tape} me={me} /> : <table className="mt-7 w-full max-w-4xl border-collapse text-left tabular-nums">
          <thead className="text-[13px] text-neutral-400"><tr><th className="w-10 py-1 pl-2 font-normal">Pos</th><th className="font-normal">Driver</th><th className="hidden font-normal sm:table-cell">Team</th><th className="text-right font-normal">{race ? "Time" : "Best lap"}</th><th className="hidden text-right font-normal sm:table-cell">{race ? "Fastest lap" : "Laps"}</th>{race && <th className="hidden w-14 text-right font-normal sm:table-cell">Stops</th>}<th className="w-14 text-right font-normal">Tyre</th>{pts && <th className="w-16 pr-3 text-right font-normal">Points</th>}</tr></thead>
          <tbody>
            {order.map((e, i) => { const r = rows[i]; return (
              <tr key={e.id} className={`border-t border-white/10 ${e === mine ? "bg-white text-black" : ""}`}>
                <td className="py-1.5 pl-2 font-display text-xl font-bold">{i + 1}</td>
                <td className="font-display text-xl font-bold"><span className="mr-2 inline-block h-4 w-1 align-[-1px]" style={{ background: teamOf(e.racer.team).color }} />{e.racer.name}</td>
                <td className="hidden sm:table-cell">{e.racer.team}</td>
                <td className="text-right">{!race ? (r.best ? (i ? `+${(r.best - rows[0].best!).toFixed(3)}` : lapText(r.best)) : "No time") : e.retired ? "Retired" : r.time !== null ? <>{i === 0 ? lapText(r.time) : r.laps < rows[0].laps ? `+${rows[0].laps - r.laps} lap${rows[0].laps - r.laps > 1 ? "s" : ""}` : `+${(r.time - rows[0].time!).toFixed(3)}`}{r.penalty > 0 && <span className="ml-1 text-[11px] opacity-70">(+{r.penalty}s)</span>}</> : "On track"}</td>
                <td className="hidden text-right sm:table-cell" style={{ color: race && r.best === quick && e !== mine ? "#c77dff" : undefined }}>{race ? lapText(r.best) : r.laps}</td>
                {race && <td className="hidden text-right sm:table-cell">{r.stops}</td>}
                <td className="text-right"><span className="mr-1 inline-block h-3 w-3 rounded-full border-[3px]" style={{ borderColor: COMPOUND[e.best && !race ? e.best.tyre : e.car.tyre] }} title={e.car.tyre.toLowerCase()} /></td>
                {pts && <td className="pr-3 text-right font-display text-xl font-bold">{r.points || ""}</td>}
              </tr>
            ); })}
          </tbody>
        </table>}
      </div>
      <div className="flex flex-wrap items-center gap-[2px] px-6 pb-6 pt-3 sm:px-12 sm:pb-10">
        {next && onNext && <Big autoFocus onClick={async () => { if (busy) return; setBusy(true); await onNext(); }}>{busy && waiting ? "Waiting for the last cars" : next}</Big>}
        {onAgain && <Big quiet={!!next} onClick={onAgain}>{again}</Big>}
        {onReel && <Big quiet onClick={onReel}>Watch the highlights</Big>}
        {onExit && <Big quiet onClick={onExit}>{exit}</Big>}
      </div>
    </div>
  );
}
