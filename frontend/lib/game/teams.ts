/**
 * Teams and drivers of the 2025 season as they stood on the recorded Bahrain grid.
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
  { name: "Aston Martin", short: "Aston Martin", color: "#229971", pace: 0.989 },
  { name: "Alpine", short: "Alpine", color: "#0093CC", pace: 0.986 },
  { name: "Haas F1 Team", short: "Haas", color: "#B6BABD", pace: 0.988 },
  { name: "Racing Bulls", short: "Racing Bulls", color: "#6692FF", pace: 0.99 },
  { name: "Williams", short: "Williams", color: "#64C4FF", pace: 0.991 },
  { name: "Kick Sauber", short: "Sauber", color: "#52E252", pace: 0.986 },
];

const d = (number: number, code: string, name: string, team: string, pace: number, error: number, attack: number): Racer => ({ number, code, name, team, skill: { pace, error, attack } });
export const RACERS: Racer[] = [
  d(4, "NOR", "Lando Norris", "McLaren", 0.996, 0.3, 0.55), d(81, "PIA", "Oscar Piastri", "McLaren", 0.996, 0.2, 0.6),
  d(16, "LEC", "Charles Leclerc", "Ferrari", 0.996, 0.35, 0.65), d(44, "HAM", "Lewis Hamilton", "Ferrari", 0.993, 0.25, 0.6),
  d(1, "VER", "Max Verstappen", "Red Bull Racing", 1, 0.1, 0.9), d(22, "TSU", "Yuki Tsunoda", "Red Bull Racing", 0.985, 0.5, 0.7),
  d(63, "RUS", "George Russell", "Mercedes", 0.996, 0.2, 0.65), d(12, "ANT", "Kimi Antonelli", "Mercedes", 0.988, 0.5, 0.6),
  d(14, "ALO", "Fernando Alonso", "Aston Martin", 0.994, 0.2, 0.75), d(18, "STR", "Lance Stroll", "Aston Martin", 0.982, 0.6, 0.6),
  d(10, "GAS", "Pierre Gasly", "Alpine", 0.992, 0.3, 0.55), d(7, "DOO", "Jack Doohan", "Alpine", 0.98, 0.6, 0.5),
  d(31, "OCO", "Esteban Ocon", "Haas F1 Team", 0.988, 0.35, 0.65), d(87, "BEA", "Oliver Bearman", "Haas F1 Team", 0.988, 0.45, 0.65),
  d(6, "HAD", "Isack Hadjar", "Racing Bulls", 0.99, 0.4, 0.55), d(30, "LAW", "Liam Lawson", "Racing Bulls", 0.987, 0.45, 0.75),
  d(23, "ALB", "Alexander Albon", "Williams", 0.991, 0.25, 0.55), d(55, "SAI", "Carlos Sainz", "Williams", 0.992, 0.25, 0.6),
  d(27, "HUL", "Nico Hülkenberg", "Kick Sauber", 0.991, 0.25, 0.5), d(5, "BOR", "Gabriel Bortoleto", "Kick Sauber", 0.987, 0.45, 0.55),
];
export const teamOf = (name: string) => TEAMS.find((t) => t.name === name) ?? TEAMS[0];
export const racer = (number: number) => RACERS.find((r) => r.number === number);
export const mateOf = (r: Racer) => RACERS.find((o) => o.team === r.team && o !== r);
/** Three letters for the timing sheet. */
export const codeOf = (name: string, or: string) => { const c = name.normalize("NFD").replace(/[^A-Za-z0-9]/g, "").toUpperCase(); return c.length < 2 ? or : c.slice(0, 3); };
export const SEASON = 2025;
