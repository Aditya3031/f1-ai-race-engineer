/** What the picture needs of a car, kept for the last two ticks so frames in between can be drawn smoothly. */
import { emptySample } from "@/lib/replay/data";
import type { CarState } from "@/lib/replay/motion";
import type { ReplayDriver } from "@/lib/replay/types";
import { CG, ORIGIN, STORE, TICK, type Car } from "./car";
import { quatOf, spun } from "./rigid";

const HALF_BASE = 1.8, HALF_TRACK = 0.81;
/** stiffness of the tyre alone, N/m */
const TYRE = 2.9e5;

export class Pose {
  x = 0; y = 0; z = 0; yaw = 0; yr = 0; grade = 0; bank = 0; heave = 0; pitch = 0; roll = 0; steer = 0;
  vx = 0; vy = 0; ax = 0; ay = 0; rpm = 0; throttle = 0; scrape = 0;
  readonly lift = new Float64Array(4);
  readonly turn = new Float64Array(4);
  readonly slip = new Float64Array(4);
  /** how fast each wheel turns, rad/s, and how far its tyre is pressed flat, m */
  readonly whirl = new Float64Array(4);
  readonly press = new Float64Array(4);
  /** the worst flat place on its tyres, 0..1 */
  thump = 0;
  /** off its wheels: how it lies in the air */
  loose = false;
  readonly q = [0, 0, 0, 1];

  /** `span`: seconds since the pose before; negative while the clock runs backwards */
  take(c: Car, before: Pose, span = TICK) {
    const g = c.zg, front = (g[0] + g[1]) / 2, rear = (g[2] + g[3]) / 2, left = (g[0] + g[2]) / 2, right = (g[1] + g[3]) / 2, mean = (front + rear) / 2;
    this.x = c.px; this.y = c.py; this.z = mean; this.yaw = c.yaw; this.yr = c.yr;
    this.grade = Math.atan2(front - rear, 2 * HALF_BASE);
    this.bank = Math.atan2(left - right, 2 * HALF_TRACK);
    for (let i = 0; i < 4; i++) {
      this.lift[i] = g[i] - mean - (i < 2 ? 1 : -1) * ((front - rear) / 2) - (i % 2 ? -1 : 1) * ((left - right) / 2);
      this.turn[i] = before.turn[i] + c.w[i] * span;
      this.slip[i] = c.slip[i];
      this.whirl[i] = c.w[i];
      this.press[i] = Math.min(0.034, c.bears(i) / TYRE);
      this.thump = Math.max(i ? this.thump : 0, c.spot[i]);
      // a wheel without load hangs from the car instead of staying on the road
      this.lift[i] += Math.max(0, -c.rides(i));
    }
    this.heave = c.z + ORIGIN * c.pitch - mean;
    this.pitch = c.pitch - this.grade;
    this.roll = c.roll - this.bank;
    const r = c.thrown;
    this.loose = !!r;
    if (r) {
      spun(r.q, ORIGIN, 0, -CG, AT);
      this.x = r.x + AT[0]; this.y = r.y + AT[1]; this.z = r.z + AT[2];
      this.grade = this.bank = this.heave = this.pitch = this.roll = 0;
      for (let i = 0; i < 4; i++) { this.q[i] = r.q[i]; this.lift[i] = this.press[i] = 0; }
    }
    this.steer = c.steer;
    this.vx = c.vx; this.vy = c.vy; this.ax = c.accX; this.ay = c.accY;
    this.rpm = c.rpm; this.throttle = c.gas; this.scrape = c.scrape;
  }
}

const AT = [0, 0, 0];
const mix = (a: number, b: number, f: number) => a + (b - a) * f;
/** the same between two moments further apart, along the way the car was going at either end */
const bow = (a: number, va: number, b: number, vb: number, f: number) => { const g = 1 - f; return a * (1 + 2 * f) * g * g + va * f * g * g + b * f * f * (3 - 2 * f) - vb * f * f * g; };

/** A car the scene can draw but nobody drives yet. */
export const blank = (number: number, d: ReplayDriver | null): CarState => ({
  ...emptySample(), number, d, shown: false, px: 0, py: 0, pz: 0, heading: 0, grade: 0, pitch: 0, roll: 0, steer: 0, heave: 0,
  s: 0, progress: 0, i: 0, lat: 0, shift: 0, inPit: false, pitW: 0, stopped: false, accel: 0, latAccel: 0, aheadM: Infinity,
});

export class Rig {
  private a = new Pose();
  private b = new Pose();
  readonly state: CarState;
  private struck = 0;
  private span = TICK;
  /** what is left of a correction from the server: the car glides to its new place instead of jumping */
  private ox = 0; private oy = 0; private oa = 0;

  constructor(state: CarState) {
    this.state = state;
    state.lift = new Float32Array(4);
    state.turn = new Float32Array(4);
    state.slip = new Float32Array(4);
    state.whirl = new Float32Array(4);
    state.press = new Float32Array(4);
    state.under = new Uint8Array(4);
  }

  /** after every tick; `span`: seconds since the last call, negative while the clock runs backwards */
  take(c: Car, span = TICK) {
    const t = this.a, o = this.state;
    this.a = this.b;
    this.b = t;
    this.span = span;
    t.take(c, this.a, span);
    if (this.ox || this.oy || this.oa) {
      this.ox *= 0.88; this.oy *= 0.88; this.oa *= 0.88;
      if (Math.abs(this.ox) + Math.abs(this.oy) + Math.abs(this.oa) < 1e-4) this.ox = this.oy = this.oa = 0;
      t.x += this.ox; t.y += this.oy; t.yaw += this.oa;
    }
    if (c.hit > this.struck && span > 0) { o.knock = c.hit; o.knockX = c.hitX; o.knockY = c.hitY; }
    this.struck = c.hit;
  }
  /** after being put somewhere else, so it does not fly there */
  jump(c: Car) { this.ox = this.oy = this.oa = 0; this.span = TICK; this.struck = c.hit; this.b.take(c, this.b); this.a.take(c, this.b); }
  /** The car has been moved by so much the other way; more than a few metres are shown as what they are. */
  shift(x: number, y: number, yaw: number) { if (Math.hypot(x, y) > 6) { this.ox = this.oy = this.oa = 0; return; } this.ox += x; this.oy += y; this.oa += yaw; }

  /** f: 0 the tick before last .. 1 the last one */
  draw(c: Car, f: number) {
    const { a, b, state: o, span: h } = this, long = Math.abs(h) > 1.5 * TICK, turn = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
    if (Math.hypot(b.x - a.x, b.y - a.y) > 8 + (long ? 1.5 * Math.abs(h) * Math.max(Math.hypot(a.vx, a.vy), Math.hypot(b.vx, b.vy)) : 0)) f = 1;
    o.x = o.px = long ? bow(a.x, a.vx * h, b.x, b.vx * h, f) : mix(a.x, b.x, f);
    o.y = o.py = long ? bow(a.y, a.vy * h, b.y, b.vy * h, f) : mix(a.y, b.y, f);
    o.pz = mix(a.z, b.z, f);
    o.heading = a.yaw + (long ? bow(0, a.yr * h, turn, b.yr * h, f) : turn * f);
    o.grade = mix(a.grade, b.grade, f);
    o.bank = mix(a.bank, b.bank, f);
    o.heave = mix(a.heave, b.heave, f);
    o.pitch = mix(a.pitch, b.pitch, f);
    o.roll = mix(a.roll, b.roll, f);
    o.steer = mix(a.steer, b.steer, f);
    o.vx = mix(a.vx, b.vx, f);
    o.vy = mix(a.vy, b.vy, f);
    o.accel = mix(a.ax, b.ax, f);
    o.latAccel = mix(a.ay, b.ay, f);
    o.rpm = mix(a.rpm, b.rpm, f);
    o.throttle = mix(a.throttle, b.throttle, f) * 100;
    for (let i = 0; i < 4; i++) {
      o.lift![i] = mix(a.lift[i], b.lift[i], f);
      o.turn![i] = mix(a.turn[i], b.turn[i], f) % (Math.PI * 2);
      o.slip![i] = b.slip[i];
      o.whirl![i] = mix(a.whirl[i], b.whirl[i], f);
      o.press![i] = mix(a.press[i], b.press[i], f);
      o.thump = b.thump;
      o.under![i] = c.on[i].kind;
    }
    o.scrape = b.scrape;
    o.harm = c;
    o.quat = null;
    if (a.loose || b.loose) {
      const p = a.loose ? a.q : quatOf(a.yaw, a.grade + a.pitch, a.bank + a.roll), q = b.loose ? b.q : quatOf(b.yaw, b.grade + b.pitch, b.bank + b.roll), s = p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3] < 0 ? -1 : 1;
      const m = [0, 1, 2, 3].map((i) => mix(p[i] * s, q[i], f)), l = 1 / Math.hypot(...m);
      // the scene's axes: x, up, south
      o.quat = [m[0] * l, m[2] * l, -m[1] * l, m[3] * l];
      o.pz = mix(a.z + a.heave, b.z + b.heave, f) - o.heave;
    }
    o.speed = Math.hypot(o.vx, o.vy) * 3.6;
    o.gear = c.gear;
    o.charge = c.ers / STORE;
    o.boost = c.boost;
    o.brake = c.stop > 0.04;
    o.drs = c.flap > 0.5;
    o.s = c.mid.s;
    o.i = c.mid.i;
    o.lat = c.mid.lat;
    o.inPit = c.mid.p >= 0 && c.mid.beyond > 0;
    o.stopped = o.speed < 3;
    o.ok = o.shown = true;
  }
}

