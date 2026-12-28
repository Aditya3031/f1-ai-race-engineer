/**
 * What browser and server say to each other. Lobbies and results travel as JSON; controls
 * and positions travel as bytes, many times a second. Whatever arrives from outside is
 * checked here before anybody uses it.
 */
import { idle, STATE, type Controls } from "./car";
import type { Entry, Session } from "./session";

/** raised whenever old and new no longer understand each other */
export const PROTOCOL = 1;
/** ticks between two snapshots */
export const EVERY = 2;

// ------------------------------------------------------------------ controls: browser to server

const INPUT = 1, SNAP = 2, STEP = 7;
/** Controls as the server will read them: both sides have to work with the same numbers. */
export function quantize(c: Controls, o: Controls): Controls {
  const n = (v: number, lo: number) => (v >= lo && v <= 1 ? v : v > 1 ? 1 : v < lo ? lo : 0);
  o.steer = Math.round(n(c.steer, -1) * 32767) / 32767;
  o.throttle = Math.round(n(c.throttle, 0) * 255) / 255;
  o.brake = Math.round(n(c.brake, 0) * 255) / 255;
  o.up = c.up & 255; o.down = c.down & 255;
  o.ers = c.ers === 0 || c.ers === 2 ? c.ers : 1;
  o.drs = !!c.drs; o.limiter = !!c.limiter; o.reverse = !!c.reverse;
  return o;
}
/** The controls of consecutive ticks, the first of them for tick `first`. */
export function writeInputs(first: number, list: Controls[]): Uint8Array {
  const n = Math.min(255, list.length), b = new Uint8Array(6 + n * STEP), d = new DataView(b.buffer);
  b[0] = INPUT;
  d.setUint32(1, first);
  b[5] = n;
  for (let i = 0; i < n; i++) {
    const c = list[i], o = 6 + i * STEP;
    d.setInt16(o, Math.round(c.steer * 32767));
    b[o + 2] = Math.round(c.throttle * 255);
    b[o + 3] = Math.round(c.brake * 255);
    b[o + 4] = c.ers | (c.drs ? 4 : 0) | (c.limiter ? 8 : 0) | (c.reverse ? 16 : 0);
    b[o + 5] = c.up; b[o + 6] = c.down;
  }
  return b;
}
export function readInputs(b: Uint8Array): { first: number; list: Controls[] } | null {
  if (b.length < 6 || b[0] !== INPUT || b.length !== 6 + b[5] * STEP) return null;
  const d = new DataView(b.buffer, b.byteOffset, b.length), list: Controls[] = [];
  for (let i = 0; i < b[5]; i++) {
    const o = 6 + i * STEP, f = b[o + 4], c = idle();
    c.steer = Math.max(-1, d.getInt16(o) / 32767);
    c.throttle = b[o + 2] / 255;
    c.brake = b[o + 3] / 255;
    c.ers = Math.min(2, f & 3); c.drs = !!(f & 4); c.limiter = !!(f & 8); c.reverse = !!(f & 16);
    c.up = b[o + 5]; c.down = b[o + 6];
    list.push(c);
  }
  return { first: d.getUint32(1), list };
}

// ------------------------------------------------------------------ positions: server to browser

/** One car as everybody sees it. */
export interface Word {
  out: boolean; ghost: boolean; flap: boolean; pit: boolean; robot: boolean;
  x: number; y: number; yaw: number; vx: number; vy: number; yr: number; ax: number; ay: number;
  steer: number; rpm: number; gear: number; gas: number; stop: number;
  heave: number; pitch: number; roll: number; slipF: number; slipR: number;
}
const PHASES = ["grid", "lights", "run", "flag", "done"] as const;
export interface Snap {
  tick: number;
  phase: (typeof PHASES)[number];
  /** ticks between the newest controls the server has of this player and the tick it is at */
  margin: number;
  /** this player has the wheel; may open the flap; cannot be touched */
  steered: boolean; drsOk: boolean; ghost: boolean;
  cars: Word[];
  /** everything about this player's own car, to foresee it from */
  own: Float32Array | null;
}
const HEAD = 9, CAR = 29;
/** of a player's own car, besides its state: where the steering help is, and the air it drives in */
export const EXTRA = 5;

const clamp = (v: number, a: number, b: number) => (v > a ? (v < b ? v : b) : a);
const i8 = (v: number) => clamp(Math.round(v), -127, 127), u8 = (v: number) => clamp(Math.round(v), 0, 255), i16 = (v: number) => clamp(Math.round(v), -32767, 32767);

/** The part of a snapshot that is the same for everybody. */
export function writeCars(s: Session): Uint8Array {
  const b = new Uint8Array(HEAD + s.entries.length * CAR), d = new DataView(b.buffer);
  b[0] = SNAP;
  d.setUint32(3, s.n);
  b[7] = PHASES.indexOf(s.phase);
  b[8] = s.entries.length;
  s.entries.forEach((e, i) => {
    const c = e.car, o = HEAD + i * CAR, [h, p, r] = c.sits();
    b[o] = (e.out ? 1 : 0) | (e.ghost > 0 ? 2 : 0) | (c.flap > 0.5 ? 4 : 0) | (e.pilot ? 8 : 0) | (e.human && !e.steered ? 16 : 0);
    d.setFloat32(o + 1, c.x); d.setFloat32(o + 5, c.y);
    d.setInt16(o + 9, i16((Math.atan2(Math.sin(c.yaw), Math.cos(c.yaw)) / Math.PI) * 32767));
    d.setInt16(o + 11, i16(c.vx * 300)); d.setInt16(o + 13, i16(c.vy * 300)); d.setInt16(o + 15, i16(c.yr * 8000));
    d.setInt8(o + 17, i8(c.accX * 2)); d.setInt8(o + 18, i8(c.accY * 2)); d.setInt8(o + 19, i8(c.steer * 350));
    b[o + 20] = u8(c.rpm / 52); d.setInt8(o + 21, c.gear); b[o + 22] = u8(c.gas * 255); b[o + 23] = u8(c.stop * 255);
    d.setInt8(o + 24, i8(h * 1500)); d.setInt8(o + 25, i8(p * 3000)); d.setInt8(o + 26, i8(r * 3000));
    b[o + 27] = u8(Math.max(c.slip[0], c.slip[1]) * 60); b[o + 28] = u8(Math.max(c.slip[2], c.slip[3]) * 60);
  });
  return b;
}
const own64 = new Float64Array(STATE);
/** The same with one player's own car added. */
export function writeSnap(cars: Uint8Array, e: Entry, margin: number): Uint8Array {
  const full = e.steered, b = new Uint8Array(cars.length + (full ? (STATE + EXTRA) * 4 : 0)), d = new DataView(b.buffer);
  b.set(cars);
  d.setInt8(1, i8(margin));
  b[2] = (full ? 1 : 0) | (e.drsOk ? 2 : 0) | (e.ghost > 0 ? 4 : 0);
  if (full) {
    e.car.save(own64);
    for (let k = 0; k < STATE; k++) d.setFloat32(cars.length + k * 4, own64[k]);
    [e.ai.off, e.ai.rate, e.car.tow, e.car.down, e.car.age].forEach((v, k) => d.setFloat32(cars.length + (STATE + k) * 4, v));
  }
  return b;
}
export function readSnap(b: Uint8Array): Snap | null {
  if (b.length < HEAD || b[0] !== SNAP) return null;
  const n = b[8], at = HEAD + n * CAR, d = new DataView(b.buffer, b.byteOffset, b.length), full = !!(b[2] & 1);
  if (b.length !== at + (full ? (STATE + EXTRA) * 4 : 0)) return null;
  const cars: Word[] = [];
  for (let i = 0; i < n; i++) {
    const o = HEAD + i * CAR, f = b[o];
    cars.push({
      out: !!(f & 1), ghost: !!(f & 2), flap: !!(f & 4), pit: !!(f & 8), robot: !!(f & 16),
      x: d.getFloat32(o + 1), y: d.getFloat32(o + 5), yaw: (d.getInt16(o + 9) / 32767) * Math.PI, vx: d.getInt16(o + 11) / 300, vy: d.getInt16(o + 13) / 300, yr: d.getInt16(o + 15) / 8000,
      ax: d.getInt8(o + 17) / 2, ay: d.getInt8(o + 18) / 2, steer: d.getInt8(o + 19) / 350, rpm: b[o + 20] * 52, gear: d.getInt8(o + 21), gas: b[o + 22] / 255, stop: b[o + 23] / 255,
      heave: d.getInt8(o + 24) / 1500, pitch: d.getInt8(o + 25) / 3000, roll: d.getInt8(o + 26) / 3000, slipF: b[o + 27] / 60, slipR: b[o + 28] / 60,
    });
  }
  let own: Float32Array | null = null;
  if (full) { own = new Float32Array(STATE + EXTRA); for (let k = 0; k < own.length; k++) own[k] = d.getFloat32(at + k * 4); }
  return { tick: d.getUint32(3), phase: PHASES[Math.min(4, b[7])], margin: d.getInt8(1), steered: full, drsOk: !!(b[2] & 2), ghost: !!(b[2] & 4), cars, own };
}
