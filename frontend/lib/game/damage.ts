/**
 * What gives way on a car, in which order, and what is left of it.
 *
 * Every zone withstands a certain force. Below it the car simply bounces off; above it the
 * zone is crushed, a little further with every step, until it breaks off. So how bad a
 * crash is follows from how fast and where the car hits, and nothing has to be decided by
 * chance. Car frame: +x forward, +y left, metres from the point midway between the axles.
 */
import type { Car } from "./car";
import type { Shape } from "./rigid";

/** parts that can come off, as bits of `Car.lost`; the four wheels follow each other */
export const WING_L = 1, WING_R = 2, NOSE = 4, REAR = 8, WHEEL = 16;
/** set as well when the tethers hold a broken wheel at the car */
export const HANGS = 256;
/** nothing but the front wing and the nose can be changed in a pit stop */
export const FIXABLE = WING_L | WING_R | NOSE;

export enum Zone { WingL, WingR, Nose, Wheel0, Wheel1, Wheel2, Wheel3, Side, Tail, Hard }
/** newtons before it gives way */
const HOLDS = [22e3, 22e3, 165e3, 92e3, 92e3, 98e3, 98e3, 190e3, 150e3, Infinity];
/** metres it can be crushed by, from whole to gone */
const DEPTH = [0.4, 0.4, 0.85, 0.3, 0.3, 0.3, 0.3, 0.45, 0.45, 1];

/** Corner of a car's outline: where, how high the contact is, and what is hit there. */
export interface Corner { x: number; y: number; up: number; zone: Zone }
const FULL = { nose: 2.95, stub: 2.1, wing: 2.85, tail: 2.65 };
/** The outline of a car as it is now, front left first and round to front right. */
export function outline(c: Car): Corner[] {
  if (c.shape_) return c.shape_;
  const l = c.lost, off = (i: number) => (l & (WHEEL << i) ? 1 : 0), out: Corner[] = [];
  const nose = l & NOSE ? FULL.stub : FULL.stub + (FULL.nose - FULL.stub) * c.nose, tail = FULL.tail - DEPTH[Zone.Tail] * (1 - c.rear);
  const side = (s: 1 | -1) => {
    const f = s > 0 ? 0 : 1, wing = s > 0 ? c.wingL : c.wingR, gone = l & (s > 0 ? WING_L : WING_R), a: Corner[] = [];
    a.push({ x: nose, y: 0.13 * s, up: 0.24, zone: l & NOSE ? Zone.Hard : Zone.Nose });
    if (!gone) a.push({ x: FULL.wing - DEPTH[0] * (1 - wing), y: 0.955 * s, up: 0.15, zone: f });
    const wheel = (i: number, x: number, y: number) => { const w = off(i) ? 0.5 : y - DEPTH[3] * Math.min(1, Math.abs(c.bend[i])) * 0.8; for (const d of [0.31, -0.31]) a.push({ x: x + d, y: w * s, up: 0.36, zone: off(i) ? Zone.Side : Zone.Wheel0 + i }); };
    wheel(f, 1.8, 1.01);
    a.push({ x: 0.1, y: 0.8 * s, up: 0.35, zone: Zone.Side });
    wheel(f + 2, -1.8, 1);
    a.push({ x: -tail, y: 0.5 * s, up: 0.42, zone: l & REAR ? Zone.Hard : Zone.Tail });
    return a;
  };
  out.push(...side(1), ...side(-1).reverse());
  return (c.shape_ = out);
}

/** How hard a zone pushes back at most, N; infinite when damage is switched off. */
export const holds = (c: Car, z: Zone) => (c.damage ? HOLDS[z] * (c.damage < 0.9 ? 1.6 : 1) : Infinity);

/**
 * A zone has been pushed in by `by` metres at speed `v`; (nx, ny) is where the push goes, in the car's frame.
 * Parts that come off are noted in `shed`, for whoever draws and moves them.
 */
export function crush(c: Car, z: Zone, by: number, v: number, x: number, nx: number, ny: number) {
  const full = c.damage >= 0.9, part = (by / DEPTH[z]) * (full ? 1 : 0.6);
  if (!c.damage || !(part > 0)) return;
  c.shape_ = null;
  if (z === Zone.WingL || z === Zone.WingR) {
    const left = z === Zone.WingL, h = (left ? c.wingL : c.wingR) - part;
    if (left) c.wingL = Math.max(0, h); else c.wingR = Math.max(0, h);
    if (h < 0.4) lose(c, left ? WING_L : WING_R);
  } else if (z === Zone.Nose) {
    c.nose = Math.max(0, c.nose - part);
    if (c.nose < 0.85) { lose(c, WING_L); lose(c, WING_R); }
    if (c.nose < 0.45) lose(c, NOSE);
  } else if (z >= Zone.Wheel0 && z <= Zone.Wheel3) {
    const i = z - Zone.Wheel0, ahead = x > (i < 2 ? 1.8 : -1.8);
    // a wheel pushed inwards ahead of its axle turns in; one pushed back turns out
    const turn = Math.abs(ny) > Math.abs(nx) ? Math.sign(ny) * (ahead ? 1 : -1) : (i % 2 ? -1 : 1) * Math.sign(-nx || 1);
    c.bend[i] += turn * part;
    if (!full) c.bend[i] = Math.max(-0.55, Math.min(0.55, c.bend[i]));
    if (Math.abs(c.bend[i]) >= 1) { c.bend[i] = Math.sign(c.bend[i]); lose(c, WHEEL << i); if (v < 15) c.lost |= HANGS << i; }
  } else if (z === Zone.Side) c.body = Math.max(0, c.body - part * 0.8);
  else if (z === Zone.Tail) {
    c.rear = Math.max(0, c.rear - part);
    c.tail = Math.max(0, c.tail - part * 1.3);
    if (c.tail < 0.45) lose(c, REAR);
    c.power = Math.max(0, c.power - Math.max(0, part - 0.12) * 0.8);
    // the gearbox sits right behind the rear axle
    c.cogs = Math.max(0, c.cogs - Math.max(0, part - 0.08) * 0.9);
  }
  if (part > 0.1) c.body = Math.max(0, c.body - 0.12 * part);
}

/** A blow straight to the chassis: through what was left of the nose or the gearbox. */
export function jolt(c: Car, v: number) { if (c.damage >= 0.9 && v > 9) c.power = Math.max(0, c.power - (v - 9) * 0.12); }

export function lose(c: Car, part: number) {
  if (c.lost & part) return;
  c.lost |= part;
  c.shape_ = null;
  if (part === WING_L) c.wingL = 0;
  if (part === WING_R) c.wingR = 0;
  if (part === REAR) c.tail = 0;
  c.shed.push(part);
}

/** Why a car cannot go on, or null. */
export type Fault = "wheel" | "wing" | "engine" | "over" | "fuel" | "bent";
export function fault(c: Car): Fault | null {
  return c.lost & (WHEEL * 15) ? "wheel" : c.lost & REAR ? "wing" : c.power < 0.25 ? "engine" : c.thrown?.rest ? "over" : null;
}
/** Hurt badly enough for a careful driver to stop: it may not break, but it will not get quicker. */
export const crippled = (c: Car) => Math.max(Math.abs(c.bend[0]), Math.abs(c.bend[1]), Math.abs(c.bend[2]), Math.abs(c.bend[3])) > 0.62 || c.power < 0.5;

// ------------------------------------------------------------------ shapes that can be thrown

/** centre of gravity over the road, and how far it is behind the middle of the car: see car.ts */
const UP = 0.3, BACK = 0.16;
export function carShape(c: Car): Shape {
  const l = c.lost, p: number[] = [], at = (x: number, y: number, z: number) => p.push(x + BACK, y, z - UP);
  at(l & NOSE ? 2.1 : 2.9, 0, 0.16); at(l & NOSE ? 2.1 : 2.8, 0, 0.32);
  if (!(l & WING_L)) at(2.7, 0.92, 0.08);
  if (!(l & WING_R)) at(2.7, -0.92, 0.08);
  for (const s of [1, -1]) { at(1.3, 0.35 * s, 0.05); at(0.3, 0.78 * s, 0.05); at(0.2, 0.76 * s, 0.5); at(-1.7, 0.7 * s, 0.07); at(0.35, 0.28 * s, 0.86); if (!(l & REAR)) at(-2.35, 0.48 * s, 0.94); }
  at(-0.42, 0, 1.02); at(-0.95, 0, 0.92); at(-2.6, 0, 0.35);
  const discs = [0, 1, 2, 3].filter((i) => !(l & (WHEEL << i))).map((i) => ({ x: (i < 2 ? 1.8 : -1.8) + BACK, y: (i % 2 ? -1 : 1) * (i < 2 ? 0.835 : 0.785), z: 0.36 - UP, r: 0.36, w: i < 2 ? 0.15 : 0.19, free: true }));
  return { m: c.mass, I: [330, 1250, 1300], points: p, discs, rub: 0.45, bounce: 0.1, air: 1.5, sail: 2.4, crumple: 0.3 };
}

/** The middle of a part in the car's frame (x forward, y left, z up, on the road midway between the axles), and how it moves alone. */
export interface PartShape { at: [number, number, number]; shape: Shape }
const box = (m: number, x: number, y: number, z: number, rub = 0.45): Shape => ({ m, I: [(m * (y * y + z * z)) / 3, (m * (x * x + z * z)) / 3, (m * (x * x + y * y)) / 3], points: [-1, 1].flatMap((a) => [-1, 1].flatMap((b) => [-1, 1].flatMap((d) => [a * x, b * y, d * z]))), discs: [], rub, bounce: 0.25, air: 0.45, sail: 0.25 });
export function partShape(part: number): PartShape {
  if (part === WING_L || part === WING_R) return { at: [2.52, part === WING_L ? 0.57 : -0.57, 0.16], shape: box(9, 0.32, 0.4, 0.11) };
  if (part === NOSE) return { at: [2.5, 0, 0.27], shape: box(13, 0.45, 0.15, 0.09) };
  if (part === REAR) return { at: [-2.2, 0, 0.72], shape: box(14, 0.26, 0.48, 0.22) };
  const i = Math.log2(part / WHEEL);
  return { at: [i < 2 ? 1.8 : -1.8, (i % 2 ? -1 : 1) * (i < 2 ? 0.835 : 0.785), 0.36], shape: { m: 24, I: [0.95, 1.6, 0.95], points: [], discs: [{ x: 0, y: 0, z: 0, r: 0.36, w: i < 2 ? 0.15 : 0.19, free: false }], rub: 0.8, bounce: 0.55, air: 0.3, sail: 0 } };
}
