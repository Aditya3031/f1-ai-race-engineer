/**
 * A computer driver. It sits in the same car as everybody else and only has the same
 * controls: it looks along the road, decides on a path and a speed, and steers, brakes
 * and accelerates to follow them. Nobody runs on rails.
 */
import { G, idle, Limits, MU, R, TICK, type Assists, type Car, type Controls } from "./car";
import type { Track } from "./track";

const BRAKE = 19500, POWER = 625e3;
export const HELP: Assists = { tc: 2, abs: 2, auto: true, stability: 0.5, steering: 1 };

export interface Skill {
  /** share of the car's grip used, about 0.9 .. 1 */
  pace: number;
  /** 0 steady .. 1 erratic */
  error: number;
  /** 0 patient .. 1 dives in */
  attack: number;
}

/** Furthest look ahead, in steps of two stations. */
const AHEAD = 96, SKIP = 2;

/** Braking left while a share of the grip is turning the car: the driver feeds one into the other and keeps some in hand. */
const trail = (top: number, use: number) => 0.95 * top * Math.sqrt(1 - use * use) * (1 - 0.5 * use);

/** Speed all round the lap for a car driven at `share` of its grip, and the time that takes, s. */
export function profile(track: Track, car: Car, share = 1, grip = car.gripNow()) {
  const { line, n } = track, can = new Limits().set(car, share * grip), v2 = new Float64Array(n), m = car.mass;
  for (let i = 0; i < n; i++) v2[i] = can.corner(Math.abs(line.k[i]), line.dip[i]);
  const left = (i: number, v: number) => { const top = can.hold(v, line.dip[i]), use = Math.min(1, (v * Math.abs(line.k[i])) / top); return trail(top, use); };
  for (let q = 2 * n; q > 0; q--) { const j = q % n, i = (q - 1) % n; v2[i] = Math.min(v2[i], v2[j] + 2 * line.ds[i] * (Math.min(58, 0.94 * left(j, v2[j])) + can.cd * v2[j] + G * line.grade[i])); }
  for (let q = 0; q < 2 * n; q++) { const i = q % n, j = (q + 1) % n, v = Math.sqrt(v2[i]); v2[j] = Math.min(v2[j], v2[i] + 2 * line.ds[i] * (Math.min(0.62 * left(i, v2[i]), POWER / m / Math.max(8, v)) - can.cd * v2[i] - 0.15 - G * line.grade[i])); }
  const v = new Float32Array(n);
  let time = 0;
  for (let i = 0; i < n; i++) { v[i] = Math.sqrt(v2[i]); time += line.ds[i] / v[i]; }
  return { v, time };
}

export class Driver {
  readonly out: Controls = idle();
  /** metres beside the racing line it wants to be, and is steering for now */
  goal = 0;
  off = 0;
  private rate = 0;
  /** speed allowed at each step ahead, m/s */
  readonly plan = new Float32Array(AHEAD);
  /** never faster than this (behind another car, safety car, pit lane), m/s */
  cap = Infinity;
  private mood = 0;
  readonly can = new Limits();

  constructor(readonly track: Track, public skill: Skill, private seed: number) {}

  private rand() { this.seed = (this.seed * 48271) % 2147483647; return this.seed / 2147483647; }

  /** Speed profile for the road ahead: how fast each piece can be taken, worked back from the slowest. */
  look(car: Car, share: number) {
    const { line, n } = this.track, i0 = car.mid.i, can = this.can.set(car, share * car.gripNow());
    let v2 = 14400;
    for (let j = AHEAD - 1; j >= 0; j--) {
      const i = (i0 + j * SKIP) % n, bend = 1 - this.off * line.k[i], k = Math.abs(line.k[i] / bend), dip = line.dip[i], ds = line.ds[i] * SKIP * bend;
      // braking into a corner uses what turning leaves over, and never quite all of it
      const top = can.hold(v2, dip), use = Math.min(1, (v2 * k) / top), long = trail(top, use);
      const brake = Math.min(long * 0.94, 58) + can.cd * v2 + G * line.grade[i];
      v2 = Math.min(v2 + 2 * Math.max(2, brake) * ds, can.corner(k, dip));
      this.plan[j] = Math.sqrt(v2);
    }
    return this.plan;
  }

  drive(car: Car): Controls {
    const { track, out } = this, { line, step, n } = track, t = car.mid, v = car.speed, u = car.u;
    // glide to the wanted offset without jerks
    const slew = 1.2 + Math.min(4.5, v * 0.075), want = Math.max(-slew, Math.min(slew, (this.goal - this.off) * 1.6));
    this.rate += Math.max(-7 * TICK, Math.min(7 * TICK, want - this.rate));
    this.off += this.rate * TICK;

    if (Math.abs((this.mood += (this.rand() - 0.5) * 0.02)) > 1) this.mood = Math.sign(this.mood);
    const share = this.skill.pace * (1 - 0.02 * this.skill.error * (1 + this.mood));
    const plan = this.look(car, share);

    // --- steering: follow the path, correcting position and drift
    const p = track.c.centre, vt = car.vx * p.tx[t.i] + car.vy * p.ty[t.i], vn = -car.vx * p.ty[t.i] + car.vy * p.tx[t.i], ds = vt / Math.max(0.4, 1 - t.lat * p.k[t.i]);
    const at = (s: number) => { const f = track.wrap(s) / step, a = Math.floor(f) % n, b = (a + 1) % n; return [a, b, f - Math.floor(f)] as const; };
    const [a, b, f] = at(t.s), lat = line.lat[a] + (line.lat[b] - line.lat[a]) * f + this.off, slope = (line.lat[b] - line.lat[a]) / step;
    const e = lat - t.lat, de = slope * ds + this.rate - vn;
    const [c0, c1, cf] = at(t.s + Math.max(2, ds * 0.085)), k0 = line.k[c0] + (line.k[c1] - line.k[c0]) * cf, k = k0 / (1 - this.off * k0);
    const far = Math.min(1, 4 / Math.max(1, Math.abs(e)));
    const side = v * v * k + 7.5 * e * far + 4.6 * de;
    // turn the wanted sideways push into a slip angle of the front tyres
    const front = MU * car.gripNow() * Math.max(200, (car.load[0] + car.load[1]) / 2) * 0.96, need = Math.min(0.985, Math.abs(side * car.mass * 0.455 * 0.5) / front);
    const slip = Math.tan(Math.asin(need) / 1.45) / Math.tan(Math.PI / 2.9);
    if (v < 9) {
      // at walking pace aim at a point on the path instead
      const q = track.place(t.s + 9, line.lat[at(t.s + 9)[0]] + this.off), dx = q.x - car.x, dy = q.y - car.y, al = -dx * Math.sin(car.yaw) + dy * Math.cos(car.yaw);
      const ang = Math.atan((2 * 3.6 * al) / (dx * dx + dy * dy)), low = Math.max(-1, Math.min(1, ang / 0.36)), w = Math.max(0, (v - 6) / 3);
      out.steer = low * (1 - w) + Math.sign(side) * slip * w;
    } else out.steer = Math.max(-1, Math.min(1, Math.sign(side) * slip));

    // --- speed
    const pace = Math.max(0.4, ds / Math.max(1, vt)), x = Math.max(0, Math.min(AHEAD - 3, (ds * 0.06) / (step * SKIP))), j = Math.floor(x), now = Math.min(this.cap, plan[j] + (plan[j + 1] - plan[j]) * (x - j)), next = Math.min(this.cap, plan[j + 2]);
    const drag = this.can.cd * v * v, dec = ((now * now - next * next) / (4 * step * SKIP)) * pace, over = u - now;
    out.brake = 0;
    out.throttle = 0;
    if (over > 0.25 || (dec > drag + 3 && over > -0.8)) out.brake = Math.max(0, Math.min(1, ((dec - drag + over * 7) * car.mass * R) / BRAKE));
    else out.throttle = Math.max(0, Math.min(1, 0.35 - over * 0.6));
    // running wide with the front tyres already doing all they can: only less speed helps
    const wide = need > 0.98 && e * side > 0 ? Math.abs(e) - 0.35 : 0;
    if (wide > 0 && v > 12) { out.throttle *= Math.max(0, 1 - wide * 0.7); if (wide > 1.5) out.brake = Math.max(out.brake, Math.min(0.3, (wide - 1.5) * 0.12)); }
    return out;
  }
}
