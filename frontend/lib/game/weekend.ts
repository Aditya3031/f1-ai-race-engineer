/** A race weekend: its sessions, how one leads to the next, and what the results are worth. */
import type { Session } from "./session";

export type Format = "race" | "quali" | "sprint";
export type Leg = "qualifying" | "sprint" | "race";
export const LEGS: Record<Format, Leg[]> = { race: ["race"], quali: ["qualifying", "race"], sprint: ["qualifying", "sprint", "race"] };
export const LEG_NAME: Record<Leg, string> = { qualifying: "Qualifying", sprint: "Sprint", race: "Grand Prix" };
/** The points of the 2025 rules. The fastest lap earns none any more. */
export const POINTS: Record<Leg, readonly number[]> = { qualifying: [], sprint: [8, 7, 6, 5, 4, 3, 2, 1], race: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1] };
/** flying laps everybody has in the qualifying of a weekend */
export const SHOTS = 3;
/** a sprint is about a third as long as the race */
export const sprintLaps = (laps: number) => Math.max(3, Math.round(laps / 3));

export interface Row {
  racer: number;
  pos: number;
  /** race: seconds from the start, penalties included; otherwise the best lap. null: none */
  time: number | null;
  laps: number;
  best: number | null;
  stops: number;
  penalty: number;
  points: number;
}

/** The result as it goes into the books. Whoever drove less than nine tenths of the distance gets no points. */
export function classify(s: Session, leg: Leg | null): Row[] {
  const race = s.setup.mode === "race", most = Math.max(1, ...s.entries.map((e) => e.laps));
  return s.order.map((e, i) => ({
    racer: e.number, pos: i + 1, laps: e.laps, best: e.best?.time ?? null, stops: e.pitStops, penalty: e.penalty,
    time: race ? (e.finished && !e.retired ? e.finished - s.green : null) : e.best?.time ?? null,
    points: leg && race && !e.retired && e.laps >= 0.9 * most ? POINTS[leg][i] ?? 0 : 0,
  }));
}

/** Runs what is left of a session without pictures, a slice at a time so that the page stays alive. */
export async function runOut(s: Session) {
  const over = () => s.phase === "done";
  while (!over()) {
    const t = performance.now();
    while (performance.now() - t < 14 && !over()) s.step();
    s.notes.length = 0;
    await new Promise((r) => setTimeout(r));
  }
}
