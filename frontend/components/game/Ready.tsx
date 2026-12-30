"use client";
import { useEffect, useState } from "react";
import type { Options } from "@/lib/game/options";
import type { Mode } from "@/lib/game/session";
import { padMap, pads, value, type Action, type Input } from "./input";

const NAMES: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Space: "Space", ShiftLeft: "Shift", ShiftRight: "Shift", Escape: "Esc", Comma: ",", Period: ".", BracketLeft: "[", BracketRight: "]", Semicolon: ";", Quote: "'" };
export const keyName = (code: string) => NAMES[code] ?? code.replace(/^Key|^Digit/, "");
const SHOW: [Action, string][] = [["gas", "Accelerate"], ["brake", "Brake"], ["left", "Left"], ["right", "Right"], ["drs", "DRS"], ["ers", "Overtake power"], ["pit", "Pit request"], ["tyre", "Next tyre"], ["astern", "Brakes to the rear"], ["ahead", "Brakes to the front"], ["limiter", "Pit limiter"], ["view", "Camera"], ["rescue", "Back on the road"], ["rewind", "Hold to turn back time"], ["pause", "Pause"]];

/** The car stands ready; pressing the throttle starts the session. */
export function Ready({ options, mode = options.mode, laps = 0, input, onGo }: { options: Options; mode?: Mode; laps?: number; input: Input; onGo: () => void }) {
  const [pad, setPad] = useState<string | null>(null);
  const show = SHOW.filter(([a]) => (mode === "race" || (a !== "pit" && a !== "tyre")) && (options.rewind !== "off" || a !== "rewind"));
  useEffect(() => {
    let id = 0;
    const gas = (e: KeyboardEvent) => { if (input.map.keys.gas.includes(e.code) || e.code === "Enter") onGo(); };
    const look = () => {
      id = requestAnimationFrame(look);
      const p = pads()[0];
      setPad(p ? p.id.replace(/\s*\(.*\)$/, "") : null);
      if (p && value(p, padMap(input.map, p).gas) > 0.4) onGo();
    };
    look();
    window.addEventListener("keydown", gas);
    return () => { cancelAnimationFrame(id); window.removeEventListener("keydown", gas); };
  }, [input, onGo]);
  return (
    <button type="button" onClick={onGo} className="absolute inset-0 z-20 flex cursor-pointer flex-col justify-end bg-gradient-to-t from-black/80 via-black/10 to-transparent p-8 text-left sm:p-14">
      <span className="font-display text-[44px] font-black leading-none sm:text-[64px]">{pad ? "Press the throttle to start" : `Press ${keyName(input.map.keys.gas[0])} to start`}</span>
      <span className="mt-2 text-[17px] text-neutral-200">{mode === "race" ? `Five lights come on, one a second. When they go out, go.${options.help === "hard" ? " Until then hold the car with the brake: moving too early costs five seconds." : ""}` : mode === "qualifying" && laps ? `${laps} flying laps, and the best one gives you your place on the grid. You start out of the last corner, already rolling.` : "You start out of the last corner, already rolling. The clock runs from the finish line."}</span>
      {pad ? <span className="mt-6 text-[15px] text-neutral-300">{pad} is connected.</span> : (
        <span className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-[15px] text-neutral-200">{show.map(([a, name]) => <span key={a} className="flex items-center gap-2"><kbd className="min-w-[28px] bg-white px-1.5 py-0.5 text-center font-sans text-[14px] font-semibold text-black">{keyName(input.map.keys[a][0])}</kbd>{name}</span>)}</span>
      )}
    </button>
  );
}
