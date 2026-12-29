"use client";
/** Every circuit of the game to choose from: a scrolling board with the shape of each. */
import { useEffect, useRef, useState } from "react";
import { CIRCUITS } from "@/lib/game/circuits";
import { Outline } from "./Outline";

/** Circuits no longer on the calendar have keys from 1000 on. */
const CLASSIC = 1000;
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const SORTED = [...CIRCUITS].sort((a, b) => a.name.localeCompare(b.name));

export function Circuits({ value, onChange }: { value: number; onChange: (key: number) => void }) {
  const [find, setFind] = useState(""), box = useRef<HTMLDivElement>(null);
  const [era, setEra] = useState<"now" | "past">(value >= CLASSIC ? "past" : "now"), past = SORTED.some((c) => c.key >= CLASSIC);
  const words = plain(find).split(/\s+/).filter(Boolean);
  const list = SORTED.filter((c) => (words.length ? words.every((w) => plain(`${c.name} ${c.place} ${c.country} ${c.event}`).includes(w)) : !past || (era === "past") === c.key >= CLASSIC));
  // the chosen one is in view when the page opens
  useEffect(() => { const b = box.current, t = b?.querySelector<HTMLElement>("[aria-pressed=true]"); if (b && t) b.scrollTop = t.offsetTop - b.clientHeight / 2 + t.clientHeight / 2; }, [era]);
  return (
    <div role="group" aria-label="Circuit">
      <div className="mb-[2px] flex items-stretch gap-[2px]">
        {past && ([["now", "Today"], ["past", "Classic"]] as const).map(([k, name]) => <button key={k} type="button" aria-pressed={era === k && !words.length} onClick={() => { setEra(k); setFind(""); }} className={`px-4 py-1.5 text-[15px] ${era === k && !words.length ? "bg-white font-semibold text-black" : "bg-black/55 text-white hover:bg-white/20"}`}>{name}</button>)}
        <input value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder={`Find one of ${CIRCUITS.length} circuits`} aria-label="Find a circuit" className="min-w-0 flex-1 bg-black/55 px-3 py-1.5 text-[15px] text-white placeholder:text-neutral-400" />
      </div>
      <div ref={box} className="relative grid max-h-[clamp(210px,33vh,390px)] grid-cols-3 gap-[2px] overflow-y-auto [scrollbar-color:rgba(255,255,255,.35)_transparent] [scrollbar-width:thin] sm:grid-cols-4">
        {list.map((c) => (
          <button key={c.key} type="button" data-first={c.key === value ? "" : undefined} aria-pressed={c.key === value} onClick={() => onChange(c.key)} title={c.place}
            className={`px-3 pb-2 pt-2.5 text-left transition-colors ${c.key === value ? "bg-white text-black" : "bg-black/55 text-white hover:bg-white/20"}`}>
            <span className="flex h-[clamp(40px,5.2vh,60px)] items-center justify-center"><Outline circuit={c.key} width={34} flat={c.key === value ? "#000" : "#fff"} className="h-full w-full" /></span>
            <span className="mt-1.5 line-clamp-2 font-display text-[17px] font-bold leading-[1.1]">{c.name}</span>
          </button>
        ))}
        {!list.length && <p className="col-span-full bg-black/55 px-3 py-4 text-[15px] text-neutral-300">No circuit has that name.</p>}
      </div>
    </div>
  );
}
