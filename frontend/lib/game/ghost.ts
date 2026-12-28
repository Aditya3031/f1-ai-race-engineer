/**
 * A lap to race against: where a car was at every moment of a lap, fifteen times a second. It is
 * written down while somebody drives, by a person or by the computer, and can be kept in the browser.
 */
import { TICK } from "./car";
import { Pose } from "./pose";
import { Session, type Entry, type Lap, type Setup } from "./session";
import { touch, type Track } from "./track";
import type { Compound } from "./tyres";

const EACH = 4, STEP = EACH * TICK, MOST = 4500;
/** place east, north and up, m; direction, slope and lean, steering, rad */
const WIDE = 7, FINE = [100, 100, 100, 1e4, 1e4, 1e4, 1e4];

export interface GhostLap { time: number; /** seconds into the lap of the first row */ first: number; driver: number; tyre: Compound; n: number; rows: Float64Array; /** metres driven at each row */ far: Float64Array }

/** Metres into the lap at every row. */
function distances(track: Track, rows: Float64Array, n: number) {
  const o = touch(), far = new Float64Array(n);
  let s = 0;
  for (let k = 0; k < n; k++) {
    track.probe(rows[k * WIDE], rows[k * WIDE + 1], o);
    far[k] = (k ? far[k - 1] : 0) + track.gap(s, o.s);
    s = o.s;
  }
  return far;
}

/** Where it was `t` seconds into the lap: x, y, z, yaw, slope, lean, steering. False before the start and after the end. */
export function ghostAt(l: GhostLap, t: number, o: Float64Array): boolean {
  const f = (t - l.first) / STEP, { rows, n } = l;
  if (t < 0 || t > l.time || n < 4) return false;
  const i = Math.max(0, Math.min(n - 2, Math.floor(f))), u = Math.max(-1, Math.min(1.5, f - i)), a = (i - 1) * WIDE, b = i * WIDE, c = b + WIDE, d = (i + 2) * WIDE;
  for (let j = 0; j < WIDE; j++) {
    const q = rows[b + j], r = rows[c + j], p = i ? rows[a + j] : 2 * q - r, s = i + 2 < n ? rows[d + j] : 2 * r - q;
    // a smooth way through the places
    o[j] = j < 4 ? q + 0.5 * u * (r - p + u * (2 * p - 5 * q + 4 * r - s + u * (3 * (q - r) + s - p))) : q + (r - q) * u;
  }
  return true;
}
/** When it had driven `m` metres of the lap, s; null outside of what is known. */
export function ghostTime(l: GhostLap, m: number): number | null {
  const { far, n } = l;
  if (m < far[0] || m > far[n - 1]) return null;
  let a = 0, b = n - 1;
  while (b - a > 1) { const c = (a + b) >> 1; if (far[c] <= m) a = c; else b = c; }
  return l.first + (a + (m - far[a]) / Math.max(1e-6, far[b] - far[a])) * STEP;
}

/** Follows one car and hands over every lap it completes. */
export class Recorder {
  // long enough to be passed over when the clock is turned back: only how much of it counts changes
  private readonly rows = new Float64Array(MOST * WIDE);
  private readonly pose = new Pose();
  private n = 0;
  private k = 0;
  private lapT = -1;
  private first = 0;

  constructor(private readonly s: Session, private readonly e: Entry, private readonly done: (lap: Lap, g: GhostLap) => void) {}

  /** after every tick */
  take() {
    const { s, e, rows, pose } = this;
    if (!e.timing) { this.lapT = -1; return; }
    if (e.lapT !== this.lapT) {
      const l = e.last;
      if (this.lapT >= 0 && l && this.n > 30 && Math.abs(e.lapT - this.lapT - l.time) < 1e-3) this.done(l, { time: l.time, first: this.first, driver: e.racer.number, tyre: l.tyre, n: this.n, rows: rows.slice(0, this.n * WIDE), far: distances(s.track, rows, this.n) });
      this.lapT = e.lapT;
      this.n = this.k = 0;
      this.first = s.t - e.lapT;
    }
    if (this.k++ % EACH || this.n >= MOST) return;
    pose.take(e.car, pose);
    const o = this.n++ * WIDE;
    // one direction without jumps at the turn of the compass
    const yaw = this.n > 1 ? rows[o - WIDE + 3] + Math.atan2(Math.sin(pose.yaw - rows[o - WIDE + 3]), Math.cos(pose.yaw - rows[o - WIDE + 3])) : pose.yaw;
    rows[o] = pose.x; rows[o + 1] = pose.y; rows[o + 2] = pose.z + pose.heave; rows[o + 3] = yaw; rows[o + 4] = pose.grade + pose.pitch; rows[o + 5] = pose.bank + pose.roll; rows[o + 6] = pose.steer;
  }
}

/** The computer's lap in the same car, on the same road: a session without a picture. `rest` lets the page breathe in between. */
export async function pacer(track: Track, setup: Setup, driver: number, rest: () => Promise<void>): Promise<GhostLap | null> {
  let out: GhostLap | null = null;
  const s = new Session(track, { ...setup, mode: "trial", trouble: 0, seats: [{ ...setup.seats.find((q) => q.racer === driver)!, racer: driver, human: false }] }), r = new Recorder(s, s.entries[0], (l, g) => { if (l.valid) out ??= g; });
  for (let k = 1; !out && s.t < 420; k++) { s.step(); s.notes.length = 0; r.take(); if (k % 900 === 0) await rest(); }
  return out;
}

// ------------------------------------------------------------------ keeping them

interface Kept { v: 1; time: number; first: number; driver: number; tyre: Compound; from: number[]; data: string }
const key = (circuit: number, wet: boolean) => `race.ghost.${circuit}${wet ? "w" : ""}`;

/** Whole centimetres and ten-thousandths of a radian, each row as the step from the one before. */
export function pack(l: GhostLap): Kept {
  const { n, rows } = l, whole = (k: number, j: number) => Math.round(rows[k * WIDE + j] * FINE[j]), d = new Int16Array((n - 1) * WIDE);
  for (let k = 1; k < n; k++) for (let j = 0; j < WIDE; j++) d[(k - 1) * WIDE + j] = whole(k, j) - whole(k - 1, j);
  const b = new Uint8Array(d.buffer);
  let s = "";
  for (let i = 0; i < b.length; i += 4096) s += String.fromCharCode(...b.subarray(i, i + 4096));
  return { v: 1, time: l.time, first: l.first, driver: l.driver, tyre: l.tyre, from: Array.from({ length: WIDE }, (_, j) => whole(0, j)), data: btoa(s) };
}
export function unpack(k: Kept, track: Track): GhostLap {
  const b = Uint8Array.from(atob(k.data), (c) => c.charCodeAt(0)), d = new Int16Array(b.buffer), n = d.length / WIDE + 1, rows = new Float64Array(n * WIDE), at = [...k.from];
  for (let i = 0; i < n; i++) for (let j = 0; j < WIDE; j++) { if (i) at[j] += d[(i - 1) * WIDE + j]; rows[i * WIDE + j] = at[j] / FINE[j]; }
  return { time: k.time, first: k.first, driver: k.driver, tyre: k.tyre, n, rows, far: distances(track, rows, n) };
}
export function loadGhost(track: Track, wet: boolean): GhostLap | null {
  try { const k = JSON.parse(localStorage.getItem(key(track.facts.key, wet)) ?? "null") as Kept | null; return k?.v === 1 ? unpack(k, track) : null; } catch { return null; }
}
export function saveGhost(track: Track, wet: boolean, l: GhostLap) { try { localStorage.setItem(key(track.facts.key, wet), JSON.stringify(pack(l))); } catch { /* no room, or a private window */ } }
