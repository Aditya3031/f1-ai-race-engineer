/**
 * Where every car is, and how it sits, at race time t.
 *
 * recorded       position along the track, speed, throttle, brake, gear, rpm, DRS
 * reconstructed  smooth path and heading between position samples (backend fusion)
 * illustrative   sideways placement next to another car, on the grid and in the
 *                pit box (F1's feed snaps every car to one line, so where a car sat
 *                across the road was never published), and body pitch / roll / steer
 *
 * `illustrate = false` switches the sideways placement off and shows raw positions.
 */
import type { CircuitModel, LinePoint } from "./circuit";
import { smoothstep } from "./circuit";
import { emptySample, type CarSample, type ReplayData } from "./data";
import { pitAt, retiredAt } from "./timing";
import type { ReplayDriver } from "./types";

/** State of the parts of a car, 1 = whole; `lost` has a bit for each that is gone, `bend` how far a wheel points aside. */
export interface Harm { lost: number; wingL: number; wingR: number; nose: number; tail: number; body: number; power: number; bend: ArrayLike<number>; flat: ArrayLike<number>; /** its driver has given up */ dead?: boolean }

export interface CarState extends CarSample {
  number: number;
  d: ReplayDriver | null; // null: safety car
  shown: boolean;
  /** position drawn, circuit metres */
  px: number;
  py: number;
  pz: number;
  heading: number;
  /** slope of the road under the car, radians, + = uphill */
  grade: number;
  pitch: number;
  roll: number;
  steer: number;
  heave: number;
  /** metres round the lap, and laps + s for ordering */
  s: number;
  progress: number;
  i: number;
  lat: number;
  /** illustrative sideways shift included in px/py */
  shift: number;
  inPit: boolean;
  /** 0 on the road .. 1 in the pit lane */
  pitW: number;
  stopped: boolean;
  accel: number;
  latAccel: number;
  /** metres to the next car ahead on the road */
  aheadM: number;
  /** shown on the steering wheel where they are known: place in the race, lap, battery 0..1 */
  place?: number;
  lap?: number;
  charge?: number;
  /** pressure of the turbo, 0..1 */
  boost?: number;
  /** only the game knows these: slope across the car, each wheel's height above its plane, and how far each has turned */
  bank?: number;
  lift?: Float32Array;
  turn?: Float32Array;
  /** how fast each wheel turns, rad/s, and how far the load on it presses its tyre flat, m */
  whirl?: Float32Array;
  press?: Float32Array;
  /** how hard a tyre with a flat place thumps, 0..1 */
  thump?: number;
  /** slip of each tyre against its best (it slides beyond 1), what each wheel stands on (see lib/game/track), the floor touching the road 0..1 */
  slip?: Float32Array;
  under?: Uint8Array;
  scrape?: number;
  /** off its wheels: how it lies in the air, in the scene's axes */
  quat?: number[] | null;
  /** what is broken: see lib/game/damage */
  harm?: Harm;
  /** a knock in this picture: how hard, m/s, and where on the car */
  knock?: number;
  knockX?: number;
  knockY?: number;
  /** in the pits: wheels that are off the car, a bit for each, and those already changed with the number of their compound */
  bare?: number;
  fresh?: [number, number] | null;
  /** its crew is at work on it */
  served?: boolean;
}

const G = 9.81;

export class Motion {
  readonly cars: CarState[];
  readonly byNumber = new Map<number, CarState>();
  illustrate = true;
  private centreHint = new Map<number, number>();
  private a = emptySample();
  private b = emptySample();
  private p: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
  private q: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
  private order: CarState[] = [];
  private lastT = NaN;

  constructor(private data: ReplayData, private c: CircuitModel, private grid: { poleSide: 1 | -1 }) {
    const mk = (number: number, d: ReplayDriver | null): CarState => ({
      ...emptySample(), number, d, shown: false, px: 0, py: 0, pz: 0, heading: 0, grade: 0, pitch: 0, roll: 0, steer: 0, heave: 0,
      s: 0, progress: 0, i: 0, lat: 0, shift: 0, inPit: false, pitW: 0, stopped: false, accel: 0, latAccel: 0, aheadM: Infinity,
    });
    this.cars = data.manifest.drivers.map((d) => mk(d.number, d));
    this.cars.push(mk(241, null));
    for (const c2 of this.cars) this.byNumber.set(c2.number, c2);
  }

  update(t: number) {
    const { c, data } = this;
    const jumped = !(Math.abs(t - this.lastT) < 2);
    this.lastT = t;
    this.order.length = 0;
    for (const car of this.cars) {
      data.sample(car.number, t, car);
      car.shown = car.ok;
      if (!car.ok) continue;
      if (jumped) this.centreHint.delete(car.number);
      const p = c.centre.project(car.x, car.y, this.p, this.centreHint.get(car.number) ?? -1);
      this.centreHint.set(car.number, p.i);
      car.i = p.i;
      car.s = p.s;
      car.lat = p.lat;
      const v = Math.hypot(car.vx, car.vy);
      car.stopped = v < 0.8;

      // pit lane or road?
      const half = p.lat > 0 ? c.left[p.i] : c.right[p.i];
      let pitW = 0, pitH = 0, pz = 0;
      if (c.pit) {
        const q = c.pit.project(car.x, car.y, this.q);
        const offRoad = Math.abs(p.lat) - half;
        if (q.dist < 9) {
          pitW = smoothstep(-0.8, 3.5, offRoad) * (1 - smoothstep(6, 9, q.dist));
          pitH = Math.atan2(c.pit.ty[q.i], c.pit.tx[q.i]);
          pz = c.pit.lerp(c.pit.z, q.s);
        }
      }
      car.pitW = pitW;
      car.inPit = pitW > 0.5;
      const roadZ = p.dist < 60 ? c.centre.lerp(c.centre.z, p.s) : c.ground(car.x, car.y);
      car.pz = roadZ * (1 - pitW) + (pitW ? pz * pitW : 0) + 0.02;

      // heading: the way it moves; when almost still, the way the road runs
      const road = Math.atan2(c.centre.ty[p.i], c.centre.tx[p.i]), track = pitW ? road + wrap(pitH - road) * pitW : road;
      const w = smoothstep(1.5, 7, v) * (1 - 0.85 * pitW * (1 - smoothstep(16, 26, v)));
      const move = Math.atan2(car.vy, car.vx);
      const base = Math.abs(wrap(move - track)) > 2 && v < 7 ? track : move;
      car.heading = track + wrap(base - track) * w;
      const ds = 6;
      car.grade = pitW > 0.5 ? 0 : Math.atan2(c.centre.lerp(c.centre.z, p.s + ds) - c.centre.lerp(c.centre.z, p.s - ds), 2 * ds) * Math.cos(car.heading - track);

      // forces, from the recorded speed trace and the line's curvature
      const s0 = data.sample(car.number, t - 0.3, this.a), v0 = s0.ok ? s0.speed / 3.6 : v;
      const s1 = data.sample(car.number, t + 0.3, this.b), v1 = s1.ok ? s1.speed / 3.6 : v;
      car.accel = Math.max(-55, Math.min(18, (v1 - v0) / 0.6));
      const li = c.line.nearest(car.x, car.y, 24);
      const k = pitW > 0.5 || li < 0 ? 0 : c.line.k[li];
      car.latAccel = Math.max(-55, Math.min(55, v * v * k));
      car.steer = Math.atan(3.6 * k) * 1.15 * smoothstep(1, 8, v) - (car.latAccel / G) * 0.002;
      const vib = smoothstep(20, 85, v);
      car.pitch = (car.accel / G) * 0.0021;
      car.roll = (car.latAccel / G) * 0.0016;
      car.heave = -0.012 * vib + (Math.sin(t * 61 + car.number) * 0.0011 + Math.sin(t * 97 + car.number * 2.1) * 0.0008) * vib;

      car.shift = 0;
      car.aheadM = Infinity;
      if (pitW < 1 && p.dist < 40) this.order.push(car);
      const out = car.d ? t - retiredAt(car.d) : -1;
      if (out > 20 && (car.inPit || out > 260) && v < 2) car.shown = false;
      if (!car.d) car.shown = this.safetyCarOut(t) && (v > 3 || !car.inPit);
    }
    this.neighbours(t);
    this.place(t);
  }

  private safetyCarOut(t: number) {
    const st = this.data.manifest.status;
    for (let i = 0; i < st.length; i++) {
      if (st[i][1] !== "SC") continue;
      const end = st[i + 1]?.[0] ?? Infinity;
      if (t >= st[i][0] && t < end + 40) return true;
    }
    return false;
  }

  private neighbours(t: number) {
    const o = this.order, L = this.c.centre.length;
    for (const a of o) {
      if (!a.shown) continue;
      for (const b of o) {
        if (a === b || !b.shown) continue;
        const gap = ((((b.s - a.s) % L) + L * 1.5) % L) - L / 2; // + = b ahead
        if (gap > 0 && gap < a.aheadM) a.aheadM = gap;
        if (!this.illustrate) continue;
        // straight-line distance: track distance skips when a car cuts the inside of a hairpin
        const d = Math.abs(gap) < 40 ? Math.hypot(a.x - b.x, a.y - b.y) : Math.abs(gap);
        if (d < 15) a.shift += (a.number < b.number ? 1 : -1) * 1.15 * (1 - smoothstep(5.8, 15, d)) * loose(a) * loose(b);
      }
      void t;
    }
  }

  private place(t: number) {
    const c = this.c.centre;
    for (const car of this.cars) {
      car.px = car.x;
      car.py = car.y;
      if (!car.shown || !this.illustrate) continue;
      const v = Math.hypot(car.vx, car.vy);
      if (car.inPit) {
        // Stopping at the box means pulling over towards the garages.
        if (!this.c.pit || !car.d) continue;
        const pit = pitAt(car.d, t);
        if (!pit || (pit.lane_s ?? 0) > 60) continue; // under a red flag they queue in the lane
        const q = this.c.pit.project(car.x, car.y, this.q);
        const side = this.garageSide;
        const since = t - pit.t, left = (pit.lane_s ?? 25) - since;
        car.shift = side * 3.4 * (1 - smoothstep(3, 13, v)) * smoothstep(0, 5, since) * smoothstep(0, 5, left);
        car.px -= this.c.pit.ty[q.i] * car.shift;
        car.py += this.c.pit.tx[q.i] * car.shift;
        continue;
      }
      const i = car.i;
      let lat = car.lat + car.shift;
      const maxL = this.c.left[i] - 1.15, maxR = this.c.right[i] - 1.15;
      // stay on the tarmac, but never pull back a car the feed itself puts beyond the edge
      lat = Math.min(Math.max(maxL, car.lat), Math.max(Math.min(-maxR, car.lat), lat));
      if (car.d?.grid && t < 14) {
        const slot = (car.d.grid % 2 ? 1 : -1) * this.grid.poleSide * 3.2;
        const g = t < 0 ? 1 - smoothstep(3, 42, v) : 1 - smoothstep(3, 13, t);
        lat += (slot - lat) * g;
      } else if (car.stopped && t > 20) {
        // A car that has parked would otherwise stand on the racing line.
        const side = this.c.left[i] - car.lat < this.c.right[i] + car.lat ? 1 : -1;
        const edge = side > 0 ? this.c.left[i] : this.c.right[i];
        lat += (side * (edge + 2.2) - lat) * (1 - smoothstep(0.1, 0.8, v));
      }
      car.shift = lat - car.lat;
      car.px -= c.ty[i] * car.shift;
      car.py += c.tx[i] * car.shift;
    }
  }

  private side: number | null = null;
  /** Which side of the pit lane the mapped pit building stands on (+1 left). */
  get garageSide(): number {
    if (this.side !== null) return this.side;
    const pit = this.c.pit;
    let vote = 0;
    if (pit) {
      const b = this.c.file.buildings.find((x) => x.k === "pit");
      if (b) for (let i = 0; i < b.p.length; i += 2) {
        const q = pit.project(b.p[i] / 10, b.p[i + 1] / 10, this.q);
        if (q.dist < 40) vote += Math.sign(q.lat);
      }
      if (!vote) {
        const m = pit.n >> 1;
        const r = this.c.centre.project(pit.x[m], pit.y[m], this.q);
        vote = Math.sign(r.lat) || 1;
      }
    }
    return (this.side = vote >= 0 ? 1 : -1);
  }
}

/** Cars that are nearly stopped or turning into the pits take no part in side-by-side placement. */
const loose = (c: CarState) => smoothstep(0.8, 6, Math.hypot(c.vx, c.vy)) * (1 - c.pitW);

export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
