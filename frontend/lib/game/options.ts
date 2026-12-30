/** What a player chooses before a session, and the session made from it. */
import { OUTLINES } from "./outlines";
import { ASSISTS, type Assists } from "./car";
import { circuitFacts, type CircuitFacts } from "./circuits";
import type { Mode, Seat, Setup } from "./session";
import { FIELD, RACERS, racer, TEAMS } from "./teams";
import type { Compound } from "./tyres";
import type { Shower, SkyKind, WeatherPlan } from "./weather";
import { SHOTS, sprintLaps, type Format, type Leg } from "./weekend";
import { sunPosition } from "@/lib/replay/sun";

export type WeatherChoice = "dry" | "cloudy" | "light" | "heavy" | "changing" | "drying";
export type Hour = "morning" | "afternoon" | "sunset" | "night";
export type Help = "easy" | "medium" | "hard";
/** the driver's own choice for single kinds of help; what is missing follows the level */
export type Fine = Partial<Pick<Assists, "tc" | "abs" | "auto" | "lean" | "slow" | "stability">>;
export type Damage = "off" | "light" | "full";
/** breakdowns and mistakes of the computer's drivers */
export type Trouble = "none" | "real" | "many";
/** how often the player may turn back the clock */
export type Again = "free" | "three" | "off";
/** the car one can see through: the player's own best lap, or the computer's */
export type Ghost = "best" | "computer" | "off";
export const TURNS: Record<Again, number> = { free: Infinity, three: 3, off: 0 };
const RISK: Record<Trouble, number> = { none: 0, real: 1, many: 3.5 };

export interface Options {
  circuit: number;
  mode: Mode;
  /** what belongs to a race weekend */
  format: Format;
  /** race number of the driver whose seat the player takes */
  driver: number;
  laps: number;
  minutes: number;
  /** other cars, 0 .. FIELD - 1 */
  rivals: number;
  /** 0 .. 100 */
  strength: number;
  weather: WeatherChoice;
  hour: Hour;
  help: Help;
  /** only on this computer: online the level alone counts */
  fine: Fine | null;
  line: "off" | "corners" | "full";
  /** light: parts bend and wings break, but no wheel comes off and no race ends */
  damage: Damage;
  /** the safety car comes out when the road is blocked */
  safety: boolean;
  trouble: Trouble;
  /** turning back the clock after a mistake; never online */
  rewind: Again;
  /** in a time trial and in free practice */
  ghost: Ghost;
  /** tyres and fuel go as if the race had full length */
  scaled: boolean;
  grid: number;
  tyre: Compound | null;
}

export const START: Options = { circuit: 63, mode: "trial", format: "race", driver: 1, laps: 5, minutes: 15, rivals: FIELD - 1, strength: 60, weather: "dry", hour: "afternoon", help: "easy", fine: null, line: "full", damage: "full", safety: true, trouble: "real", rewind: "free", ghost: "best", scaled: true, grid: 10, tyre: null };

/** Percent on the slider to the share of its grip a computer driver uses. */
export const level = (strength: number) => 0.86 + 0.145 * (strength / 100);

export function planWeather(w: WeatherChoice, seconds: number, rand: () => number): WeatherPlan {
  const sky: SkyKind = w === "dry" ? "clear" : w === "cloudy" ? "cloudy" : "overcast", at = (f: number) => Math.round(seconds * f);
  const showers: Shower[] = w === "light" ? [{ t: 0, rain: 0.35 }] : w === "heavy" ? [{ t: 0, rain: 0.9 }]
    : w === "changing" ? [{ t: 0, rain: 0 }, { t: at(0.15 + rand() * 0.25), rain: 0.35 + rand() * 0.5 }, { t: at(0.62 + rand() * 0.2), rain: 0 }] : [];
  // most days have a breeze; with rain it blows harder. Down where the cars are it is about half of what a weather report says
  const wind = { to: rand() * 2 * Math.PI, v: 0.5 + (w === "dry" ? 3.5 : 5) * rand() };
  return { sky, showers, wet: w === "light" ? 0.3 : w === "heavy" ? 0.75 : w === "drying" ? 0.5 : 0, wind };
}

/** Day of the race in the season the game plays in. */
const DAY: Record<number, [number, number]> = { 63: [3, 13], 7: [6, 27], 14: [10, 9] };
/** hours ahead of Greenwich as the sun has it: what a clock says there differs by an hour at most */
const zone = (key: number, lon: number) => ({ 63: 3, 7: 2, 14: -3 })[key] ?? lon / 15;

/** Moment the session starts, so that the sun stands where the chosen time of day wants it. */
export function epochOf(f: CircuitFacts, hour: Hour, lat: number, lon: number) {
  const [m, d] = DAY[f.key] ?? [5, 15], midnight = Date.UTC(2025, m, d) / 1000 - zone(f.key, lon) * 3600, high = (t: number) => (sunPosition(t, lat, lon).elevation * 180) / Math.PI;
  // summer evenings are long in Belgium: wait until it is really dark
  if (hour === "night") { let h = 21; while (h < 26 && high(midnight + h * 3600) > -9) h += 0.25; return midnight + h * 3600; }
  if (hour === "afternoon") return midnight + 15 * 3600;
  // the sun low in the sky: search the clock for it
  const want = hour === "sunset" ? 6 : 17, from = hour === "sunset" ? 20.9 : 6, step = hour === "sunset" ? -1 / 30 : 1 / 30;
  for (let h = from; h > 4 && h < 21; h += step) if (high(midnight + h * 3600) >= want) return midnight + h * 3600;
  return midnight + 15 * 3600;
}

export function assists(help: Help, fine?: Fine | null): Assists { return { ...ASSISTS[help], ...fine }; }
const STEPS: Record<keyof Fine, readonly (number | boolean)[]> = { tc: [0, 1, 2], abs: [0, 1, 2], auto: [true, false], lean: [0, 0.6, 0.7, 1], slow: [0, 0.4, 0.75], stability: [0, 0.8, 1] };
/** Only choices the menu offers. */
export function finer(v: unknown): Fine | null {
  if (!v || typeof v !== "object") return null;
  const out = Object.fromEntries(Object.entries(v).filter(([k, x]) => STEPS[k as keyof Fine]?.includes(x as number)));
  return Object.keys(out).length ? (out as Fine) : null;
}

/** Somebody who drives: whose seat they take, and how much the car helps them. */
export interface Person { driver: number; help: Help; fine?: Fine | null; tyre?: Compound | null; name?: string }

/** One player's session. */
export function setupOf(o: Options, seed: number, leg: Leg | null = null, order: number[] | null = null): { setup: Setup; me: number } {
  const setup = sessionFor(o, [o], seed, leg, order);
  return { setup, me: setup.seats.findIndex((s) => s.human) };
}

/** A session for any number of people, the rest of the grid filled by the computer. `seed` makes it repeatable; a weekend says which part of it this is and, after qualifying, who starts where. */
export function sessionFor(o: Options, people: Person[], seed: number, leg: Leg | null = null, order: number[] | null = null): Setup {
  const f = circuitFacts(o.circuit), mode: Mode = leg ? (leg === "qualifying" ? "qualifying" : "race") : o.mode, race = mode === "race";
  const laps = leg === "qualifying" ? SHOTS : leg === "sprint" ? sprintLaps(o.laps) : mode === "qualifying" ? 0 : o.laps;
  let x = (seed % 2147483646) + 1;
  const rand = () => (x = (x * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 5; i++) rand();
  // the grid: by team and driver with a little luck, as qualifying usually turns out
  const worth = (r: (typeof RACERS)[number]) => (TEAMS.find((t) => t.name === r.team)?.pace ?? 1) * r.skill.pace + (rand() - 0.5) * 0.008;
  const taken = new Set(people.map((p) => p.driver)), count = mode === "trial" ? 0 : Math.min(o.rivals, RACERS.length - people.length), others = RACERS.filter((r) => !taken.has(r.number)).map((r) => ({ r, w: worth(r) })).sort((a, b) => b.w - a.w).slice(0, count).map((v) => v.r);
  const mine: Seat[] = people.map((p) => ({ racer: (racer(p.driver) ?? RACERS[0]).number, human: true, assists: assists(p.help, p.fine), tyre: p.tyre ?? undefined, name: p.name }));
  let seats: Seat[] = others.map((r) => ({ racer: r.number, human: false }));
  seats.splice(race ? Math.max(0, Math.min(seats.length, o.grid - 1)) : 0, 0, ...mine);
  // after qualifying everybody starts where they finished it; whoever came later starts at the back
  if (order) seats = [...order.flatMap((n) => seats.filter((s) => s.racer === n)), ...seats.filter((s) => !order.includes(s.racer))];
  const o1 = OUTLINES[f.key], lap = Math.round((o1.km * 1000) / (o1.kmh.length / o1.kmh.reduce((s, v) => s + 3.6 / v, 0)) * 1.02) || 95, seconds = race ? laps * lap : leg ? 4 * lap : o.minutes * 60, share = race && o.scaled ? Math.min(6, Math.max(1, f.laps / o.laps)) : 1;
  return { circuit: f.key, mode, laps, minutes: leg ? 0 : o.minutes, rule: leg === "sprint" ? false : undefined, seats, weather: mode === "trial" ? { ...planWeather(o.weather, seconds, rand), wind: undefined } : planWeather(o.weather, seconds, rand), // laps against the clock have to be comparable
    level: level(o.strength), damage: o.damage === "full" ? 1 : o.damage === "light" ? 0.5 : 0, safety: o.safety, trouble: RISK[o.trouble], wear: share, burn: share, seed };
}
