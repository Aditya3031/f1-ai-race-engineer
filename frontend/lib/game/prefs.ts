/** What a player set up last time, kept in this browser. */
import { CIRCUITS } from "./circuits";
import { finer, START, type Options } from "./options";
import { sound, type Season } from "./season";
import type { Signed } from "./talk";
import { FIELD, RACERS } from "./teams";

const KEY = "race.options", SOUND = "race.sound", PLAYER = "race.player", SEASONS = "race.seasons";
const read = <T,>(key: string): T | null => { try { return JSON.parse(localStorage.getItem(key) ?? "null") as T | null; } catch { return null; } };
const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private window */ } };

const ONE_OF: Partial<Record<keyof Options, readonly unknown[]>> = {
  circuit: CIRCUITS.map((c) => c.key), mode: ["trial", "practice", "qualifying", "race"], format: ["race", "quali", "sprint"], driver: RACERS.map((r) => r.number), weather: ["dry", "cloudy", "light", "heavy", "changing", "drying"],
  hour: ["morning", "afternoon", "sunset", "night"], help: ["easy", "medium", "hard"], line: ["off", "corners", "full"], damage: ["off", "light", "full"], trouble: ["none", "real", "many"], rewind: ["free", "three", "off"], ghost: ["best", "computer", "off"], tyre: [null, "SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"],
};
const RANGE: Partial<Record<keyof Options, [number, number]>> = { laps: [1, 78], minutes: [5, 60], rivals: [0, FIELD - 1], strength: [0, 100], grid: [1, FIELD] };

/** Anything stored that no longer makes sense falls back to the usual setting. */
export function clean(o: Partial<Options> | null): Options {
  const out: Record<string, unknown> = { ...START };
  for (const k of Object.keys(START) as (keyof Options)[]) {
    // damage used to be a yes or no
    const v = k === "damage" && (o?.[k] as unknown) === false ? "off" : o?.[k];
    if (v === undefined) continue;
    if (k === "fine") { out[k] = finer(v); continue; }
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

/** Who this browser is online: a secret nobody else sees, and the name the others do see. */
export interface Player { secret: string; name: string }
export function loadPlayer(): Player {
  const p = read<Player>(PLAYER);
  if (p && typeof p.secret === "string" && p.secret.length >= 20) return { secret: p.secret, name: typeof p.name === "string" ? p.name : "" };
  const n = { secret: [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join(""), name: "" };
  write(PLAYER, n);
  return n;
}
export const savePlayer = (p: Player) => write(PLAYER, p);

const stored = () => (read<Signed[]>(SEASONS) ?? []).filter((s) => s && typeof s.seal === "string" && !!s.season);
/** Championships for two, as the server sealed them; the newest first. */
export const loadSeasons = (): Signed[] => stored().filter((s) => sound(s.season));
export function saveSeason(s: Signed) {
  // what this version cannot open (a team that has left the grid) stays where it is
  const rest = stored().filter((o) => o.season.id !== s.season.id || o.season.rev > s.season.rev);
  if (!rest.some((o) => o.season.id === s.season.id)) write(SEASONS, [s, ...rest].slice(0, 12));
}
export const dropSeason = (id: string) => write(SEASONS, stored().filter((s) => s.season.id !== id));
export type { Season };
