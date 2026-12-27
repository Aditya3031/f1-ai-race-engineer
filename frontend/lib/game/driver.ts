/**
 * A computer driver. It sits in the same car as everybody else and only has the same
 * controls: it looks along the road, decides on a path and a speed, and steers, brakes
 * and accelerates to follow them. Nobody runs on rails.
 */
import { G, idle, Limits, MU, R, TICK, type Assists, type Car, type Controls } from "./car";
import type { Track } from "./track";

const BRAKE = 19500, POWER = 625e3;
export const HELP: Assists = { tc: 2, abs: 2, auto: true, stability: 0.5, steering: 1, lean: 0, slow: 0 };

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
  /** Current car being passed, kept until there is room to merge back. */
  private passing = -1;
  private passSide = 0;
  readonly can = new Limits();

  constructor(readonly track: Track, public skill: Skill, private seed: number) {}

  private rand() { this.seed = (this.seed * 48271) % 2147483647; return this.seed / 2147483647; }

  /** Pick a safe side around a slower car ahead. `goal` is a lateral offset from the racing line. */
  traffic(car: Car, others: readonly { id: number; car: Car }[]) {
    const { track, skill } = this, t = car.mid;
    const reach = 18 + 24 * skill.attack;
    let target: { id: number; car: Car; gap: number } | null = null;
    // Keep the lane while alongside and until the passed car is safely behind.
    const previous = others.find((other) => other.id === this.passing);
    if (previous) {
      const gap = track.wrap(previous.car.mid.s - t.s), behind = track.length - gap;
      if ((gap <= reach && Math.abs(previous.car.mid.lat - t.lat) <= 6) || behind < 10) target = { ...previous, gap };
    }
    if (!target) for (const other of others) {
      if (other.car === car) continue;
      const gap = track.wrap(other.car.mid.s - t.s);
      if (gap < 4 || gap > reach || car.u < other.car.u + 0.35 || Math.abs(other.car.mid.lat - t.lat) > 5.5) continue;
      if (!target || gap < target.gap) target = { ...other, gap };
    }
    if (!target) {
      this.passing = -1;
      this.passSide = 0;
      this.goal = 0;
      return;
    }

    const oi = target.car.mid.i, line = track.line.lat[oi];
    const leftEdge = track.c.left[oi] - 1.35, rightEdge = -track.c.right[oi] + 1.35;
    let leftRoom = leftEdge - target.car.mid.lat, rightRoom = target.car.mid.lat - rightEdge;
    // Don't pick a gap already occupied by a nearby car, even if the track edge is clear.
    for (const other of others) {
      if (other.id === target.id || other.car === car) continue;
      const gap = track.wrap(other.car.mid.s - t.s), near = gap < 11 || track.length - gap < 8;
      if (!near || Math.abs(other.car.mid.lat - target.car.mid.lat) > 2.35) continue;
      if (other.car.mid.lat > target.car.mid.lat) leftRoom = Math.min(leftRoom, 1.9);
      else rightRoom = Math.min(rightRoom, 1.9);
    }
    // Keep a car's chosen side while approaching so it doesn't weave when the clearances are close.
    if (this.passing !== target.id || !this.passSide || (this.passSide > 0 ? leftRoom : rightRoom) < 2.15) {
      this.passing = target.id;
      this.passSide = leftRoom > rightRoom ? 1 : -1;
    }
    const room = this.passSide > 0 ? leftRoom : rightRoom;
    if (room < 2.15) { this.goal = 0; return; }
    const gapToSide = Math.min(room, 2.2 + skill.attack * 0.25);
    const wanted = target.car.mid.lat + this.passSide * gapToSide;
    this.goal = Math.max(rightEdge - line, Math.min(leftEdge - line, wanted - line));
  }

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
    const { out } = this, v = car.speed;
    // glide to the wanted offset without jerks
    const slew = 1.2 + Math.min(4.5, v * 0.075), want = Math.max(-slew, Math.min(slew, (this.goal - this.off) * 1.6));
    this.rate += Math.max(-7 * TICK, Math.min(7 * TICK, want - this.rate));
    this.off += this.rate * TICK;

    if (Math.abs((this.mood += (this.rand() - 0.5) * 0.02)) > 1) this.mood = Math.sign(this.mood);
    this.look(car, this.skill.pace * (1 - 0.02 * this.skill.error * (1 + this.mood)));
    out.steer = this.follow(car);
    if (v < 9) {
      // at walking pace aim at a point on the path instead
      const { track } = this, s = track.wrap(car.mid.s + 9), q = track.place(s, track.line.lat[track.at(s)] + this.off), dx = q.x - car.x, dy = q.y - car.y, al = -dx * Math.sin(car.yaw) + dy * Math.cos(car.yaw);
      const low = Math.max(-1, Math.min(1, Math.atan((2 * 3.6 * al) / (dx * dx + dy * dy)) / 0.36)), w = Math.max(0, (v - 6) / 3);
      out.steer = low * (1 - w) + out.steer * w;
    }
    this.pace(car, out, 1);
    // running wide with the front tyres already doing all they can: only less speed helps
    if (this.wide > 0 && v > 12) { out.throttle *= Math.max(0, 1 - this.wide * 0.7); if (this.wide > 1.5) out.brake = Math.max(out.brake, Math.min(0.3, (this.wide - 1.5) * 0.12)); }
    return out;
  }

  /** metres off the path while the front tyres have nothing left to give */
  private wide = 0;

  /** Steering that keeps the car on its path, as a share of the front tyres' cornering force, + = left. */
  private follow(car: Car) {
    const { track } = this, { line, step, n } = track, t = car.mid, v = car.speed, p = track.c.centre;
    const vt = car.vx * p.tx[t.i] + car.vy * p.ty[t.i], vn = -car.vx * p.ty[t.i] + car.vy * p.tx[t.i], ds = vt / Math.max(0.4, 1 - t.lat * p.k[t.i]);
    const at = (s: number) => { const f = track.wrap(s) / step, a = Math.floor(f) % n, b = (a + 1) % n; return [a, b, f - Math.floor(f)] as const; };
    const [a, b, f] = at(t.s), lat = line.lat[a] + (line.lat[b] - line.lat[a]) * f + this.off, slope = (line.lat[b] - line.lat[a]) / step;
    const e = lat - t.lat, de = slope * ds + this.rate - vn;
    const [c0, c1, cf] = at(t.s + Math.max(2, ds * 0.085)), k0 = line.k[c0] + (line.k[c1] - line.k[c0]) * cf, k = k0 / (1 - this.off * k0);
    const side = v * v * k + 7.5 * e * Math.min(1, 4 / Math.max(1, Math.abs(e))) + 4.6 * de;
    const front = MU * car.gripNow() * Math.max(200, (car.load[0] + car.load[1]) / 2) * 0.96, need = Math.min(0.985, Math.abs(side * car.mass * 0.455 * 0.5) / front);
    this.wide = need > 0.98 && e * side > 0 ? Math.max(0, Math.abs(e) - 0.35) : 0;
    this.drift = vn - slope * ds;
    return Math.sign(side) * need;
  }
  /** speed across the racing line, m/s to the left */
  private drift = 0;

  /** Throttle and brake that keep to the plan, `free` times as fast. */
  private pace(car: Car, out: Controls, free: number) {
    const { track, plan } = this, { step } = track, t = car.mid, p = track.c.centre, v = car.speed, vt = car.vx * p.tx[t.i] + car.vy * p.ty[t.i], ds = vt / Math.max(0.4, 1 - t.lat * p.k[t.i]);
    const share = Math.max(0.4, ds / Math.max(1, vt)), x = Math.max(0, Math.min(AHEAD - 3, (ds * 0.06) / (step * SKIP))), j = Math.floor(x), now = Math.min(this.cap, free * (plan[j] + (plan[j + 1] - plan[j]) * (x - j))), next = Math.min(this.cap, free * plan[j + 2]);
    const drag = this.can.cd * v * v, dec = ((now * now - next * next) / (4 * step * SKIP)) * share, over = car.u - now;
    out.brake = 0;
    out.throttle = 0;
    if (over > 0.25 || (dec > drag + 3 && over > -0.8)) out.brake = Math.max(0, Math.min(1, ((dec - drag + over * 7) * car.mass * R) / BRAKE));
    else out.throttle = Math.max(0, Math.min(1, 0.35 - over * 0.6));
  }

  /**
   * Help for a person at the wheel. The steering leans towards the road's course as long as
   * they do not steer themselves; it accepts the path beside the racing line they choose and
   * drifts back to it slowly. The brakes come on when the car is too fast for the next corner.
   */
  aid(car: Car, c: Controls, a: Assists) {
    const { track } = this, t = car.mid, v = car.speed, own = Math.min(1, Math.abs(c.steer) * 1.6);
    if (a.lean > 0) {
      const p = track.c.centre, along = (car.vx * p.tx[t.i] + car.vy * p.ty[t.i]) / Math.max(1, v), on = ease((v - 7) / 9) * ease((along - 0.75) / 0.2) * ease(1 - (t.beyond - 1) / 5);
      const beside = t.lat - track.line.lat[t.i];
      if (own > 0.1 || on < 0.05) { this.off = beside; this.rate = this.drift * 0.6; }
      else {
        const back = Math.max(-1.3, Math.min(1.3, -this.off * 0.4));
        this.rate += Math.max(-9 * TICK, Math.min(9 * TICK, back - this.rate));
        this.off += this.rate * TICK;
      }
      const lean = this.follow(car), s = c.steer;
      // a key held into a corner turns the wheel as far as the corner needs and somewhat more, not all the way
      const same = s * lean > 0 ? Math.abs(lean) : 0, most = same + (1 - same) * (1 - 0.6 * a.lean * on);
      c.steer = Math.max(-1, Math.min(1, s * most + (1 - own) * a.lean * on * lean));
    }
    if (a.slow > 0 && v > 14 && !c.reverse) {
      this.look(car, 0.985 - 0.055 * a.slow);
      this.pace(car, AID, 1 + 0.07 * (1 - a.slow));
      if (AID.brake > 0.03) { c.brake = Math.max(c.brake, AID.brake); c.throttle = Math.min(c.throttle, 0.1); }
    }
    if (a.tc > 1 && v > 12 && t.beyond < 4 && !c.reverse) {
      const over = (this.runout(car) - 0.8) / 0.28;
      if (over > 0) c.throttle *= Math.max(0, 1 - over);
      if (over > 1 && a.slow > 0) c.brake = Math.max(c.brake, Math.min(0.45, (over - 1) * 0.5 * a.slow));
    }
  }

  /** Share of the cornering grip needed to keep the car from running off the outside of the road; over 1 it cannot be done at this speed. */
  private runout(car: Car) {
    const { track } = this, { step, n } = track, t = car.mid, p = track.c.centre, v = car.speed;
    const vn = -car.vx * p.ty[t.i] + car.vy * p.tx[t.i], ahead = Math.ceil((v * 0.45) / step);
    let k = 0;
    for (let j = 0; j <= ahead; j += 2) { const q = p.k[(t.i + j) % n]; if (Math.abs(q) > Math.abs(k)) k = q; }
    if (Math.abs(k) < 1e-3) return 0;
    // in a left turn the outside is on the right
    const turn = Math.sign(k), out = -turn * vn, room = (turn > 0 ? track.c.right[t.i] : track.c.left[t.i]) + turn * t.lat - 0.7;
    const most = (MU * car.gripNow() * Math.max(200, (car.load[0] + car.load[1]) / 2) * 0.96) / (car.mass * 0.455 * 0.5);
    return (v * v * Math.abs(k) * 0.9 + (out > 0 ? (out * out) / (2 * Math.max(0.4, room)) : -Math.min(8, out * out))) / most;
  }
}
const AID = idle();
const ease = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
