"use client";
/** Driving help: one level for everything, or each kind of help on its own. */
import { useState } from "react";
import { assists, type Fine, type Help, type Options } from "@/lib/game/options";
import { Choice } from "./ui";

export const HELPS = [["easy", "Full"], ["medium", "Some"], ["hard", "None"]] as const;
const AMOUNT = [[0, "Off"], [1, "Some"], [2, "Full"]] as const;

export function Helps({ help, fine, onChange }: { help: Help; fine: Fine | null; onChange: (o: Partial<Options>) => void }) {
  const [open, setOpen] = useState(!!fine), a = assists(help, fine), put = (f: Fine) => onChange({ fine: { ...fine, ...f } });
  return (
    <div className="grid gap-4">
      <Choice label="Driving help: steering, braking, grip, gears" value={fine ? "own" : help} options={fine ? [...HELPS, ["own", "My own mix"]] : HELPS} onChange={(v) => { if (v !== "own") onChange({ help: v as Help, fine: null }); }} />
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="justify-self-start text-[14px] text-neutral-300 underline underline-offset-4 hover:text-white">{open ? "Hide the single kinds of help" : "Set each kind of help on its own"}</button>
      {open && (
        <div className="grid gap-3 border-l-2 border-white/15 pl-4">
          <Choice label="Traction control: keeps the rear wheels from spinning" value={a.tc} options={AMOUNT} onChange={(tc) => put({ tc })} />
          <Choice label="Anti-lock brakes" value={a.abs} options={AMOUNT} onChange={(abs) => put({ abs })} />
          <Choice label="Gears" value={a.auto ? "y" : "n"} options={[["y", "Automatic"], ["n", "By hand"]]} onChange={(v) => put({ auto: v === "y" })} />
          <Choice label="Steering towards the racing line" value={a.lean > 0.6 ? 0.7 : a.lean > 0 ? 0.6 : 0} options={[[0, "Off"], [0.6, "Some"], [0.7, "Full"]]} onChange={(lean) => put({ lean })} />
          <Choice label="Braking for corners" value={a.slow > 0.4 ? 0.75 : a.slow > 0 ? 0.4 : 0} options={[[0, "Off"], [0.4, "Late"], [0.75, "Full"]]} onChange={(slow) => put({ slow })} />
          <Choice label="Catching slides" value={a.stability > 0.8 ? 1 : a.stability > 0 ? 0.8 : 0} options={[[0, "Off"], [0.8, "Some"], [1, "Full"]]} onChange={(stability) => put({ stability })} />
        </div>
      )}
    </div>
  );
}
