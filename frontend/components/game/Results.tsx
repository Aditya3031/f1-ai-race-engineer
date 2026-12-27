"use client";
import { COMPOUND } from "@/lib/replay/livery";
import type { Session } from "@/lib/game/session";
import { teamOf } from "@/lib/game/teams";
import { lapText } from "./hud/Hud";
import { Big } from "./ui";

/** Final order with times. */
export function Results({ session, me, onAgain, onExit }: { session: Session; me: number; onAgain: () => void; onExit: () => void }) {
  const mine = session.entries[me], race = session.setup.mode === "race", first = session.order[0], fast = session.bestLap?.car;
  return (
    <div className="absolute inset-0 z-30 flex flex-col overflow-y-auto bg-black/80 p-6 sm:p-12">
      <h1 className="font-display text-[56px] font-black leading-none sm:text-[84px]">{race ? (mine.pos === 1 ? "You won" : `You finished ${mine.pos}${["th", "st", "nd", "rd"][mine.pos % 10 > 3 || Math.floor(mine.pos / 10) === 1 ? 0 : mine.pos % 10]}`) : "Session over"}</h1>
      <p className="mt-1 text-lg text-neutral-300">{session.track.facts.event}, {race ? `${session.setup.laps} laps` : session.setup.mode}</p>
      <table className="mt-8 w-full max-w-3xl border-collapse text-left tabular-nums">
        <thead className="text-[13px] text-neutral-400"><tr><th className="w-10 py-1 font-normal">Pos</th><th className="font-normal">Driver</th><th className="hidden font-normal sm:table-cell">Team</th><th className="text-right font-normal">{race ? "Time" : "Best lap"}</th><th className="hidden text-right font-normal sm:table-cell">Fastest lap</th><th className="hidden w-12 text-right font-normal sm:table-cell">Stops</th><th className="w-14 text-right font-normal">Tyre</th></tr></thead>
        <tbody>
          {session.order.map((e, i) => (
            <tr key={e.id} className={`border-t border-white/10 ${e === mine ? "bg-white text-black" : ""}`}>
              <td className="py-1.5 pl-2 font-display text-xl font-bold">{i + 1}</td>
              <td className="font-display text-xl font-bold"><span className="mr-2 inline-block h-4 w-1 align-[-1px]" style={{ background: teamOf(e.racer.team).color }} />{e.racer.name}</td>
              <td className="hidden sm:table-cell">{e.racer.team}</td>
              <td className="text-right">{!race ? lapText(e.best?.time) : e.out ? "Retired" : e.finished ? <>{i === 0 ? lapText(e.finished - session.green) : `+${(e.finished - first.finished).toFixed(3)}`}{e.penalty > 0 && <span className="ml-1 text-[11px] opacity-70">(+{e.penalty}s)</span>}</> : "Still running"}</td>
              <td className="hidden text-right sm:table-cell" style={{ color: e.id === fast && e !== mine ? "#c77dff" : undefined }}>{lapText(e.best?.time)}</td>
              <td className="hidden text-right sm:table-cell">{race ? e.pitStops : "—"}</td>
              <td className="pr-3 text-right"><span className="inline-block h-3 w-3 rounded-full border-[3px]" style={{ borderColor: COMPOUND[e.car.tyre] }} title={e.car.tyre.toLowerCase()} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-8 flex gap-[2px]"><Big onClick={onAgain}>Race again</Big><Big quiet onClick={onExit}>Main menu</Big></div>
    </div>
  );
}
