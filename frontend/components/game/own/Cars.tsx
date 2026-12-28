"use client";
/** The garage's second page: the usual car, or one from a file on this computer. */
import { useRef } from "react";
import type { Built } from "./built";
import type { Chosen } from "./choice";
import type { Kept } from "./store";

const row = (on: boolean) => `flex w-full items-center gap-4 px-4 py-[clamp(8px,1.2vh,13px)] text-left transition-colors ${on ? "bg-white text-black" : "bg-black/45 text-neutral-100 hover:bg-white/20"}`;

export function Cars({ chosen, built, kept, busy, onChoose, onOpen, onTurn, onRemove }: { chosen: Chosen; built: Built[]; kept: Kept[]; busy: boolean; onChoose: (c: Chosen) => void; onOpen: (f: File) => void; onTurn: (id: string) => void; onRemove: (id: string) => void }) {
  const pick = useRef<HTMLInputElement>(null), mine = kept.find((k) => k.id === chosen);
  return (
    <div className="mt-5">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-[2px]" role="group" aria-label="Car">
        <button type="button" data-first={chosen === "team" ? "" : undefined} aria-pressed={chosen === "team"} onClick={() => onChoose("team")} className={row(chosen === "team")}>
          <span><b className="block font-display text-[24px] font-bold leading-none">Team car</b><span className="mt-1 block text-[14px] opacity-75">In the colours of the team you drive for.</span></span>
        </button>
        {built.map((b) => (
          <button key={b.id} type="button" data-first={chosen === b.id ? "" : undefined} aria-pressed={chosen === b.id} onClick={() => onChoose(b.id)} className={row(chosen === b.id)}>
            <span><b className="block font-display text-[24px] font-bold leading-none">{b.name}</b><span className="mt-1 block text-[14px] opacity-75">{b.line}</span></span>
          </button>
        ))}
        {kept.map((k) => (
          <button key={k.id} type="button" data-first={k === mine ? "" : undefined} aria-pressed={k === mine} onClick={() => onChoose(k.id)} className={row(k === mine)}>
            <span className="min-w-0"><b className="block truncate font-display text-[24px] font-bold leading-none first-letter:uppercase">{k.name}</b><span className="mt-1 block truncate text-[14px] opacity-75">{Math.round(k.tris / 1000).toLocaleString("en")} thousand triangles{k.credit ? `, by ${k.credit}` : ""}{k.wheels ? "" : ". Its wheels are part of the body and will not turn."}</span></span>
          </button>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-[2px]">
        <button type="button" disabled={busy} onClick={() => pick.current!.click()} className="bg-white/10 px-4 py-2.5 text-[16px] font-semibold transition-colors hover:bg-white/20 disabled:opacity-60">{busy ? "Opening the file" : "Open a car file"}</button>
        {mine && <button type="button" disabled={busy} onClick={() => onTurn(mine.id)} className="bg-white/10 px-4 py-2.5 text-[16px] transition-colors hover:bg-white/20">Turn it round</button>}
        {mine && <button type="button" disabled={busy} onClick={() => onRemove(mine.id)} className="bg-white/10 px-4 py-2.5 text-[16px] transition-colors hover:bg-white/20">Remove</button>}
        <input ref={pick} type="file" accept=".glb,model/gltf-binary" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onOpen(f); }} />
      </div>
      <p className="mt-4 max-w-[46ch] text-[15px] leading-snug text-neutral-300">Any racing car in a .glb file can be driven here. The file stays on this computer. Another car changes how your car looks to you, not how it drives; online, others see your team&apos;s car instead of a file of your own.</p>
    </div>
  );
}
