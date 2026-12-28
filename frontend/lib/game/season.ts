/**
 * A championship: its calendar, what has been driven so far, and the tables that follow
 * from it. The same for a career alone and for two people who share a team online; there
 * the server keeps the books and signs them.
 */
import { CIRCUITS } from "./circuits";
import type { Hour, Options, WeatherChoice } from "./options";
import { RACERS, racer, TEAMS, teamOf } from "./teams";
import { LEGS, type Format, type Leg, type Row } from "./weekend";

export interface Round { circuit: number; title: string; format: Format; laps: number; weather: WeatherChoice; hour: Hour }
export type GoalKind = "podium" | "both" | "one" | "beat" | "grid" | "win";
/** What the team wants from a weekend. `done` is null until it is over. */
export interface Goal { kind: GoalKind; n: number; team?: string; done: boolean | null }
export type Length = "short" | "medium" | "long";

export interface Season {
  v: 1;
  id: string;
  kind: "career" | "coop";
  /** raised with every change: the higher of two copies is the newer one */
  rev: number;
  /** first season, second season ... */
  year: number;
  team: string;
  people: { id: string; name: string; driver: number }[];
  strength: number;
  length: Length;
  rounds: Round[];
  /** the round that comes next, and the part of it */
  at: number;
  leg: number;
  /** order after the qualifying of the round under way */
  grid: number[] | null;
  results: { round: number; leg: Leg; rows: Row[] }[];
  goals: Goal[][];
}

/** laps of a short, a medium and a long race: about 9, 18 and 36 minutes */
const LAPS: Record<number, [number, number, number]> = { 63: [6, 12, 24], 14: [8, 15, 30], 7: [5, 10, 20] };
const CALENDAR: Omit<Round, "laps">[] = [
  { circuit: 63, title: "Bahrain Grand Prix", format: "quali", weather: "dry", hour: "night" },
  { circuit: 14, title: "São Paulo Grand Prix", format: "sprint", weather: "changing", hour: "afternoon" },
  { circuit: 7, title: "Belgian Grand Prix", format: "quali", weather: "cloudy", hour: "afternoon" },
  { circuit: 63, title: "Sakhir Grand Prix", format: "sprint", weather: "dry", hour: "sunset" },
  { circuit: 7, title: "Ardennes Grand Prix", format: "quali", weather: "light", hour: "morning" },
  { circuit: 14, title: "Brazilian Grand Prix", format: "quali", weather: "dry", hour: "sunset" },
];

/** Strongest first, by car and drivers. */
export const RANKED = TEAMS.map((t) => ({ name: t.name, worth: t.pace + 0.5 * RACERS.filter((r) => r.team === t.name).reduce((a, r) => a + r.skill.pace, 0) })).sort((a, b) => b.worth - a.worth).map((t) => t.name);

function goalsFor(team: string, format: Format, k: number): Goal[] {
  const rank = RANKED.indexOf(team), rival = RANKED[rank === 0 ? 1 : rank - 1];
  const first: Goal = rank < 4 ? { kind: k % 3 === 2 ? "both" : "podium", n: k % 3 === 2 ? 8 : 3, done: null } : rank < 7 ? { kind: k % 2 ? "both" : "one", n: k % 2 ? 12 : 8, done: null } : { kind: "one", n: 10, done: null };
  const goals = [first, { kind: "beat", n: 0, team: rival, done: null } as Goal];
  if (format !== "race") goals.push({ kind: "grid", n: rank < 4 ? 6 : rank < 7 ? 10 : 14, done: null });
  return goals;
}

export function makeSeason(o: { id: string; kind: Season["kind"]; team: string; people: Season["people"]; strength: number; length: Length; year?: number }): Season {
  const l = o.length === "short" ? 0 : o.length === "medium" ? 1 : 2;
  const rounds = CALENDAR.map((r) => ({ ...r, laps: LAPS[r.circuit][l] }));
  return { v: 1, id: o.id, kind: o.kind, rev: 1, year: o.year ?? 1, team: o.team, people: o.people, strength: o.strength, length: o.length, rounds, at: 0, leg: 0, grid: null, results: [], goals: rounds.map((r, k) => goalsFor(o.team, r.format, k)) };
}

export const over = (s: Season) => s.at >= s.rounds.length;
export const legsOf = (s: Season) => (over(s) ? [] : LEGS[s.rounds[s.at].format]);
/** The settings of the weekend that comes next. */
export function roundOptions(s: Season, base: Options): Options {
  const r = s.rounds[Math.min(s.at, s.rounds.length - 1)];
  return { ...base, circuit: r.circuit, mode: "race", format: r.format, laps: r.laps, weather: r.weather, hour: r.hour, rivals: RACERS.length - s.people.length, strength: s.strength, scaled: true, damage: "full" };
}

/** Enters the result of one part of a weekend, and moves on to the next. */
export function enter(s: Season, leg: Leg, rows: Row[]): Season {
  if (over(s) || legsOf(s)[s.leg] !== leg) return s;
  const n: Season = { ...s, rev: s.rev + 1, results: [...s.results, { round: s.at, leg, rows }], goals: s.goals.map((g) => [...g]) };
  if (leg === "qualifying") n.grid = rows.map((r) => r.racer);
  n.goals[s.at] = n.goals[s.at].map((g) => ({ ...g, done: g.done ?? met(n, g, leg, rows) }));
  if (s.leg + 1 < legsOf(s).length) n.leg = s.leg + 1;
  else { n.at = s.at + 1; n.leg = 0; n.grid = null; }
  return n;
}

const seatsOf = (team: string) => RACERS.filter((r) => r.team === team).map((r) => r.number);
function met(s: Season, g: Goal, leg: Leg, rows: Row[]): boolean | null {
  const own = rows.filter((r) => seatsOf(s.team).includes(r.racer)), good = (n: number) => own.filter((r) => r.pos <= n).length;
  if (g.kind === "grid") return leg === "qualifying" ? good(g.n) > 0 : null;
  if (leg !== "race") return null;
  if (g.kind === "podium" || g.kind === "one") return good(g.n) > 0;
  if (g.kind === "win") return good(1) > 0;
  if (g.kind === "both") return good(g.n) > 1;
  const them = rows.filter((r) => seatsOf(g.team!).includes(r.racer)), sum = (l: Row[]) => l.reduce((a, r) => a + r.points, 0), top = (l: Row[]) => Math.min(99, ...l.map((r) => r.pos));
  return sum(own) !== sum(them) ? sum(own) > sum(them) : top(own) < top(them);
}

export function goalText(g: Goal) {
  switch (g.kind) {
    case "podium": return "Finish on the podium";
    case "win": return "Win the race";
    case "one": return `Get one car into the top ${g.n}`;
    case "both": return `Get both cars into the top ${g.n}`;
    case "grid": return `Qualify in the top ${g.n}`;
    case "beat": return `Beat ${teamOf(g.team!).short}`;
  }
}

export interface Standing { racer: number; team: string; points: number; wins: number; podiums: number }
export function drivers(s: Season): Standing[] {
  const out = new Map(RACERS.map((r) => [r.number, { racer: r.number, team: r.team, points: 0, wins: 0, podiums: 0 }])), places = new Map(RACERS.map((r) => [r.number, new Array<number>(21).fill(0)]));
  for (const e of s.results) for (const r of e.rows) {
    const d = out.get(r.racer);
    if (!d) continue;
    d.points += r.points;
    if (e.leg === "race" && r.time !== null) { d.wins += +(r.pos === 1); d.podiums += +(r.pos <= 3); places.get(r.racer)![r.pos]++; }
  }
  // level on points: whoever has more wins, then more second places, and so on
  return [...out.values()].sort((a, b) => { if (a.points !== b.points) return b.points - a.points; const p = places.get(a.racer)!, q = places.get(b.racer)!; for (let k = 1; k <= 20; k++) if (p[k] !== q[k]) return q[k] - p[k]; return 0; });
}
export function teams(s: Season): { team: string; points: number; wins: number }[] {
  const d = drivers(s);
  return TEAMS.map((t) => { const own = d.filter((x) => x.team === t.name); return { team: t.name, points: own.reduce((a, x) => a + x.points, 0), wins: own.reduce((a, x) => a + x.wins, 0), best: Math.min(...own.map((x) => d.indexOf(x))) }; }).sort((a, b) => b.points - a.points || b.wins - a.wins || a.best - b.best);
}
/** Name for the tables: people are listed by their own. */
export const nameOf = (s: Season | null, n: number) => s?.people.find((p) => p.driver === n)?.name ?? racer(n)?.name ?? String(n);

/** A season file that came from outside: is everything in it what it should be? */
export function sound(x: unknown): x is Season {
  const s = x as Season, int = (v: unknown, a: number, b: number) => Number.isInteger(v) && (v as number) >= a && (v as number) <= b;
  if (!s || s.v !== 1 || typeof s.id !== "string" || s.id.length > 40 || (s.kind !== "career" && s.kind !== "coop") || !int(s.rev, 1, 1e6) || !int(s.year, 1, 99) || !TEAMS.some((t) => t.name === s.team)) return false;
  if (!Array.isArray(s.people) || s.people.length < 1 || s.people.length > 2 || !s.people.every((p) => typeof p.id === "string" && p.id.length <= 40 && typeof p.name === "string" && p.name.length <= 24 && !!racer(p.driver))) return false;
  if (!int(s.strength, 0, 100) || !["short", "medium", "long"].includes(s.length) || !Array.isArray(s.rounds) || s.rounds.length < 1 || s.rounds.length > 24) return false;
  if (!s.rounds.every((r) => CIRCUITS.some((c) => c.key === r.circuit) && typeof r.title === "string" && r.title.length <= 60 && r.format in LEGS && int(r.laps, 1, 78))) return false;
  if (!int(s.at, 0, s.rounds.length) || !int(s.leg, 0, 2) || (s.grid !== null && !(Array.isArray(s.grid) && s.grid.every((n) => !!racer(n))))) return false;
  if (!Array.isArray(s.goals) || s.goals.length !== s.rounds.length || !Array.isArray(s.results) || s.results.length > s.rounds.length * 3) return false;
  return s.results.every((e) => int(e.round, 0, s.rounds.length - 1) && (e.leg === "qualifying" || e.leg === "sprint" || e.leg === "race") && Array.isArray(e.rows) && e.rows.length <= 20 && e.rows.every((r) => !!racer(r.racer) && int(r.pos, 1, 20) && int(r.points, 0, 30)));
}
