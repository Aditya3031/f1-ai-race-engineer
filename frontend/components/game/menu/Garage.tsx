"use client";
/** Whose car to drive, seen from all sides. */
import type { ReactNode } from "react";
import type { SpotName } from "./showroom";
import { RACERS, TEAMS, teamOf, racer } from "@/lib/game/teams";
import { Big, Choice } from "../ui";

export const VIEWPOINTS: [SpotName, string][] = [["team", "Whole car"], ["side", "Side"], ["nose", "Nose"], ["cockpit", "Cockpit"], ["tail", "Rear"]];

export type Shelf = "driver" | "car";
export function Garage({ driver, spot, flap, shelf, own, children, onShelf, onDriver, onSpot, onFlap, onBack }: { driver: number; spot: SpotName; flap: boolean; shelf: Shelf; own: boolean; children: ReactNode; onShelf: (s: Shelf) => void; onDriver: (n: number) => void; onSpot: (s: SpotName) => void; onFlap: (open: boolean) => void; onBack: () => void }) {
  const mine = racer(driver)!, team = teamOf(mine.team);
  return (
    <div className="flex h-full flex-col justify-end lg:justify-between">
      <div className="page-in max-h-[52vh] overflow-y-auto overflow-x-hidden px-6 pt-6 [scrollbar-color:rgba(255,255,255,.25)_transparent] [scrollbar-width:thin] sm:px-12 lg:max-h-none lg:w-[min(640px,44vw)] lg:pt-9">
        <h1 className="font-display text-[clamp(38px,4.4vw,76px)] font-black leading-none">{team.name}</h1>
        <div className="mt-4"><Choice label="" value={shelf} options={[["driver", "Team and driver"], ["car", "Car"]]} onChange={onShelf} /></div>
        {shelf === "car" ? children : <div className="mt-4 grid grid-cols-1 gap-[2px]" role="group" aria-label="Driver">
          {TEAMS.map((t) => (
            <div key={t.name} className="flex items-stretch gap-[2px]">
              <span className={`flex w-[168px] items-center gap-3 px-3 py-[clamp(5px,0.8vh,9px)] font-display text-[clamp(18px,2.2vh,23px)] font-bold leading-none ${t === team ? "bg-white text-black" : "bg-black/45"}`}><i className="h-5 w-1.5" style={{ background: t.color }} />{t.short}</span>
              {RACERS.filter((r) => r.team === t.name).map((r) => (
                <button key={r.number} type="button" data-first={r === mine ? "" : undefined} aria-pressed={r === mine} onClick={() => onDriver(r.number)}
                  className={`flex flex-1 items-center gap-2.5 px-3 text-left text-[15px] leading-tight transition-colors ${r === mine ? "bg-white font-semibold text-black" : "bg-black/45 text-neutral-200 hover:bg-white/20"}`}>
                  <span className="w-7 font-display text-[clamp(18px,2.2vh,23px)] font-black italic" style={{ color: r === mine ? undefined : t.color }}>{r.number}</span><span className="hidden sm:inline">{r.name}</span><span className="sm:hidden">{r.code}</span>
                </button>
              ))}
            </div>
          ))}
        </div>}
      </div>
      <div className="flex flex-wrap items-end gap-x-10 gap-y-4 px-6 pb-6 pt-4 sm:px-12 lg:pb-9">
        <Big onClick={onBack}>Take this seat</Big>
        <Choice label="Look at" value={spot} options={VIEWPOINTS} onChange={onSpot} />
        {!own && <Choice label="Rear wing flap" value={flap ? "o" : "s"} options={[["s", "Shut"], ["o", "Open"]]} onChange={(v) => onFlap(v === "o")} />}
        <p className="hidden pb-1.5 text-[15px] text-neutral-300 xl:block">Drag the car to turn it.</p>
      </div>
    </div>
  );
}
