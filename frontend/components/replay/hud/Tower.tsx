"use client";
import { memo, useState } from "react";
import { COMPOUND } from "@/lib/replay/livery";
import { fmtGap, type TowerRow } from "@/lib/replay/timing";

const ROW = 25;

/** Timing tower. Order, gaps, tyres and stops are the official feed's values. */
export const Tower = memo(function Tower({ rows, focus, onPick, compact, instant }: { rows: TowerRow[]; focus: number | null; onPick: (n: number) => void; compact: boolean; instant: boolean }) {
  const [mode, setMode] = useState<"interval" | "gap">("interval");
  const shown = compact ? rows.slice(0, 6) : rows;
  const at = new Map(shown.map((r, i) => [r.d.number, i]));
  // stable DOM order, so rows slide past each other instead of swapping text
  const byNumber = [...shown].sort((a, b) => a.d.number - b.d.number);
  return (
    <div>
      <button onClick={() => setMode(mode === "interval" ? "gap" : "interval")} className="flex w-full justify-between bg-black/70 px-2.5 py-1 text-[11px] text-neutral-300 hover:text-white" title="Switch between gap to the car ahead and gap to the leader">
        <span>{mode === "interval" ? "Interval" : "Gap to leader"}</span>
        <span aria-hidden>⇄</span>
      </button>
      <ul className="relative overflow-hidden bg-black/65" style={{ height: shown.length * ROW }}>
        {byNumber.map((r) => {
          const i = at.get(r.d.number)!;
          const right = r.finished && r.d.result ? "FIN" : r.out ? "OUT" : r.lost ? "No signal" : r.pit ? "PIT" : i === 0 ? (mode === "gap" ? "Leader" : `Lap ${r.lap}`) : fmtGap(mode === "gap" ? r.gap : r.interval);
          const on = focus === r.d.number;
          return (
            <li key={r.d.number} className={`absolute inset-x-0 ${instant ? "" : "transition-transform duration-500 ease-out"}`} style={{ height: ROW, transform: `translateY(${i * ROW}px)`, zIndex: on ? 2 : 1 }}>
              <button onClick={() => onPick(r.d.number)} aria-pressed={on} aria-label={`Follow ${r.d.name}`} className={`flex h-full w-full items-center gap-2 pr-2 text-left tabular-nums ${on ? "bg-neutral-100 text-black" : "text-neutral-100 hover:bg-white/10"} ${r.out ? "opacity-45" : ""}`}>
                <span className={`w-6 text-right font-display text-[15px] font-bold ${i === 0 && !on ? "text-white" : ""}`}>{r.out ? "" : i + 1}</span>
                <span className="h-[15px] w-[3px]" style={{ background: r.d.color }} />
                <span className="w-9 font-display text-[16px] font-bold leading-none">{r.d.code}</span>
                <span className={`ml-auto text-[12px] ${r.pit ? "font-semibold text-amber-300" : ""} ${on ? "!text-black" : ""}`}>{right}</span>
                <span className="flex w-4 justify-center" title={r.compound ? `${r.compound.toLowerCase()} tyres, ${r.tyreAge} laps old` : undefined}>
                  {r.compound && !r.out && <span className="h-[11px] w-[11px] rounded-full border-[2.5px]" style={{ borderColor: on && r.compound === "HARD" ? "#888" : COMPOUND[r.compound] }} />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
});
