"use client";
import { QUALITY, type QualityName } from "@/components/replay/engine/quality";
import type { Options } from "@/lib/game/options";
import { VIEWS, type View } from "./engine/eye";
import { Big, Choice } from "./ui";
import { useState } from "react";

export const HELPS = [["easy", "Full"], ["medium", "Some"], ["hard", "None"]] as const;
export const DAMAGES = [["full", "Real: wheels and wings break off"], ["light", "Light: no crash ends the race"], ["off", "None"]] as const;
export const TROUBLES = [["none", "Never"], ["real", "Now and then"], ["many", "Often"]] as const;
export const TURNS = [["free", "As often as you like"], ["three", "Three times"], ["off", "Never"]] as const;
export const GHOSTS = [["best", "Your best lap"], ["computer", "The computer's lap"], ["off", "None"]] as const;
export const LINES = [["full", "Whole lap"], ["corners", "Braking only"], ["off", "Off"]] as const;

export function Pause({ options, quality, view, onView, onChange, onQuality, onResume, onRestart, onExit, onReplay, live }: { options: Options; quality: QualityName; view: View; onView: (v: View) => void; onChange: (o: Partial<Options>) => void; onQuality: (q: QualityName) => void; onResume: () => void; onRestart?: () => void; onExit: () => void; onReplay?: () => void; /** online: the race goes on */ live?: boolean }) {
  const [cam, setCam] = useState(view);
  return (
    <div role="dialog" aria-label="Paused" className="absolute inset-0 z-30 flex bg-black/45">
      <div className="flex h-full w-[420px] max-w-full flex-col gap-6 overflow-y-auto bg-[#0b0c0f]/95 p-7">
        <div><h1 className="font-display text-[52px] font-black leading-none">{live ? "Menu" : "Paused"}</h1>{live && <p className="mt-2 text-[15px] text-neutral-300">The race goes on. The computer drives your car until you are back.</p>}</div>
        <div className="flex flex-col gap-[2px]"><Big onClick={onResume} autoFocus>Resume</Big>{onReplay && <Big quiet onClick={onReplay}>See the last seconds again</Big>}{onRestart && <Big quiet onClick={onRestart}>Start again</Big>}<Big quiet onClick={onExit}>Leave the session</Big></div>
        <Choice label="Camera" value={cam} options={VIEWS} onChange={(v) => { setCam(v); onView(v); }} />
        {!live && <Choice label="Driving help: steering, braking, grip, gears" value={options.help} options={HELPS} onChange={(help) => onChange({ help })} />}
        <Choice label="Racing line on the road" value={options.line} options={LINES} onChange={(line) => onChange({ line })} />
        <Choice label={live ? "Graphics (loads the circuit again)" : "Graphics (starts the session again)"} value={quality} options={Object.values(QUALITY).map((q) => [q.name, q.label] as const)} onChange={(q) => q !== quality && onQuality(q)} />
      </div>
    </div>
  );
}
