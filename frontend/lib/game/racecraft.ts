/**
 * How a computer driver races others: leave room for whoever is alongside, brake in time
 * for whoever is ahead, and look for a better piece of road. It only decides where the car
 * should be and how fast it may go; steering and pedals stay with the driver.
 *
 * All places are measured from the racing line: metres along it and metres to its left.
 * Everybody swings across the road with that line, so two cars that keep their distance
 * from it keep their distance from each other.
 */
import type { Car } from "./car";
import { trail, type Driver } from "./driver";
import type { Track } from "./track";

/** nose to tail, m, and the sideways distance they try to keep, centre to centre */
export const LONG = 5.6;
const KEEP = 2.35;
/** share of the braking power counted on when the car ahead brakes */
const BRAVE = 0.82;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
/** 1 = two cars this far apart sideways would run into each other, 0 = they pass */
const overlap = (beside: number) => clamp((2.25 - Math.abs(beside)) / 0.45, 0, 1);

/** Where everybody is and how they move, worked out once a tick for all drivers. */
export class Scene {
  /** metres along the line and to its left, the station there and the line's bend */
  readonly s: Float64Array; readonly d: Float64Array; readonly i: Int32Array; readonly k: Float64Array;
  /** speed along and across the line, and change of speed */
  readonly v: Float64Array; readonly w: Float64Array; readonly a: Float64Array;
  /** metres driven since the start */
  readonly prog: Float64Array;
  /** road they leave free at the left and right edge */
  readonly leaveL: Float64Array; readonly leaveR: Float64Array;
  /** cars that can be touched; and those so slow that they may be passed even under yellow flags */
  readonly solid: Uint8Array;
  readonly lame: Uint8Array;
  readonly cars: Car[] = [];
  /** what lies on the road, or still rolls over it: station, metres along the line and beside it, speed along and across it, half its width */
  readonly litter: { i: number; s: number; d: number; v: number; w: number; r: number }[] = [];
  /** speed in corners against `limit`, and seconds until the brakes are needed, at most 2 */
  readonly pace: Float64Array; readonly free: Float64Array;
  /** the next real corner from every station: metres away, and the side its inside is on */
  readonly bend: Float32Array; readonly inside: Int8Array;

  constructor(readonly n: number, private readonly track: Track, readonly limit: Float32Array, private readonly share: number) {
    [this.s, this.d, this.k, this.v, this.w, this.a, this.prog, this.leaveL, this.leaveR, this.pace, this.free] = Array.from({ length: 11 }, () => new Float64Array(n));
    this.pace.fill(0.97);
    this.i = new Int32Array(n);
    this.solid = new Uint8Array(n);
    this.lame = new Uint8Array(n);
    const { line } = track, N = track.n;
    this.bend = new Float32Array(N).fill(1e9);
    this.inside = new Int8Array(N);
    for (let q = 2 * N - 1; q >= 0; q--) {
      const i = q % N, j = (i + 1) % N;
      if (Math.abs(line.k[i]) > 0.0055) { this.bend[i] = 0; this.inside[i] = Math.sign(line.k[i]); } else { this.bend[i] = this.bend[j] + line.ds[i]; this.inside[i] = this.inside[j]; }
    }
  }

  put(k: number, car: Car, ai: Driver, prog: number, solid: boolean, human: boolean, joining = false) {
    const on = ai.where(car), t = car.mid, { limit, track } = this, v = ai.along;
    this.cars[k] = car;
    this.s[k] = on.s; this.d[k] = on.d; this.k[k] = on.k; this.i[k] = on.i;
    this.v[k] = v; this.w[k] = ai.across;
    this.a[k] += (car.accX - this.a[k]) * 0.35;
    this.prog[k] = prog;
    this.leaveL[k] = ai.leaveL; this.leaveR[k] = ai.leaveR;
    // somebody in the pit lane is not in anybody's way, until about to come out
    this.solid[k] = solid && (joining || !(t.p >= 0 && t.beyond > 1)) ? 1 : 0;
    // how good it is in corners: known for the computer's drivers, watched for people
    if (!human) this.pace[k] = Math.sqrt((ai.using * car.gripNow()) / this.share);
    else if (limit[on.i] < 70) this.pace[k] += (clamp(v / limit[on.i], 0.7, 1.08) - this.pace[k]) * 0.02;
    let x = 0, i = on.i;
    const far = 2 * Math.max(10, v), most = (v + 2) / this.pace[k], jump = 4;
    while (x < far && limit[i] > most) { x += track.line.ds[i] * jump; i = (i + jump) % track.n; }
    // whoever is held up brakes when the next one does, not where the corner asks for it
    this.free[k] = ai.cap < v + 4 || ai.bound !== null ? 0 : x / Math.max(10, v);
    // on its way to the pit lane
    if (ai.bound !== null) this.pace[k] = Math.min(this.pace[k], 0.72);
  }

  /** Metres one car is ahead of another, as they would drive them. */
  ahead(me: number, o: number) {
    const m = (this.d[me] + this.d[o]) / 2, k = (this.k[me] + this.k[o]) / 2;
    return this.track.ahead(this.s[me], this.s[o]) * clamp(1 - m * k, 0.5, 1.6);
  }
}

/** closing speed that still leaves time to move aside from right behind a car: `raw` metres to its tail, `beside` metres to its side */
const dodge = (raw: number, beside: number) => Math.max(0, raw - 0.5) / (0.25 + Math.max(0, 2.25 - beside) / 3.4);

/** how far a driver thinks ahead when choosing a piece of road, and how many others it keeps in mind */
const STEPS = 22, DT = 0.2, MOST = 10;

export class Craft {
  /** side kept shut against a car behind, and for how much longer, s */
  private guard = 0;
  private guarded = 0;
  private still = 0;
  /** spending what the battery has saved up */
  private burn = false;
  /** just out of the pits: how much longer to mind whoever comes past, s */
  join = 0;

  constructor(private readonly d: Driver) {}

  /** Every tick: who is beside me, and who must not be run into? */
  room(me: number, f: Scene, dt: number) {
    const { d } = this, { track, skill, on } = d, { line } = track, v = f.v[me], my = f.d[me], tight = Math.min(0.35, Math.abs(on.k) * 14);
    // cars that crawl may squeeze past each other
    const keep = KEEP + tight - 0.25 * clamp((8 - v) / 6, 0, 1);
    let left = 0, right = 0, lo = -Infinity, hi = Infinity, cap = Infinity, dec = 0, first = false;
    // slowed down by a flag: in single file, with room to spare; just before racing again as close as it goes
    const file = d.file, easy = d.quiet !== null && d.hush < 0.9;
    const grip = d.can.hold(v * v, 0), use = Math.min(1, (v * v * Math.abs(on.k)) / grip), crowd = clamp((1100 - f.prog[me]) / 200, 0, 1), b = Math.max(4, (BRAVE - 0.24 * crowd) * trail(grip, use)) + d.can.slows(v * v), g0 = 1 + 0.02 * v * (1.4 - 0.8 * skill.attack) + crowd;
    for (let o = 0; o < f.n; o++) {
      if (o === me || !f.solid[o]) continue;
      const along = f.ahead(me, o);
      if (along < -25 || along > 30 + v * 1.4) continue;
      const across = f.d[o] - my, gain = v - f.v[o], near = Math.abs(along) - LONG, soon = Math.max(0, along > 0 ? gain : -gain) * 0.4;
      if (near < soon && Math.abs(across) > (near < -0.4 ? 0.4 : 1.35)) {
        const side = across > 0 ? 1 : -1, free = Math.abs(across) + side * (f.w[o] - f.w[me]) * 0.2 - keep;
        if (along > 0.3 || (along > -0.3 && o < me)) first = true;
        // it needs road, and so does whoever is beyond it
        if (side > 0) { hi = Math.min(hi, my + free); left = Math.max(left, keep + f.leaveL[o]); } else { lo = Math.max(lo, my - free); right = Math.max(right, keep + f.leaveR[o]); }
        // side by side when the flags came out: whoever is behind lets the other go first
        if (file && !f.lame[o] && along > 0.2) cap = Math.min(cap, Math.max(3, f.v[o] - 2.5));
        if (near < 0) continue;
      }
      if (along <= 0) continue;
      // will we want the same piece of road when I get there?
      const vo = Math.max(0, f.v[o]), raw = along - LONG, gap = raw - g0, when = clamp(raw / Math.max(1, gain), 0, 1.3);
      const now = overlap(across), meet = file && !f.lame[o] && Math.abs(across) < 6 ? 1 : overlap(d.beside(when * v) - f.d[o] - f.w[o] * Math.min(when, 0.35));
      let c = Infinity;
      if (meet > 0) {
        c = gap > 0 ? Math.sqrt(vo * vo + 2 * b * gap) : Math.max(0, vo + gap * 1.3);
        // nobody brakes in the middle of a straight: close right up while the braking point is still some way off
        const calm = clamp((f.free[o] - 0.35) / 0.8, 0, 1), close = raw - 1.3;
        if (calm > 0) c += calm * Math.max(0, (close > 0 ? vo + Math.sqrt(18 * close) : vo + close * 1.3) - c);
        c += (1 - meet) * 22;
        if (easy && !f.lame[o]) c = Math.min(c, Math.max(0, vo + (raw - 4 - 0.13 * v) * 0.45));
      }
      // on the way past: no closer than the move across the road allows
      if (now > 0) c = Math.min(c, vo + dodge(raw, Math.abs(across)) + (1 - now) * 22);
      if (c < cap) { cap = c; dec = v > 5 && meet > 0 ? (meet * (-vo * Math.min(0, f.a[o]) + b * (v - vo))) / v : 0; if (gap > 14) dec *= 0.6; }
    }
    // no road left, or none between two others: drop back
    const q = (on.i + Math.ceil((v * 0.4) / track.step)) % track.n, top = Math.max(0, Math.min(line.left[on.i], line.left[q]) - 0.95), low = -Math.max(0, Math.min(line.right[on.i], line.right[q]) - 0.95);
    // it is for the one behind to give way, or everybody would wait for everybody
    const squeezed = lo > hi || lo > top + 0.15 || hi < low - 0.15;
    if (lo > hi) lo = hi = (lo + hi) / 2;
    if (squeezed && first) cap = Math.min(cap, v - 2);
    if (this.block >= 0) {
      const raw = track.ahead(on.s, this.block) - 3.5;
      if (raw > -4 && raw < 400) { const c = Math.sqrt(11 * 11 + 2 * b * Math.max(0, raw)); if (c < cap) { cap = c; dec = v > c ? b * 0.9 : 0; } }
    }
    // stuck in a tangle: push on gently
    if (v < 1.5) this.still += dt; else if (v > 6) this.still = 0;
    if (this.still > 2.5) { cap = Math.max(cap, 3.5); dec = 0; }
    d.lo = lo;
    d.hi = hi;
    d.cap = cap;
    d.capDec = cap < v + 3 ? Math.max(0, dec) : 0;
    const go = (now: number, want: number) => now + clamp(want - now, -3 * dt, 8 * dt);
    d.leaveL = go(d.leaveL, Math.min(2 * KEEP, left));
    d.leaveR = go(d.leaveR, Math.min(2 * KEEP, right));
    d.pressed = left + right > 0;
    if (this.guarded > 0) this.guarded -= dt;
  }

  /** The others over the next seconds as this driver expects them: metres ahead of the car, speed. */
  private readonly who = new Int32Array(MOST);
  private readonly from = new Float64Array(MOST);
  private readonly xs = Array.from({ length: MOST }, () => new Float64Array(STEPS));
  private readonly vs = Array.from({ length: MOST }, () => new Float64Array(STEPS));
  private readonly end = new Float64Array(MOST);
  private known = 0;
  /** things on the road ahead: metres beside the line, width to keep, road left and right of the line there, seconds until this car is there */
  private readonly trash = Array.from({ length: 6 }, () => ({ s: 0, d: 0, r: 0, left: 0, right: 0, t: 0 }));
  private marked = 0;
  /** Would the car hit something lying there if it went for `off` metres beside the line? 0 = no; `my` is where it is, or is about to be. */
  private hits(off: number, my: number) {
    let sum = 0;
    for (let q = 0; q < this.marked; q++) {
      const l = this.trash[q], a = my - l.d, b = clamp(off, Math.min(0, 1 - l.right), Math.max(0, l.left - 1)) - l.d;
      // as far across as there is time for; nobody changes sides right in front of it without need
      const reach = Math.max(0, l.t - 0.3) * 3.2, short = l.r + 0.25 - Math.abs(a + clamp(b - a, -reach, reach));
      if (short > 0) sum += 0.6 * Math.min(1, short * 2) + 0.4 * (short / (l.r + 0.25));
      if (a * b < 0 && Math.abs(a) > 0.3) sum += 0.12;
    }
    return sum;
  }
  /** metres along the line where something lies that cannot be passed, or -1 */
  private block = -1;

  /** Several times a second: which piece of road is best? */
  choose(me: number, f: Scene) {
    const { d } = this, { track, skill, on } = d, { line } = track, v = Math.max(8, f.v[me]), my = f.d[me];
    d.bold = 0;
    if (d.bound !== null) { d.goal = d.bound; d.hurry = true; this.guard = 0; return; }
    // stay at the edge of the road while anybody much quicker is about to come by
    if (this.join > 0) {
      this.join -= 8 / 60;
      for (let o = 0; o < f.n; o++) {
        if (o === me || !f.solid[o]) continue;
        const back = -f.ahead(me, o), quick = f.v[o] - v;
        if (back > -LONG && back < 260 && (back < LONG + 4 || (quick > 1 && back / quick < 3.4))) { d.goal = my; d.hurry = false; return; }
      }
      if (v > 0.85 * f.limit[on.i]) this.join = 0;
    }
    const i = Math.floor(track.along(on.s + Math.min(60, 10 + v * 0.5), on.i)), L = line.left[i] - 1.2, R = -line.right[i] + 1.2;
    const bend = f.bend[on.i], inside = f.inside[on.i], corner = bend < 12, dear = corner ? 0.5 : bend < 40 + v * 0.8 ? 0.25 : 0.05;

    // somebody quicker right behind on the way to a corner: shut the inside, once
    let threat = 0, lapped = false, chase = false, fight = false, slow = 0;
    this.known = 0;
    for (let o = 0; o < f.n; o++) {
      if (o === me || !f.solid[o]) continue;
      const along = f.ahead(me, o);
      if (along > 20 + v * 1.7 || along < -8 - Math.max(18, v * 0.35)) continue;
      if (d.file) { if (f.lame[o] && along > 0) slow++; else if (Math.abs(along) > LONG + 1) continue; }
      if (this.known < MOST) this.expect(f, o, along);
      if (d.file) continue;
      if (along > 0 && along < v * 1.1) chase = true;
      if (along < 0 && along > -v * 0.7) fight = true;
      if (along < -LONG && along > -8 - v * 0.35) {
        const quick = f.v[o] - v;
        if (f.prog[o] - f.prog[me] > track.length * 0.6) lapped = true;
        else if (quick > 0.4 && bend > 60 && bend < 420) threat = Math.max(threat, clamp(quick / 2.5, 0, 1) * clamp((8 + v * 0.35 + along) / 12, 0, 1) * (along < -LONG - 2.5 ? 1 : 0));
      }
    }
    // wings, wheels and wrecks on the road ahead
    const soon = my + f.w[me] * 0.3;
    this.marked = 0;
    for (const l of f.litter) {
      const away = track.ahead(on.s, l.s);
      if (away < 2 || away > 40 + v * 2.2 || this.marked > 5) continue;
      const o = this.trash[this.marked++], t = away / Math.max(4, v - l.v), moves = Math.min(t, 1.2);
      o.s = l.s; o.d = l.d + l.w * moves; o.r = 1.05 + l.r + Math.min(0.8, Math.abs(l.w) * 0.1); o.left = line.left[l.i]; o.right = line.right[l.i]; o.t = t;
    }
    if (threat > 0.25 && this.guarded <= 0 && !d.pressed && (skill.defend ?? 0.5) > 0.25) { this.guard = inside; this.guarded = 6; }
    if (this.guarded <= 0 || corner) this.guard = 0;
    // the battery is filled until it is good for an attack or a defence, then spent on the straights
    const store = f.cars[me].ers, open = f.free[me] > 0.9;
    if (store < 4e5) this.burn = false; else if ((chase && store > 2.1e6) || (fight && store > 1.8e6)) this.burn = true;
    if (d.file) this.burn = false;
    d.out.ers = d.quiet ? 0 : this.burn && (chase || fight) && open ? 2 : store < 2.3e6 && v > 58 ? 0 : 1;

    const cost = (off: number) => {
      let sum = Math.abs(off) * dear + Math.abs(off - d.goal) * 0.2;
      if (lapped) sum += Math.max(0, 3 - Math.abs(off)) * 1.2;
      if (this.guard) sum += Math.abs(off - (this.guard > 0 ? L - 1.9 : R + 1.9)) * 0.5 * (skill.defend ?? 0.5);
      for (let q = 0; q < this.known; q++) {
        const o = this.who[q], along = this.from[q], beside = off - f.d[o];
        if (Math.abs(along) < LONG + 1) {
          // nobody drives through anybody: the road beyond a car alongside is out of reach
          const far = f.d[o] > my ? -beside : beside;
          if (far < KEEP) sum += 14 + 30 * (KEEP - far);
        } else if (along < 0) {
          const quick = f.v[o] - v, over = clamp((KEEP - Math.abs(beside)) / 0.7, 0, 1), across = clamp((Math.abs(off - my) - 0.8) / 1.2, 0, 1);
          // do not swerve in front of somebody arriving
          if (over > 0 && across > 0 && -along < LONG + 3 + Math.max(0, quick) * 1.1) sum += over * across * 9;
        }
      }
      return this.marked ? sum + 14 * this.hits(off, soon) : sum;
    };
    const plain = !this.known || (d.file && !slow), keepTo = clamp(d.goal, Math.min(R, 0), Math.max(L, 0));
    let best = keepTo, least = Infinity, later = Infinity;
    const lanes = Math.max(2, Math.ceil((L - R) / 0.85));
    const lane = (off: number) => {
      const c = cost(off), k = c - (plain ? 0 : this.gain(me, f, off, 0));
      if (k < least) { least = k; best = off; }
      // the same move a little later, still in the slipstream
      if (!plain && Math.abs(off - my) > 1.2) later = Math.min(later, c - this.gain(me, f, off, 0.6));
      return k;
    };
    const now = lane(keepTo);
    lane(0);
    for (let k = 0; k <= lanes; k++) lane(R + ((L - R) * k) / lanes);
    // a new plan has to be clearly better than the one under way, and than doing it later
    if ((now - least > 0.4 && (later - least > -0.15 || (this.marked > 0 && this.hits(keepTo, soon) > 0.1))) || (Math.abs(best) < 0.05 && now - least > -0.05)) d.goal = best;
    d.hurry = Math.abs(d.goal) > 0.6 && now - least > 0.4;
    // no way round it: as slow as possible when it is reached
    this.block = -1;
    if (this.marked) { let t = 9; for (let q = 0; q < this.marked; q++) { const l = this.trash[q], reach = Math.max(0, l.t - 0.3) * 3.2, a = soon - l.d, b = clamp(d.goal, Math.min(0, 1 - l.right), Math.max(0, l.left - 1)) - l.d; if (l.t < t && Math.abs(a + clamp(b - a, -reach, reach)) < l.r - 0.15) { t = l.t; this.block = l.s; } } }
    // late on the brakes to get past, or not to be passed
    d.bold = (chase && Math.abs(d.goal) > 0.6) || this.guard ? skill.attack : 0;
  }

  /** What another car is going to do: its engine, its slipstream and its corners taken as they are now. */
  private expect(f: Scene, o: number, along: number) {
    const q = this.known++, { track } = this.d, { ds } = track.line, xs = this.xs[q], vs = this.vs[q], car = f.cars[o], pace = f.pace[o];
    let x = along, u = f.v[o], i = f.i[o], into = 0;
    this.who[q] = o;
    this.from[q] = along;
    for (let t = 0; t < STEPS; t++) {
      xs[t] = x;
      u = Math.max(u - 55 * DT, Math.min(u + car.pull(u) * DT, f.limit[i] * pace));
      vs[t] = u;
      x += u * DT;
      into += u * DT;
      while (into > ds[i]) { into -= ds[i]; i = i + 1 === track.n ? 0 : i + 1; }
    }
    this.end[q] = x;
  }

  /** Metres this car gets, all told, by moving to `off` metres beside the line after `wait` seconds. */
  private gain(me: number, f: Scene, off: number, wait: number) {
    const { d, who, xs, vs, known } = this, { track, skill } = d, { line } = track, { ds, k: bends, left, right } = line, car = f.cars[me], pace = f.pace[me];
    const ers = this.burn ? 2 : 1, still = car.drag / car.tow, rate = Math.min(3.6, 0.07 * f.v[me]) * DT;
    let x = 0, u = f.v[me], y = f.d[me], i = f.i[me], into = 0, sum = 0;
    for (let t = 0; t < STEPS; t++) {
      if (t * DT >= wait) y += clamp(off - y, -rate, rate);
      const e = clamp(y, Math.min(0, 1.05 - right[i]), Math.max(0, left[i] - 1.05)), wide = Math.abs(e), arc = clamp(1 - e * bends[i], 0.5, 1.6);
      let tow = 1, top = f.limit[i] * pace * (1 - 0.018 * wide) * Math.sqrt(arc);
      for (let q = 0; q < known; q++) {
        const gap = xs[q][t] - x;
        if (gap < 1.5 || gap > 75) continue;
        const beside = Math.abs(e - f.d[who[q]]);
        if (beside < 1.6) tow = Math.min(tow, 0.7 + 0.004 * gap);
        // behind it, or next to it where the road has no room for two and it has the right to it
        if (beside < KEEP - 0.15 && gap > LONG - 1.2) top = Math.min(top, vs[q][t] + dodge(gap - LONG, beside));
      }
      u = Math.max(u - 55 * DT, Math.min(u + car.pull(u, ers, still * tow) * DT, top));
      const go = u * DT;
      x += go / arc;
      into += go / arc;
      while (into > ds[i]) { into -= ds[i]; i = i + 1 === track.n ? 0 : i + 1; }
    }
    // being past somebody at the end is worth more than the metres
    for (let q = 0; q < known; q++) if (this.from[q] > 0) sum += (1 + 2.5 * skill.attack) * clamp((x - this.end[q] + LONG) / LONG, 0, 1);
    return x + 0.5 * u + sum;
  }
}
