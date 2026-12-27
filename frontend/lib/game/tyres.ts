/**
 * Tyres: how much they grip by slip, temperature, wear and water.
 *
 * The grip curve is Pacejka's magic formula reduced to one combined slip, so braking
 * and cornering share the same grip. Its numbers are chosen to match published figures
 * for Formula 1 tyres and the recorded lap times; Pirelli's own data is not public.
 */
export type Compound = "SOFT" | "MEDIUM" | "HARD" | "INTERMEDIATE" | "WET";
export const COMPOUNDS: Compound[] = ["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"];

export interface Rubber {
  short: string;
  /** grip against the medium tyre in its window */
  grip: number;
  /** working window, degrees C */
  lo: number; hi: number;
  /** wear against the medium tyre */
  wear: number;
  /** how readily it warms up */
  heat: number;
  /** grip left at each water depth in DEPTH */
  water: number[];
  /** speed in m/s at which it floats on standing water */
  float: number;
}
const DEPTH = [0, 0.12, 0.35, 0.6, 1];
export const RUBBER: Record<Compound, Rubber> = {
  SOFT: { short: "S", grip: 1.011, lo: 76, hi: 108, wear: 1.6, heat: 1.12, water: [1, 0.8, 0.62, 0.5, 0.38], float: 52 },
  MEDIUM: { short: "M", grip: 1, lo: 79, hi: 113, wear: 1, heat: 1, water: [1, 0.79, 0.61, 0.49, 0.37], float: 52 },
  HARD: { short: "H", grip: 0.99, lo: 82, hi: 118, wear: 0.66, heat: 0.92, water: [1, 0.77, 0.59, 0.47, 0.36], float: 52 },
  INTERMEDIATE: { short: "I", grip: 1, lo: 55, hi: 92, wear: 1.15, heat: 1.05, water: [0.95, 0.905, 0.85, 0.76, 0.62], float: 78 },
  WET: { short: "W", grip: 1, lo: 45, hi: 80, wear: 1.2, heat: 1, water: [0.9, 0.86, 0.825, 0.79, 0.72], float: 92 },
};
export const isWet = (c: Compound) => c === "INTERMEDIATE" || c === "WET";

/** Share of dry grip left with this much water on the road. */
export function waterGrip(r: Rubber, d: number, v: number) {
  if (d <= 0) return r.water[0];
  let i = 0;
  while (i < DEPTH.length - 2 && DEPTH[i + 1] < d) i++;
  const f = Math.min(1, (d - DEPTH[i]) / (DEPTH[i + 1] - DEPTH[i])), g = r.water[i] + (r.water[i + 1] - r.water[i]) * f;
  // above some speed the tread cannot clear the water any more
  const lift = Math.max(0, v - r.float * (1.35 - 0.5 * d)) * d;
  return g * (1 - Math.min(0.45, lift * 0.012));
}

const C = 1.45, B = Math.tan(Math.PI / (2 * C));
/** Grip used at a slip of s, where 1 is the slip that grips best; past it the tyre slides and holds a little less. */
export const curve = (s: number) => Math.sin(C * Math.atan(B * s));
/** the slip that uses a share f of the grip: the curve read backwards */
export const slipFor = (f: number) => (f >= 0.9995 ? 1 : Math.tan(Math.asin(f) / C) / B);
/** slope of the curve at rest, for the wheel's own balance */
export const CURVE0 = B * C;

export function tempGrip(r: Rubber, t: number) {
  const d = t < r.lo ? (r.lo - t) / 42 : t > r.hi ? (t - r.hi) / 34 : 0;
  return 1 - Math.min(0.3, 0.105 * d ** 1.4);
}
export const wearGrip = (w: number) => 1 - 0.055 * w - 2.4 * Math.max(0, w - 0.74) ** 2;
