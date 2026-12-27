"use client";
/** Small parts shared by the game's screens. */
import type { ReactNode } from "react";

export function Choice<T extends string | number>({ label, value, options, onChange, wide }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; wide?: boolean }) {
  return (
    <fieldset className={wide ? "col-span-full" : ""}>
      <legend className="mb-1.5 text-[14px] text-neutral-300">{label}</legend>
      <div className="flex flex-wrap gap-[2px]">
        {options.map(([v, name]) => (
          <button key={String(v)} type="button" aria-pressed={v === value} onClick={() => onChange(v)} className={`px-3 py-1.5 text-[15px] transition-colors ${v === value ? "bg-white font-semibold text-black" : "bg-white/10 text-neutral-200 hover:bg-white/20"}`}>{name}</button>
        ))}
      </div>
    </fieldset>
  );
}

export function Slide({ label, value, min, max, step = 1, show, onChange }: { label: string; value: number; min: number; max: number; step?: number; show: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <span className="mb-1.5 flex justify-between text-[14px] text-neutral-300">{label}<b className="font-semibold tabular-nums text-white">{show(value)}</b></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-6 w-full accent-[#e10600]" />
    </label>
  );
}

export const Big = ({ onClick, children, quiet, autoFocus }: { onClick: () => void; children: ReactNode; quiet?: boolean; autoFocus?: boolean }) => (
  <button type="button" autoFocus={autoFocus} onClick={onClick} className={`px-6 py-3 text-left font-display text-[24px] font-bold leading-none transition-colors ${quiet ? "bg-white/10 text-white hover:bg-white/20" : "bg-signal text-white hover:bg-[#ff2a1f]"}`}>{children}</button>
);
