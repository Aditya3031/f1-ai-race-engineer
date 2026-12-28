/**
 * The grid: four teams of the 2025 season, eight cars, as they stood on the recorded Bahrain grid.
 * Real names and approximate colours, no sponsor marks. `pace` and the driver figures
 * are game settings: they are ranked roughly by results of that season, nobody measured them.
 */
import type { Skill } from "./driver";

export interface Team {
  name: string;
  short: string;
  color: string;
  /** share of the best car's grip and power */
  pace: number;
}
export interface Racer {
  number: number;
  code: string;
  name: string;
  team: string;
  skill: Skill;
}

/** in the order of the garages */
export const TEAMS: Team[] = [
  { name: "McLaren", short: "McLaren", color: "#FF8000", pace: 1 },
  { name: "Ferrari", short: "Ferrari", color: "#E80020", pace: 0.996 },
  { name: "Red Bull Racing", short: "Red Bull", color: "#3671C6", pace: 0.997 },
  { name: "Mercedes", short: "Mercedes", color: "#27F4D2", pace: 0.997 },
];

const d = (number: number, code: string, name: string, team: string, pace: number, error: number, attack: number, defend: number, wet: number, care: number): Racer => ({ number, code, name, team, skill: { pace, error, attack, defend, wet, care } });
/** pace, how often something goes wrong, passing, defending, rain, looking after tyres */
export const RACERS: Racer[] = [
  d(4, "NOR", "Lando Norris", "McLaren", 0.996, 0.3, 0.55, 0.45, 0.6, 0.6), d(81, "PIA", "Oscar Piastri", "McLaren", 0.996, 0.2, 0.6, 0.6, 0.4, 0.55),
  d(16, "LEC", "Charles Leclerc", "Ferrari", 0.996, 0.35, 0.65, 0.6, 0.45, 0.5), d(44, "HAM", "Lewis Hamilton", "Ferrari", 0.993, 0.25, 0.6, 0.65, 0.8, 0.85),
  d(1, "VER", "Max Verstappen", "Red Bull Racing", 1, 0.1, 0.9, 0.95, 0.95, 0.6), d(22, "TSU", "Yuki Tsunoda", "Red Bull Racing", 0.985, 0.5, 0.7, 0.5, 0.45, 0.35),
  d(63, "RUS", "George Russell", "Mercedes", 0.996, 0.2, 0.65, 0.7, 0.65, 0.45), d(12, "ANT", "Kimi Antonelli", "Mercedes", 0.988, 0.5, 0.6, 0.4, 0.55, 0.4),
];
/** cars on a full grid */
export const FIELD = RACERS.length;
export const teamOf = (name: string) => TEAMS.find((t) => t.name === name) ?? TEAMS[0];
export const racer = (number: number) => RACERS.find((r) => r.number === number);
export const mateOf = (r: Racer) => RACERS.find((o) => o.team === r.team && o !== r);
/** Three letters for the timing sheet. */
export const codeOf = (name: string, or: string) => { const c = name.normalize("NFD").replace(/[^A-Za-z0-9]/g, "").toUpperCase(); return c.length < 2 ? or : c.slice(0, 3); };
export const SEASON = 2025;
