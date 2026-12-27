/** Best laps, kept in this browser only. */
import type { Compound } from "./tyres";
export interface Record_ { time: number; sectors: number[]; driver: number; tyre: Compound; wet: boolean; at: number }
const KEY = "race.records";
type Book = Record<string, Record_>;
export function records(): Book { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Book; } catch { return {}; } }
export const recordOf = (circuit: number, wet = false): Record_ | null => records()[`${circuit}${wet ? "w" : ""}`] ?? null;
/** Returns true when it is a new best. */
export function saveLap(circuit: number, r: Record_) {
  const b = records(), k = `${circuit}${r.wet ? "w" : ""}`;
  if (b[k] && b[k].time <= r.time) return false;
  b[k] = r;
  try { localStorage.setItem(KEY, JSON.stringify(b)); } catch { /* private window */ }
  return true;
}
