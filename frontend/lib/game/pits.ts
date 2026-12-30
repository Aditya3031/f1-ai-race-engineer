/**
 * The pit lane: its shape and speeds, a pilot that takes a car in, stops it at its box and
 * brings it out again, and the thinking about when to stop and for which tyres. People and
 * the computer's drivers go through the same lane with the same pilot.
 */
import type { LinePoint } from "@/lib/replay/circuit";
import { idle, Limits, MU, R, TICK, type Car, type Controls } from "./car";
import { thinAt } from "./weather";
import { LONG } from "./racecraft";
import type { Track } from "./track";
import { RUBBER, waterGrip, wearGrip, type Compound } from "./tyres";

/** 80 km/h, and what the pilot drives */
export const LIMIT = 80 / 3.6;
const CRUISE = LIMIT - 0.25;
/** metres beside the painted middle of the lane, + towards the garages: the driving lane and the boxes */
export const DRIVE = -1.5, BOX = 3.2;
/** metres in which a car crosses between the two, and how hard the pedal brakes */
const RAMP = 32, STOP = 7, BRAKE = 19500;
/** the path begins on the road at least so far before the lane does, and ends on it so far after */
const BEFORE = 44, AFTER = 40, STEP = 2;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const ease = (x: number) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

/** What the pit lane of a circuit is like, and the path cars take through it. */
export class PitLane {
  /** points of the path STEP metres apart: places, direction, bend, and metres beside the middle of the lane, + left */
  readonly n: number;
  readonly x: Float64Array; readonly y: Float64Array; readonly tx: Float64Array; readonly ty: Float64Array;
  readonly k: Float32Array; readonly mid: Float32Array;
  /** metres along the path where the speed limit begins and ends, where the lane does, and the boxes */
  readonly limit: [number, number];
  readonly start: number;
  readonly end: number;
  readonly boxes: number[];
  /** metres beside the racing line at which the lane leaves the road, + left */
  readonly door: number;
  /** road the approach needs, m before the path begins; and where on the lap that is */
  readonly approach: number;
  readonly from: number;
  readonly before: number;
  /** seconds a stop costs against staying on the road */
  readonly loss: number;
  private readonly profiles = new Map<number, Float32Array>();

  constructor(readonly track: Track, private readonly ideal: Float32Array) {
    const p = track.c.pit!, { facts, line } = track, c = track.c.centre, q: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 }, g = track.garageSide, last = Math.min(facts.box + facts.boxGap * 9, facts.pitLimit[1] - 20);
    c.project(p.x[p.n >> 1], p.y[p.n >> 1], q);
    // side of the road the lane is on: cars keep to that edge of it before they turn in and after they come out
    const side = Math.sign(q.lat) || 1, edge = (i: number) => side * Math.max(0, (side > 0 ? track.c.left[i] : track.c.right[i]) - 1.3);
    c.project(p.x[0], p.y[0], q);
    // where the racing line passes close to the entry there is no need to leave it early
    this.door = edge(q.i) - line.lat[q.i];
    if (Math.abs(this.door) < 3.5) this.door = 0;
    // a corner just before the lane belongs to the way in
    let before = BEFORE;
    while (before < 120 && Math.abs(line.k[track.at(track.pitIn - before)]) > 1 / 200) before += 4;
    c.project(p.x[p.n - 1], p.y[p.n - 1], q);
    const leave = edge(q.i) - line.lat[q.i];
    // the middle of the way: road, lane, road; the room to both sides of it, and metres along the lane as the map has it
    const raw: Way = { x: [], y: [], lo: [], hi: [], at: [] };
    const put = (x: number, y: number, lo: number, hi: number, at: number) => { raw.x.push(x); raw.y.push(y); raw.lo.push(lo); raw.hi.push(hi); raw.at.push(at); };
    const road = (s: number, off: number, at: number) => { const i = track.at(s), l = clamp(line.lat[i] + off, -track.c.right[i] + 1.2, track.c.left[i] - 1.2), o = track.place(track.wrap(s), l); put(o.x, o.y, -Math.min(5, track.c.right[i] + l - 1.1), Math.min(5, track.c.left[i] - l - 1.1), at); };
    for (let m = -before; m <= -12; m += STEP) road(track.pitIn + m, this.door, m);
    for (let m = 0; m <= p.length; m += STEP) {
      const f = m / p.step, i = Math.min(p.n - 2, Math.floor(f)), w = f - i, boxes = ease((m - facts.box + 62) / 24) * ease((last + 62 - m) / 24), d = g * DRIVE * boxes, room = 3.3 * (1 - boxes);
      const nx = -(p.ty[i] + (p.ty[i + 1] - p.ty[i]) * w), ny = p.tx[i] + (p.tx[i + 1] - p.tx[i]) * w, x = p.x[i] + (p.x[i + 1] - p.x[i]) * w, y = p.y[i] + (p.y[i + 1] - p.y[i]) * w;
      c.project(x, y, q);
      const over = side * (edge(q.i) - q.lat);
      if (over > 0.2 && (m < 120 || m > p.length - 120)) {
        // still, or again, on the road itself: along its edge
        if (m < 6 || m > p.length - 6) continue;
        const k = q.i, l = edge(k);
        put(c.x[k] - c.ty[k] * l, c.y[k] + c.tx[k] * l, side > 0 ? -2.5 : -0.4, side > 0 ? 0.4 : 2.5, m);
      } else put(x + nx * d, y + ny * d, -room, room, m);
    }
    for (let m = 12; m < AFTER; m += STEP) road(track.pitOut + m, leave, p.length + m);
    const way = even(pull(even(pull(even(raw)))));
    const N = (this.n = way.x.length), S = way.at;
    this.x = Float64Array.from(way.x); this.y = Float64Array.from(way.y);
    this.tx = new Float64Array(N); this.ty = new Float64Array(N); this.k = new Float32Array(N); this.mid = new Float32Array(N);
    for (let j = 0; j < N; j++) {
      const a = Math.max(0, j - 1), b = Math.min(N - 1, j + 1), h = Math.hypot(this.x[b] - this.x[a], this.y[b] - this.y[a]) || 1;
      this.tx[j] = (this.x[b] - this.x[a]) / h; this.ty[j] = (this.y[b] - this.y[a]) / h;
      const i = clamp(Math.round(S[j] / p.step), 0, p.n - 1);
      this.mid[j] = -(this.x[j] - p.x[i]) * p.ty[i] + (this.y[j] - p.y[i]) * p.tx[i];
    }
    for (let j = 2; j < N - 2; j++) this.k[j] = (this.tx[j - 2] * this.ty[j + 2] - this.ty[j - 2] * this.tx[j + 2]) / (4 * STEP);
    const path = (m: number) => { let j = 1; while (j < N - 1 && S[j] < m) j++; return (j - 1 + clamp((m - S[j - 1]) / (S[j] - S[j - 1] || 1), 0, 1)) * STEP; };
    this.limit = [path(facts.pitLimit[0]), path(facts.pitLimit[1])];
    this.start = path(0); this.end = path(p.length);
    this.boxes = TEN.map((_, b) => path(facts.box + facts.boxGap * b));
    this.from = track.wrap(track.pitIn - before);
    this.before = before;
    this.approach = 150 + 30 * Math.abs(this.door);
    // time through the lane against time along the road beside it
    const w = this.speeds(0.9), to = track.wrap(track.pitOut + AFTER - 6);
    let lane = 0, away = 0, u = w[0];
    for (let j = 0; j < N - 1; j++) { u = Math.min(w[j], Math.sqrt(u * u + 2 * STEP * 9)); lane += STEP / u; }
    for (let m = 0, L = track.wrap(to - this.from); m < L; m += track.step) away += track.step / ideal[track.at(track.wrap(this.from + m))];
    this.loss = lane - away + 2.4 + CRUISE / STOP + 1;
  }

  /** How fast the path may be driven with so much grip in the tyres, m/s at every point, without a stop. */
  speeds(grip: number) {
    const key = Math.round(clamp(grip, 0.3, 1) * 20), had = this.profiles.get(key);
    if (had) return had;
    const { n, k, limit, start } = this, light = { ...LIGHT, rho: 1.2 * thinAt(this.track.c.file.altitude_m) } as unknown as Car, on = new Limits().set(light, (key / 20) * 0.88), inside = new Limits().set(light, (key / 20) * 0.78), v2 = new Float64Array(n);
    for (let j = 0; j < n; j++) { v2[j] = (j * STEP < start ? on : inside).corner(Math.abs(k[j]), 0); if (j * STEP >= limit[0] - 2 && j * STEP <= limit[1] + 1) v2[j] = Math.min(v2[j], CRUISE * CRUISE); }
    // back on the road there may be a corner straight away, and the car is still at its edge
    const { track } = this;
    v2[n - 1] = Math.min(v2[n - 1], (0.86 * Math.sqrt(key / 20) * this.ideal[track.at(track.wrap(track.pitOut + AFTER))]) ** 2);
    for (let j = n - 2; j >= 0; j--) v2[j] = Math.min(v2[j], v2[j + 1] + 2 * STEP * 0.55 * inside.hold(v2[j + 1], 0));
    const v = Float32Array.from(v2, Math.sqrt);
    this.profiles.set(key, v);
    return v;
  }

  /** Metres to the left of the path a car keeps that stops at `box` metres along it. */
  aside(m: number, box: number) {
    const near = 1 - Math.abs(m - box) / RAMP;
    if (near <= 0) return 0;
    const f = clamp(m / STEP, 0, this.n - 1.001), i = Math.floor(f), mid = this.mid[i] + (this.mid[i + 1] - this.mid[i]) * (f - i);
    return (this.track.garageSide * BOX - mid) * ease(near);
  }
}
interface Way { x: number[]; y: number[]; lo: number[]; hi: number[]; at: number[] }
/** The same way in equal steps of STEP metres. */
function even(w: Way): Way {
  const n = w.x.length, far = [0], out: Way = { x: [], y: [], lo: [], hi: [], at: [] };
  for (let i = 1; i < n; i++) far.push(far[i - 1] + Math.hypot(w.x[i] - w.x[i - 1], w.y[i] - w.y[i - 1]));
  for (let m = 0, i = 0; m <= far[n - 1]; m += STEP) {
    while (i < n - 2 && far[i + 1] < m) i++;
    const f = clamp((m - far[i]) / (far[i + 1] - far[i] || 1), 0, 1);
    for (const k of ["x", "y", "lo", "hi", "at"] as const) out[k].push(w[k][i] + (w[k][i + 1] - w[k][i]) * f);
  }
  return out;
}
/** Pulled straight within the room there is: the gentlest bends are the fastest. */
function pull(w: Way): Way {
  const { lo, hi } = w, n = w.x.length, X = w.x, Y = w.y, x = [...X], y = [...Y], nx = new Float64Array(n), ny = new Float64Array(n), v = new Float64Array(n);
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2), h = Math.hypot(X[b] - X[a], Y[b] - Y[a]) || 1; nx[i] = -(Y[b] - Y[a]) / h; ny[i] = (X[b] - X[a]) / h; }
  for (let r = 0; r < 700; r++) for (let i = 2; i < n - 2; i++) {
    const wx = (4 * (x[i - 1] + x[i + 1]) - x[i - 2] - x[i + 2]) / 6 - X[i], wy = (4 * (y[i - 1] + y[i + 1]) - y[i - 2] - y[i + 2]) / 6 - Y[i];
    v[i] = clamp(v[i] + 1.4 * (wx * nx[i] + wy * ny[i] - v[i]), lo[i], hi[i]);
    x[i] = X[i] + nx[i] * v[i]; y[i] = Y[i] + ny[i] * v[i];
  }
  // what is left of the room around the new way
  return { x, y, lo: lo.map((l, i) => Math.min(0, l - v[i])), hi: hi.map((h, i) => Math.max(0, h - v[i])), at: w.at };
}
const TEN = Array.from({ length: 10 }), LIGHT = { mass: 860, lift: 5.8, drag: 1.4, balance: 0.42 };

/** Drives one car through the lane. */
export class Pilot {
  readonly out: Controls = idle();
  /** metres along the path, and to the left of it */
  m = 0;
  lat = 0;
  phase: "in" | "box" | "out" = "in";
  /** seconds of work left, and all of it */
  left = 0;
  work = 0;
  /** of that a penalty, during which nobody touches the car */
  wait = 0;
  /** somebody is still in the box: wait behind */
  taken = false;
  /** ready to go and still held up, s */
  held = 0;
  readonly box: number;
  private i = -1;
  private readonly v: Float32Array;

  constructor(readonly lane: PitLane, readonly team: number, car: Car) {
    this.box = lane.boxes[team];
    this.v = lane.speeds(car.gripSafe());
  }

  /** Where the car is on the path; false when it is nowhere near. */
  find(car: Car) {
    const p = this.lane;
    let i = this.i;
    if (i < 0) { let d = 400; for (let j = 0; j < p.n; j += 2) { const e = (p.x[j] - car.px) ** 2 + (p.y[j] - car.py) ** 2; if (e < d) { d = e; i = j; } } if (i < 0) return false; }
    const d = (j: number) => (p.x[j] - car.px) ** 2 + (p.y[j] - car.py) ** 2;
    while (i > 0 && d(i - 1) < d(i)) i--;
    while (i < p.n - 1 && d(i + 1) < d(i)) i++;
    const dx = car.px - p.x[i], dy = car.py - p.y[i];
    this.i = i;
    this.m = i * STEP + dx * p.tx[i] + dy * p.ty[i];
    this.lat = -dx * p.ty[i] + dy * p.tx[i];
    return Math.abs(this.lat) < 9;
  }
  /** metres beside the middle of the lane, + left */
  get beside() { return this.lat + this.lane.mid[clamp(this.i, 0, this.lane.n - 1)]; }

  /** `cap`: speed allowed by traffic, m/s. */
  drive(car: Car, cap: number): Controls {
    this.find(car);
    const { out, lane: p, box, m } = this, v = Math.max(0, car.u), hold = clamp(car.gripNow() * 8.5, 1.8, STOP), stop = this.phase === "in" ? (this.taken ? box - 7.6 : box) : Infinity;
    const allowed = (s: number) => { const f = clamp(s / STEP, 0, p.n - 1.001), i = Math.floor(f), a = this.v[i] + (this.v[i + 1] - this.v[i]) * (f - i); return stop < Infinity ? Math.min(a, Math.sqrt(2 * hold * Math.max(0, stop - s))) : a; };
    const reach = Math.max(1, v * 0.1), here = m + v * 0.04, now = Math.min(cap, allowed(here)), next = Math.min(cap, allowed(here + reach));
    const drag = (0.6 * car.drag * v * v) / car.mass, dec = Math.max(0, (now * now - next * next) / (2 * reach)), over = car.u - now;
    out.throttle = out.brake = 0;
    out.limiter = m > p.limit[0] - 3 && m < p.limit[1] + 1;
    out.drs = false;
    out.ers = 1;
    if (this.phase === "box" || (stop - m < 0.3 && v < 1.4)) out.brake = 1;
    else if (over > 0.25 || (dec > drag + 2.5 && over > -0.6)) out.brake = clamp(((dec - drag + over * 7) * car.mass * R) / BRAKE, 0, 1);
    else out.throttle = clamp(0.32 - over * 0.45, 0, 1);
    // steering as a share of the front tyres' force, as the drivers on the road do it: the bend of the path and what is missing to it
    const i = clamp(this.i, 0, p.n - 1), g = clamp((m + Math.max(2, v * 0.085)) / STEP, 0, p.n - 1.001), h = Math.floor(g), a0 = p.aside(m - 1.5, box), a1 = p.aside(m, box), a2 = p.aside(m + 1.5, box);
    const e = a1 - this.lat, de = ((a2 - a0) / 3) * v - (-car.vx * p.ty[i] + car.vy * p.tx[i]);
    const side = v * v * (p.k[h] + (p.k[h + 1] - p.k[h]) * (g - h) + (a2 - 2 * a1 + a0) / 2.25) + 7.5 * e * Math.min(1, 3 / Math.max(1, Math.abs(e))) + 4.6 * de;
    const front = MU * car.gripNow() * Math.max(200, (car.load[0] + car.load[1]) / 2) * 0.96, need = Math.abs(side * car.mass * 0.2275) / front;
    out.steer = Math.sign(side) * Math.min(0.985, need);
    // worn rear tyres cannot push at full power and hold the bend: only what the bend leaves over
    if (out.throttle > 0.2 && v > 11) {
      const tyres = MU * 0.8 * Math.min(1, car.gripSafe()) * Math.max(400, (car.load[2] + car.load[3]) / 2) * 2, bend = Math.max(Math.abs(v * car.yr), v * v * Math.abs(p.k[h])) * car.mass * 0.545;
      out.throttle = Math.min(out.throttle, Math.max(0.12, Math.sqrt(Math.max(0, tyres * tyres - bend * bend)) / (car.mass * clamp(car.thrust(v), 1, 20))));
    }
    if (need > 1 && v > 9) { const w = Math.sign(side) * e - 0.15; if (w > 0) { out.throttle = 0; out.brake = Math.max(out.brake, Math.min(0.3, w * 0.2)); } }
    if (v < 9) {
      // at walking pace aim at a point on the way ahead instead
      const far = 6.5, f = clamp((m + far) / STEP, 0, p.n - 1.001), j = Math.floor(f), w = f - j, l = p.aside(m + far, box), b = Math.max(0, (v - 6) / 3);
      const dx = p.x[j] + (p.x[j + 1] - p.x[j]) * w - p.ty[j] * l - car.x, dy = p.y[j] + (p.y[j + 1] - p.y[j]) * w + p.tx[j] * l - car.y, across = -dx * Math.sin(car.yaw) + dy * Math.cos(car.yaw);
      out.steer = clamp(Math.atan((2 * 3.6 * across) / Math.max(4, dx * dx + dy * dy)) / 0.36, -1, 1) * (1 - b) + out.steer * b;
    }
    if (this.phase === "box") out.steer = 0;
    return out;
  }

  /** At rest where the crew can reach it. */
  arrived(car: Car) { return this.phase === "in" && !this.taken && car.speed < 0.4 && this.m > this.box - 1.2; }
  get done() { return this.phase === "out" && this.m > this.lane.end - 6; }
  /** One tick of the crew's work; true when it is finished. */
  serve() { this.left = Math.max(0, this.left - TICK); return this.left === 0; }
}

/** Speed that keeps a car in the lane off the one in front: metres between them, its speed, and the grip there is for braking. */
export const queue = (gap: number, vo: number, grip = 1) => { const g = Math.min(1, grip * 1.2), room = gap - LONG - 1.1; return room < 26 / g ? Math.max(0, vo + (room * g) / 0.55) : Infinity; };

// ------------------------------------------------------------------ when to stop

/** lap time lost per share of grip lost */
const WORTH = 0.36;
/** tread a medium tyre loses on a kilometre in a race of full length */
const TREAD = 0.0039;

export interface Stint { tyre: Compound; laps: number }
export interface Conditions { laps: number; lap: number; km: number; abrasion: number; wear: number; loss: number; rule: boolean }

/** Does a new set hold so long before its grip falls away? */
export const lasts = (tyre: Compound, laps: number, c: Conditions) => laps * TREAD * c.km * c.abrasion * c.wear * RUBBER[tyre].wear < 0.85;

/** Seconds a set of tyres costs over so many laps, against a new medium set all the way. */
export function cost(tyre: Compound, laps: number, c: Conditions, age = 0) {
  const r = RUBBER[tyre], rate = TREAD * c.km * c.abrasion * c.wear * r.wear;
  let sum = 0;
  for (let k = 0; k < laps; k++) { const w = (age + k + 0.5) * rate; sum += (1 - r.grip * wearGrip(Math.min(1.1, w)) + (w > 0.88 ? 0.08 : 0)) * WORTH * c.lap; }
  return sum;
}

/** The quickest ways to divide a dry race into stints, best first. */
export function plans(c: Conditions, start: Compound | null = null): { stints: Stint[]; time: number }[] {
  const dry: Compound[] = ["SOFT", "MEDIUM", "HARD"], N = c.laps, sums = new Map<Compound, number[]>(), out: { stints: Stint[]; time: number }[] = [];
  for (const t of dry) { const s = [0]; for (let k = 1; k <= N; k++) s.push(s[k - 1] + cost(t, 1, c, k - 1)); sums.set(t, s); }
  const first = start && dry.includes(start) ? [start] : dry, need = c.rule, step = Math.max(1, Math.round(N / 26));
  const add = (stints: Stint[]) => {
    if (need && new Set(stints.map((s) => s.tyre)).size < 2) return;
    out.push({ stints, time: stints.reduce((t, s) => t + sums.get(s.tyre)![s.laps], 0) + (stints.length - 1) * c.loss });
  };
  for (const a of first) {
    add([{ tyre: a, laps: N }]);
    for (const b of dry) {
      let best: Stint[] | null = null, least = Infinity;
      for (let k = 1; k < N; k++) { const t = sums.get(a)![k] + sums.get(b)![N - k]; if (t < least) { least = t; best = [{ tyre: a, laps: k }, { tyre: b, laps: N - k }]; } }
      if (best) add(best);
      if (N >= 8) for (const d of dry) {
        best = null; least = Infinity;
        for (let k = 1; k < N - 1; k += step) for (let l = 1; l < N - k; l += step) { const t = sums.get(a)![k] + sums.get(b)![l] + sums.get(d)![N - k - l]; if (t < least) { least = t; best = [{ tyre: a, laps: k }, { tyre: b, laps: l }, { tyre: d, laps: N - k - l }]; } }
        if (best) add(best);
      }
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

/** Best tyre for the water on the racing line now and in the near future, and what it gains on a lap against the set on the car, s. */
export function suits(now: Compound, wear: number, water: number, lap: number, laps: number, c: Conditions): { tyre: Compound; gain: number } {
  const share = (t: Compound, w: number) => RUBBER[t].grip * waterGrip(RUBBER[t], water, 58) * wearGrip(w), have = share(now, wear);
  let tyre = now, most = have;
  for (const t of ["INTERMEDIATE", "WET"] as const) if (share(t, 0) > most) { most = share(t, 0); tyre = t; }
  if (water < 0.1) { const d = laps < 1 ? "SOFT" : (["SOFT", "MEDIUM", "HARD"] as const).map((t) => ({ t, k: cost(t, laps, c) })).sort((a, b) => a.k - b.k)[0].t; if (share(d, 0) > most * (tyre === now ? 1 : 1.01)) { most = share(d, 0); tyre = d; } }
  return { tyre, gain: (most / have - 1) * WORTH * (have < 0.75 ? 1.5 : 1) * lap };
}
