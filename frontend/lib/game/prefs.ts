/** What a player set up last time, kept in this browser. */
import { CIRCUITS } from "./circuits";
import { START, type Options } from "./options";
import { RACERS } from "./teams";

const KEY = "race.options", SOUND = "race.sound";
const read = <T,>(key: string): T | null => { try { return JSON.parse(localStorage.getItem(key) ?? "null") as T | null; } catch { return null; } };
const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private window */ } };

const ONE_OF: Partial<Record<keyof Options, readonly unknown[]>> = {
  circuit: CIRCUITS.map((c) => c.key), mode: ["trial", "practice", "qualifying", "race"], format: ["race", "quali", "sprint"], driver: RACERS.map((r) => r.number), weather: ["dry", "cloudy", "light", "heavy", "changing", "drying"],
  hour: ["morning", "afternoon", "sunset", "night"], help: ["easy", "medium", "hard"], line: ["off", "corners", "full"], tyre: [null, "SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"],
};
const RANGE: Partial<Record<keyof Options, [number, number]>> = { laps: [1, 78], minutes: [5, 60], rivals: [0, 19], strength: [0, 100], grid: [1, 20] };

/** Anything stored that no longer makes sense falls back to the usual setting. */
export function clean(o: Partial<Options> | null): Options {
  const out: Record<string, unknown> = { ...START };
  for (const k of Object.keys(START) as (keyof Options)[]) {
    const v = o?.[k];
    if (v === undefined) continue;
    const r = RANGE[k];
    if (ONE_OF[k] ? ONE_OF[k]!.includes(v) : r ? typeof v === "number" && v >= r[0] && v <= r[1] : typeof v === typeof START[k]) out[k] = r ? Math.round(v as number) : v;
  }
  return out as unknown as Options;
}
export const loadOptions = () => clean(read<Partial<Options>>(KEY));
export const saveOptions = (o: Options) => write(KEY, o);

export interface Sound { all: number; engine: number; world: number; radio: boolean }
export const SOUND_START: Sound = { all: 0.8, engine: 1, world: 1, radio: true };
export const loadSound = (): Sound => ({ ...SOUND_START, ...read<Partial<Sound>>(SOUND) });
export const saveSound = (s: Sound) => write(SOUND, s);
