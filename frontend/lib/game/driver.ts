/**
 * A computer driver. It sits in the same car as everybody else and only has the same
 * controls: it looks along the road, decides on a path and a speed, and steers, brakes
 * and accelerates to follow them. Nobody runs on rails.
 */
import { G, idle, Limits, MU, R, TICK, type Assists, type Car, type Controls } from "./car";
import { Craft } from "./racecraft";
import { spot, type Track } from "./track";
import { RUBBER } from "./tyres";

const BRAKE = 19500, POWER = 625e3;
export const HELP: Assists = { tc: 2, abs: 2, auto: true, stability: 0.5, steering: 1, lean: 0, slow: 0 };

export interface Skill {
  /** share of the car's grip used, about 0.9 .. 1 */
  pace: number;
  /** 0 steady .. 1 erratic */
  error: number;
  /** 0 patient .. 1 dives in */
  attack: number;
  /** how firmly a place is defended, how well it goes in the rain, how gently it treats its tyres, 0 .. 1; 0.5 where nothing is said */
  defend?: number;
  wet?: number;
  care?: number;
}

/** grip left unused with nobody near: about half a second to a second a lap */
const SAVE = 0.022;
/** paths are bent no tighter than over this many metres, or seconds of driving; and how often tight places are asked for again */
const SOFT = 14, SOFT_T = 0.5, ASK = 3;
/** fastest move across the road a path is planned with, m/s */
const ACROSS = 5;
/** Furthest look ahead, in steps of two stations. */
const AHEAD = 96, SKIP = 2;

/** Braking left while a share of the grip is turning the car: the driver feeds one into the other and keeps some in hand. */
export const trail = (top: number, use: number) => 0.95 * top * Math.sqrt(1 - use * use) * (1 - 0.5 * use);

/** Speed all round the lap for a car driven at `share` of its grip, and the time that takes, s. */
export function profile(track: Track, car: Car, share = 1, grip = car.gripNow()) {
  const { line, n } = track, can = new Limits().set(car, share * grip), v2 = new Float64Array(n), m = car.mass;
  for (let i = 0; i < n; i++) v2[i] = can.corner(Math.abs(line.k[i]), line.dip[i]);
  const left = (i: number, v: number) => { const top = can.hold(v, line.dip[i]), use = Math.min(1, (v * Math.abs(line.k[i])) / top); return trail(top, use); };
  for (let q = 2 * n; q > 0; q--) { const j = q % n, i = (q - 1) % n; v2[i] = Math.min(v2[i], v2[j] + 2 * line.ds[i] * (Math.min(58, 0.94 * left(j, v2[j])) + can.cd * v2[j] + G * line.grade[i])); }
  /** what corners and braking allow, whatever the engine can do */
  const limit = Float32Array.from(v2, Math.sqrt);
  for (let q = 0; q < 2 * n; q++) { const i = q % n, j = (q + 1) % n, v = Math.sqrt(v2[i]); v2[j] = Math.min(v2[j], v2[i] + 2 * line.ds[i] * (Math.min(0.62 * left(i, v2[i]), POWER / m / Math.max(8, v)) - can.cd * v2[i] - 0.15 - G * line.grade[i])); }
  const v = new Float32Array(n);
  let time = 0;
  for (let i = 0; i < n; i++) { v[i] = Math.sqrt(v2[i]); time += line.ds[i] / v[i]; }
  return { v, limit, time };
}

export class Driver {
  readonly out: Controls = idle();
  /** metres beside the racing line it wants to be, and is steering for now */
  goal = 0;
  off = 0;
  rate = 0;
  /** road to leave free for others at the left and right edge, m; limits from cars alongside, m beside the racing line */
  leaveL = 0;
  leaveR = 0;
  lo = -Infinity;
  hi = Infinity;
  /** somebody is alongside; and the move under way is meant to be quick */
  pressed = false;
  hurry = false;
  /** metres beyond the white line the path may go: a dead car is taken off the road */
  stray = 0;
  /** 0..1: brakes later than usual */
  bold = 0;
  readonly craft = new Craft(this);
  /** metres between the steps of the plan */
  readonly stride: number;
  /** speed allowed at each step ahead, m/s */
  readonly plan = new Float32Array(AHEAD);
  /** never faster than this (behind another car, safety car, pit lane), m/s */
  cap = Infinity;
  /** the way to the pit lane: metres beside the line to keep to, and the speed allowed */
  bound: number | null = null;
  ceiling = Infinity;
  /** yellow flags and safety cars: keep to this share of these speeds, m/s at every station, and stay in line behind the car ahead */
  quiet: Float32Array | null = null;
  hush = 1;
  file = false;
  /** how hard the car ahead makes it brake, m/s2 */
  capDec = 0;
  private mood = 0;
  /** mistakes: 0 none, 1 as many as good drivers make; and the one under way: seconds left, and how much faster than possible it wants to be */
  slips = 0;
  slip = 0;
  private rash = 0;
  /** 0 flat out .. 1 saving tyres and brakes, and what the race asks for at the moment */
  ease = 0;
  calm = 0;
  /** blue flags: somebody a lap ahead wants to come by */
  yields = false;
  /** share of the grip in use, as the others see it */
  using = 0.97;
  readonly can = new Limits();

  constructor(readonly track: Track, public skill: Skill, private seed: number) { this.stride = track.step * SKIP; }

  private rand() { this.seed = (this.seed * 48271) % 2147483647; return this.seed / 2147483647; }

  /** the car against the racing line, and its speed along and across the line, m/s */
  readonly on = spot();
  along = 0;
  across = 0;
  where(car: Car) {
    const { track, on } = this, { n } = track, far = Math.abs(on.i - car.mid.i);
    if (on.i < 0 || Math.min(far, n - far) > 30) on.i = Math.max(0, car.mid.i);
    track.beside(car.px, car.py, on);
    this.along = car.vx * on.tx + car.vy * on.ty;
    this.across = -car.vx * on.ty + car.vy * on.tx;
    return on;
  }
  /** Take the place the car is standing in as the path to keep. */
  sit(car: Car) { this.off = this.goal = this.where(car).d; this.rate = 0; }

  /** Speed profile for the road ahead: how fast each piece can be taken, worked back from the slowest. */
  look(car: Car, share: number) {
    const { line, n } = this.track, on = this.where(car), i0 = on.i, can = this.can.set(car, share * car.gripSafe()), { side, dist, gaps, plan } = this;
    // where the path will be beside the racing line: from where it is now over to where it should be
    const away = Math.abs(this.goal) + Math.abs(this.off) + this.leaveL + this.leaveR > 0.02 || this.pressed;
    let far = -on.f * line.ds[i0];
    if (away) this.lanes(i0, far, Math.max(6, car.speed));
    for (let j = 0; j < AHEAD; j++) {
      const i = (i0 + j * SKIP) % n, h = line.ds[i] + line.ds[i + 1 === n ? 0 : i + 1];
      if (!away) side[j] = 0;
      dist[j] = far;
      gaps[j] = h;
      far += h * Math.max(0.35, 1 - side[j] * line.k[i]);
    }
    let v2 = 14400;
    for (let j = AHEAD - 1; j >= 0; j--) {
      const i = (i0 + j * SKIP) % n, d = side[j], bend = Math.max(0.35, 1 - d * line.k[i]), dip = line.dip[i];
      can.at(line.tx[i], line.ty[i]);
      const turn = away && j > 0 && j < AHEAD - 1 ? ((side[j + 1] - d) / gaps[j] - (d - side[j - 1]) / gaps[j - 1]) * (2 / (gaps[j] + gaps[j - 1])) : 0, k = Math.abs(line.k[i] / bend + turn / (bend * bend));
      // braking into a corner uses what turning leaves over, and never quite all of it
      const top = can.hold(v2, dip), use = Math.min(1, (v2 * k) / top), long = trail(top, use);
      const brake = Math.min(long * 0.94, 58) + can.slows(v2) + G * line.grade[i];
      v2 = Math.min(v2 + 2 * Math.max(2, brake) * gaps[j] * bend, can.corner(k, dip));
      plan[j] = this.quiet ? Math.min(Math.sqrt(v2), this.quiet[i] * this.hush) : Math.sqrt(v2);
    }
    return plan;
  }

  /** The path under way, step by step: metres beside the racing line, metres from the car, metres of line to the next step. */
  private readonly side = new Float64Array(AHEAD);
  private readonly dist = new Float64Array(AHEAD);
  private readonly gaps = new Float64Array(AHEAD);
  private readonly aim = new Float64Array(AHEAD);
  private readonly most = new Float64Array(AHEAD);
  private readonly least = new Float64Array(AHEAD);
  /**
   * The path under way: as near to the wanted place as the road and the others allow at every step,
   * with moves across the road begun early enough to be finished in time.
   */
  private lanes(i0: number, far: number, v: number) {
    const { line, n } = this.track, { side, most, least, leaveL, leaveR } = this, near = v * 0.45, long = v * 2.2, slope = Math.max(0.045, Math.min(0.26, ACROSS / v));
    for (let j = 0; j < AHEAD; j++) {
      const i = (i0 + j * SKIP) % n, L = line.left[i] - 1.05 + this.stray, R = -line.right[i] + 1.05 - this.stray, share = far > long ? 0 : 1;
      let hi = share && leaveL > 0.01 ? L - leaveL : Math.max(L, 0), lo = share && leaveR > 0.01 ? R + leaveR : Math.min(R, 0);
      if (far < near) { hi = Math.min(hi, this.hi); lo = Math.max(lo, this.lo); }
      if (lo > hi) lo = hi = (lo + hi) / 2;
      most[j] = hi;
      least[j] = lo;
      far += line.ds[i] + line.ds[i + 1 === n ? 0 : i + 1];
    }
    for (let j = AHEAD - 2; j >= 0; j--) {
      const i = (i0 + j * SKIP) % n, g = slope * (line.ds[i] + line.ds[i + 1 === n ? 0 : i + 1]), hi = Math.min(most[j], most[j + 1] + g), lo = Math.max(least[j], least[j + 1] - g);
      if (lo > hi) most[j] = least[j] = (lo + hi) / 2; else { most[j] = hi; least[j] = lo; }
    }
    // wide, even bends instead of corners in the path; what that cuts off is asked for again, so tight places are still kept to
    const soft = Math.max(SOFT, v * SOFT_T), { aim } = this;
    for (let j = 0; j < AHEAD; j++) aim[j] = Math.max(least[j], Math.min(most[j], this.goal));
    for (let r = 0; ; r++) {
      side.set(aim);
      for (let j = 1; j < AHEAD; j++) { const i = (i0 + j * SKIP) % n, g = line.ds[i] + line.ds[i + 1 === n ? 0 : i + 1]; side[j] = side[j - 1] + (side[j] - side[j - 1]) * (g / (g + soft)); }
      for (let j = AHEAD - 2; j >= 0; j--) { const i = (i0 + j * SKIP) % n, g = line.ds[i] + line.ds[i + 1 === n ? 0 : i + 1]; side[j] = side[j + 1] + (side[j] - side[j + 1]) * (g / (g + soft)); }
      if (r === ASK) break;
      for (let j = 0; j < AHEAD; j++) { const q = side[j]; aim[j] += (q > most[j] ? most[j] - q : q < least[j] ? least[j] - q : 0) * 1.6; }
    }
    // where the path runs now, and how fast it moves across
    const q = Math.min(AHEAD - 1, Math.max(1, Math.round((v * 0.34) / this.stride)));
    this.here = side[0];
    this.drift = ((side[q] - side[0]) / (q * this.stride)) * v;
    const glide = Math.max(12, v * 0.8), start = this.off - side[0];
    far = 0;
    for (let j = 0; j < AHEAD; j++) {
      const i = (i0 + j * SKIP) % n;
      side[j] += start * Math.exp(-far / glide);
      far += line.ds[i] + line.ds[i + 1 === n ? 0 : i + 1];
    }
  }
  /** Where the path should be, without the way there from the present place, and its speed across, m/s. */
  private here = 0;
  private drift = 0;
  /** Something about the path so many metres ahead of the car. */
  private read(of: ArrayLike<number>, x: number) {
    const { dist } = this;
    let j = Math.max(0, Math.min(AHEAD - 2, Math.floor(x / this.stride)));
    while (j > 0 && dist[j] > x) j--;
    while (j < AHEAD - 2 && dist[j + 1] <= x) j++;
    return of[j] + (of[j + 1] - of[j]) * Math.max(0, Math.min(1, (x - dist[j]) / (dist[j + 1] - dist[j])));
  }
  /** Metres beside the racing line, and planned speed, so many metres ahead. */
  beside(x: number) { return this.read(this.side, x); }
  speed(x: number) { return this.read(this.plan, x); }

  /** Share of the car's grip this driver uses just now: it goes with the rain, with tyres that get too hot, and with how much there is to win. */
  private share(car: Car) {
    const { skill } = this, care = skill.care ?? 0.5, wet = Math.min(1, (car.water[0] + car.water[1] + car.water[2] + car.water[3]) * 1.5);
    this.ease += Math.max(-TICK / 1.5, Math.min(TICK / 6, this.calm - this.ease));
    const boil = Math.max(0, Math.min(1, (Math.max(car.core[0], car.core[1], car.core[2], car.core[3]) - RUBBER[car.tyre].hi + 6) / 14));
    return (this.using = skill.pace * (1 + 0.03 * ((skill.wet ?? 0.5) - 0.5) * wet) * (1 - SAVE * this.ease * (0.7 + 0.6 * care)) * (1 - 0.022 * care * boil * (1 - 0.6 * this.bold)));
  }

  drive(car: Car): Controls {
    const { out, track } = this, { line, n } = track, v = car.speed, on = this.where(car);
    if (Math.abs((this.mood += (this.rand() - 0.5) * 0.02)) > 1) this.mood = Math.sign(this.mood);
    this.here = this.drift = 0;
    if (this.slip > 0) this.slip -= TICK;
    else if (this.slips && !this.quiet && v > 30 && this.rand() < this.slips * TICK * (0.0004 + 0.0022 * this.skill.error) * (this.pressed ? 0.4 : 1) * (car.gripNow() < 0.8 ? 2 : 1)) { this.slip = 1.4 + 1.8 * this.rand(); this.rash = 0.07 + 0.13 * this.rand() ** 2; }
    // a bent suspension pulls the car off its line: slower
    const bent = Math.max(Math.abs(car.bend[0]), Math.abs(car.bend[1]), Math.abs(car.bend[2]), Math.abs(car.bend[3]));
    this.look(car, (1 - 0.32 * Math.max(0, bent - 0.08)) * this.share(car) * (1 - 0.02 * this.skill.error * (1 + this.mood)) * (1 + 0.014 * this.bold + (this.slip > 0 ? this.rash : 0)));
    // glide to the wanted offset without jerks: gently back to the line, quickly to pass or to make room
    const quick = this.pressed || this.hurry, slew = Math.min(v * 0.12, Math.max(quick ? 5.2 : 2.6, Math.abs(this.drift) + 1.5)), hard = (this.pressed ? 15 : quick ? 10 : 6) * TICK, turn = this.back(hard / TICK * 0.85, v), want = turn ? turn * Math.max(5.2, slew) : Math.max(-slew, Math.min(slew, this.drift + (this.here - this.off) * (this.pressed ? 2.6 : 1.7))), step = Math.max(-hard, Math.min(hard, want - this.rate));
    this.rate += step;
    this.off += this.rate * TICK;
    this.push = step / TICK;
    out.steer = this.follow(car);
    // the tail stepping out: open the wheel, then steer into the slide
    const cs = Math.cos(car.yaw), sn = Math.sin(car.yaw), slide = v > 9 ? Math.atan2(car.vy * cs - car.vx * sn, Math.max(1, car.vx * cs + car.vy * sn)) : 0, loose = Math.max(0, Math.abs(slide) - 0.05);
    if (loose > 0) out.steer = Math.max(-1, Math.min(1, out.steer + Math.sign(slide) * Math.min(1.6, loose * 9)));
    if (v < 9) {
      // at walking pace aim at a point on the path instead
      const q = track.along(on.s + 9, on.i), a = Math.floor(q), b = (a + 1) % n, f = q - a, x = line.x[a] + (line.x[b] - line.x[a]) * f - line.ty[a] * this.off, y = line.y[a] + (line.y[b] - line.y[a]) * f + line.tx[a] * this.off;
      const dx = x - car.x, dy = y - car.y, al = -dx * Math.sin(car.yaw) + dy * Math.cos(car.yaw);
      const low = Math.max(-1, Math.min(1, Math.atan((2 * 3.6 * al) / (dx * dx + dy * dy)) / 0.36)), w = Math.max(0, (v - 6) / 3);
      out.steer = low * (1 - w) + out.steer * w;
    }
    this.pace(car, out, 1);
    if (loose > 0) out.throttle *= Math.max(0.1, 1 - loose * 9);
    if (this.yields && v > 35 && Math.abs(on.k) < 0.004) out.throttle = Math.min(out.throttle, 0.25);
    // running wide with the front tyres already doing all they can: only less speed helps
    if (this.wide > 0 && v > 12) { out.throttle *= Math.max(0, 1 - this.wide * 1.2); if (this.wide > 1.5) out.brake = Math.max(out.brake, Math.min(0.3, (this.wide - 1.5) * 0.12)); }
    return out;
  }

  /**
   * Moving across the road takes time to stop: +1 or -1 when the car has to begin moving left or
   * right now to be back over the white lines where the road ahead gets narrower.
   */
  private back(a: number, v: number) {
    const { off, rate, on, track } = this, { line, n } = track;
    if (Math.abs(off) < 0.6 && Math.abs(rate) < 1) return 0;
    const top = 5, reach = v * 1.7, tl = Math.max(0, (top - rate) / a), tr = Math.max(0, (top + rate) / a);
    let far = 0;
    for (let i = on.i, m = 0; far < reach && m < 90; m += SKIP) {
      const t = far / v, l = Math.min(t, tl), r = Math.min(t, tr);
      if (off + rate * l + 0.5 * a * l * l + top * (t - l) < -Math.max(0, line.right[i]) - 0.35) return this.hi - off > 0.6 ? 1 : 0;
      if (off + rate * r - 0.5 * a * r * r - top * (t - r) > Math.max(0, line.left[i]) + 0.35) return off - this.lo > 0.6 ? -1 : 0;
      far += line.ds[i] + line.ds[i + 1 === n ? 0 : i + 1];
      i = (i + SKIP) % n;
    }
    return 0;
  }

  /** sideways acceleration of the path against the racing line, m/s2 */
  private push = 0;
  /** metres the car will miss its path by while the front tyres have nothing left to give */
  private wide = 0;

  /** Steering that keeps the car on its path, as a share of the front tyres' cornering force, + = left. */
  private follow(car: Car) {
    const { track, on } = this, { line, n } = track, v = car.speed, ds = this.along / Math.max(0.4, 1 - on.d * on.k);
    const e = this.off - on.d, de = this.rate - this.across;
    const q = track.along(on.s + Math.max(2, ds * 0.085), on.i), a = Math.floor(q), k0 = line.k[a] + (line.k[(a + 1) % n] - line.k[a]) * (q - a), k = k0 / Math.max(0.35, 1 - this.off * k0);
    const side = v * v * k + this.push * 0.8 + 7.5 * e * Math.min(1, 4 / Math.max(1, Math.abs(e))) + 4.6 * de;
    const front = MU * car.gripNow() * Math.max(200, (car.load[0] + car.load[1]) / 2) * 0.96, need = Math.min(0.985, Math.abs(side * car.mass * 0.455 * 0.5) / front);
    const turn = Math.sign(side);
    this.wide = need > 0.97 ? Math.max(0, turn * e + 0.5 * turn * de - 0.1) : 0;
    return Math.sign(side) * need;
  }

  /** Throttle and brake that keep to the plan, `free` times as fast. */
  private pace(car: Car, out: Controls, free: number) {
    const v = car.speed, x = Math.max(0, this.along * 0.06), reach = 2 * this.stride, cap = Math.min(this.cap, this.ceiling), now = Math.min(cap, free * this.speed(x)), next = Math.min(cap, free * this.speed(x + reach));
    const drag = this.can.slows(v * v), dec = Math.max((now * now - next * next) / (2 * reach), this.capDec, this.ceiling < v + 1 ? 21 : 0), over = car.u - now;
    out.brake = 0;
    out.throttle = 0;
    if (over > 0.25 || (dec > drag + 3 && over > -0.8)) out.brake = Math.max(0, Math.min(1, ((dec - drag + over * 7) * car.mass * R) / BRAKE));
    else out.throttle = Math.max(0, Math.min(1, 0.35 - over * 0.6));
    // spinning wheels move nobody
    const spin = Math.max(car.w[2], car.w[3]) * R - Math.max(0, car.u);
    if (v < 12 && spin > 6) out.throttle = Math.min(out.throttle, Math.max(0.15, 0.9 - (spin - 6) * 0.1));
  }

  /**
   * Help for a person at the wheel. The steering leans towards the road's course as long as
   * they do not steer themselves; it accepts the path beside the racing line they choose and
   * drifts back to it slowly. The brakes come on when the car is too fast for the next corner.
   */
  aid(car: Car, c: Controls, a: Assists) {
    this.goal = this.leaveL = this.leaveR = this.capDec = this.push = 0;
    const { track } = this, t = car.mid, v = car.speed, own = Math.min(1, Math.abs(c.steer) * 1.6), line = this.where(car);
    if (a.lean > 0) {
      const p = track.c.centre, along = (car.vx * p.tx[t.i] + car.vy * p.ty[t.i]) / Math.max(1, v), on = ease((v - 7) / 9) * ease((along - 0.75) / 0.2) * ease(1 - (t.beyond - 1) / 5);
      if (own > 0.1 || on < 0.05) { this.off = line.d; this.rate = this.across * 0.6; }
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
