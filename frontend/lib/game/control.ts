/**
 * Race control. It looks at what stands or lies beside the road, shows yellow flags there,
 * and when that is not enough slows everybody down: with the virtual safety car, or with
 * the real one that leads the field round in single file until the road is clear again.
 */
import { Car, idle, TICK, type Controls } from "./car";
import { WHEEL, WING_L, WING_R } from "./damage";
import { Driver, HELP } from "./driver";
import { DRIVE, Pilot } from "./pits";
import type { Entry, Session } from "./session";

/** in: the safety car comes in at the end of this lap; restart: it has gone, and the first car sets the pace up to the line */
export type Flag = "green" | "vsc" | "sc" | "in" | "restart";
export const FLAGS: Flag[] = ["green", "vsc", "sc", "in", "restart"];

/** share of racing speed under the virtual safety car, and for whoever has to catch the queue up */
const SLOW = 0.64, CATCH = 0.9;
/** seconds a wreck stays at least; seconds between two parts being picked up; how near a person may be, m */
const TOW = 30, PICK = 0.9, SEEN = 170;
/** seconds in which somebody who has passed has to let the other car by again */
export const BACK = 14;
/** flags are shown so far before and after a place, m */
const BEFORE = 260, AFTER = 60;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const ease = (x: number) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

/** a place with yellow flags: station, and until when they are shown at least */
export interface Yellow { s: number; until: number }

/** The road car that leads the field: on the same road, by the same laws, slower. */
export class SafetyCar {
  readonly car = new Car();
  readonly ai: Driver;
  pilot: Pilot | null = null;
  /** out of its garage: standing at the end of the pit lane, or driving */
  shown = false;
  /** the lamps on its roof */
  lamps = false;
  /** may go */
  gone = false;
  /** metres driven since it joined the road */
  led = 0;
  private readonly rest: Controls = { ...idle(), brake: 1 };

  constructor(private readonly s: Session, readonly pace: Float32Array) {
    this.ai = new Driver(s.track, { pace: 0.9, error: 0, attack: 0 }, 4711);
    this.ai.quiet = pace;
    this.ai.file = true;
    this.car.fit("HARD", 90);
    this.car.fuel = 25;
    this.car.wingLevel = 0.8;
    this.car.damage = 0;
  }
  /** It takes its place at the end of the pit lane. */
  wait() {
    const { track, lane } = this.s;
    if (!lane || this.shown) return;
    const m = Math.min(lane.limit[1] + 6, lane.end - 70), j = Math.round(m / 2), side = track.garageSide * 2.3 - DRIVE * track.garageSide;
    this.car.put(track, lane.x[j] - lane.ty[j] * side, lane.y[j] + lane.tx[j] * side, Math.atan2(lane.ty[j], lane.tx[j]), 0);
    this.car.fit("HARD", 90);
    this.car.fuel = 25;
    this.pilot = new Pilot(lane, 0, this.car);
    this.pilot.phase = "out";
    this.pilot.find(this.car);
    this.shown = true;
    this.lamps = true;
    this.gone = false;
    this.led = 0;
    // how long it takes from here to the road
    const v = lane.speeds(0.9);
    let u = 0;
    this.away = 1;
    for (let k = j; k < lane.n - 1; k++) { u = Math.min(v[k], Math.sqrt(u * u + 2 * 2 * 7)); this.away += 2 / Math.max(3, u); }
  }
  /** seconds from its place in the lane to the road */
  away = 8;
  /** the first car is too close, or has gone by: wait for the next time it comes round */
  late = false;
  get onRoad() { return this.shown && this.gone && (!this.pilot || this.pilot.m > this.pilot.lane.end - 80); }

  /** It goes slower until the first car is behind it, and as long as the queue has gaps. */
  settle(first: Entry | null, all: boolean) { const back = first ? this.s.track.gap(first.car.mid.s, this.car.mid.s) : 0; this.ai.hush = back < 0 ? 1 : clamp(1 - (back - 70) / 500, 0.62, all ? 1 : 0.92); }

  /** One tick; `home`: it is to turn into the pit lane. */
  step(home: boolean) {
    const { s, car, ai } = this, { lane, track } = s;
    if (!this.shown || !lane) return;
    ai.bound = null;
    ai.ceiling = Infinity;
    if (home && !this.pilot) {
      const far = track.gap(car.mid.s, lane.from);
      if (far > 0 && far < lane.approach) { const v0 = lane.speeds(car.gripNow())[0]; ai.bound = lane.door; ai.ceiling = Math.sqrt(v0 * v0 + 40 * far); }
      if (far <= 0 && far > -lane.before - 30) { const q = new Pilot(lane, 0, car); q.phase = "out"; if (q.find(car) && Math.abs(q.lat) < 3) { this.pilot = q; } }
    }
    const p = this.pilot;
    if (p) {
      const room = p.lane.end - 95 - p.m;
      car.tick(this.gone ? p.drive(car, this.late && !home && room > 0 ? Math.sqrt(9 * Math.max(0, room - 3)) : Infinity) : this.rest, HELP, track, s.weather);
      if (!this.gone) { car.vx = car.vy = car.yr = 0; return; }
      if (p.done && !home) { this.pilot = null; ai.sit(car); ai.craft.join = 9; }
      // back in its garage
      else if (home && p.m > lane.limit[1] - 30) { this.shown = this.lamps = false; this.pilot = null; }
      return;
    }
    this.led += car.speed * TICK;
    car.tick(ai.drive(car), HELP, track, s.weather);
  }
}

/** Speed all round the lap for the safety car: a quick road car, m/s. */
function roadCar(s: Session) {
  const { track, ideal } = s, { line, n } = track, v2 = Float64Array.from(ideal.limit, (v) => Math.min(64, 0.72 * v) ** 2);
  for (let q = 2 * n; q > 0; q--) { const j = q % n, i = (q - 1) % n; v2[i] = Math.min(v2[i], v2[j] + 2 * line.ds[i] * 9); }
  for (let q = 0; q < 2 * n; q++) { const i = q % n, j = (q + 1) % n; v2[j] = Math.min(v2[j], v2[i] + 2 * line.ds[i] * Math.max(0.4, Math.min(7.5, 320 / Math.sqrt(v2[i]) - 0.0011 * v2[i]))); }
  return Float32Array.from(v2, Math.sqrt);
}

export class Control {
  flag: Flag = "green";
  /** when this flag was first shown, and when the virtual safety car ends, once that is known */
  since = 0;
  ends = 0;
  readonly yellows: Yellow[] = [];
  readonly safety: SafetyCar | null;
  /** laps the first car has to have done before the flaps may open again */
  free = 0;
  /** how often the race has been slowed down */
  calls = 0;
  private picked = 0;
  private seenAt = 0;
  /** seconds a danger of this kind has been there */
  private long = 0;
  private worst = 0;
  /** whether the first car is close enough for the real safety car is looked at again and again */
  private wants = false;
  private goAt = 200;
  private lucky = 0;

  constructor(private readonly s: Session) {
    this.safety = s.setup.mode === "race" && s.lane && s.setup.safety !== false ? new SafetyCar(s, roadCar(s)) : null;
  }
  get racing() { return this.flag === "green"; }
  /** the car everybody else has to follow: the first one still driving that is not in the pits */
  get first() { return this.s.order.find((e) => !e.retired && !e.finished && !e.pilot) ?? null; }
  /** Yellow flags where this car is? */
  yellow(at: number) { return this.yellows.some((y) => { const g = this.s.track.gap(at, y.s); return g < BEFORE && g > -AFTER; }); }
  /** Is a person near enough to see this place? */
  private watched(x: number, y: number) {
    const { t, entries } = this.s;
    return entries.some((e) => e.human && !e.away && !e.out && !(e.dead && t - e.dead > 11) && Math.abs(e.car.px - x) + Math.abs(e.car.py - y) < SEEN * 1.3 && Math.hypot(e.car.px - x, e.car.py - y) < SEEN);
  }
  /** A wreck may be taken away now. */
  tow(e: Entry) {
    const age = this.s.t - e.dead, { flag, safety: sc } = this;
    // with the cars bunched up behind the safety car there is time to work on the road
    const ready = flag === "green" ? age > TOW : flag === "vsc" ? age > (this.wants ? 3 * TOW : 20) : !!sc?.gone && sc.led > 500 && age > 20;
    return ready && (!this.watched(e.car.px, e.car.py) || age > 4 * TOW);
  }

  /** How bad is it? 0 nothing, 1 yellow flags are enough, 2 slow down, 3 bring the cars together. */
  private danger() {
    const { s } = this, { track, t } = s;
    let worst = 0, cars = 0, bits = 0;
    const mark = (at: number) => { const y = this.yellows.find((q) => Math.abs(track.gap(q.s, at)) < 60); if (y) y.until = t + 1.5; else this.yellows.push({ s: at, until: t + 1.5 }); };
    for (const e of s.entries) {
      const c = e.car, stopped = e.dead && !e.out;
      if (e.out || e.pilot || (c.mid.p >= 0 && c.mid.beyond > 1)) continue;
      // somebody standing on the road, for whatever reason
      if (!stopped && !(c.speed < 6 && t > s.green + 12 && c.mid.beyond < 3)) continue;
      const off = c.mid.beyond;
      mark(c.mid.s);
      if (!stopped) { worst = Math.max(worst, 1); continue; }
      if (off < 9) cars++;
      worst = Math.max(worst, off < 0.6 ? 3 : off < 7 ? 2 : 1);
    }
    for (const l of s.loose) {
      const { on, body: b } = l, i = on.i;
      if (Math.abs(on.d) > 14 || on.d > track.line.left[i] + 0.4 || on.d < -track.line.right[i] - 0.4) continue;
      mark(i * track.step);
      const big = l.part >= WHEEL || !(l.part === WING_L || l.part === WING_R);
      bits += big ? 2 : 1;
      if (b.rest || b.speed < 4) worst = Math.max(worst, bits >= 2 ? 2 : 1);
    }
    if (cars > 1 || bits > 5) worst = Math.max(worst, 3);
    return worst;
  }

  private show(flag: Flag) {
    const { s } = this;
    this.flag = flag;
    this.since = s.t;
    s.notes.push({ t: s.t, kind: "control", flag });
  }

  /** Every tick, before anybody drives. */
  step() {
    const { s, safety } = this, { t, setup } = s, race = setup.mode === "race";
    if (s.n % 6 === 0) { this.long = this.look() >= 2 ? this.long + 0.1 : 0; }
    for (let k = this.yellows.length - 1; k >= 0; k--) if (this.yellows[k].until < t) this.yellows.splice(k, 1);
    this.pick();
    if (race && safety && (s.phase === "run" || this.flag !== "green")) this.decide(safety);
    this.orders();
    if (s.n % 3 === 0) this.manners();
  }
  /** Computers may look less often than sixty times a second. */
  private look() { return (this.worst = this.danger()); }

  /** Marshals clear the road when nobody comes, one thing at a time. */
  private pick() {
    const { s } = this, { t } = s, calm = this.flag !== "green" && t - this.since > 8;
    if (t - this.picked < PICK || !s.loose.length) return;
    this.picked = t;
    const k = s.loose.findIndex((l) => { const age = t - l.t, near = Math.abs(l.on.d) < 14; return (l.body.rest || (age > 20 && l.body.speed < 3)) && age > (calm ? 12 : near ? 45 : 150) && !this.watched(l.body.x, l.body.y); });
    if (k >= 0) { const [l] = s.loose.splice(k, 1); s.notes.push({ t, kind: "gone", id: l.id }); }
  }

  /** Metres the first car still has to drive to where the pit lane joins the road. */
  private toExit() { const { s, first } = this; return first && s.lane ? s.track.wrap(s.track.pitOut - first.car.mid.s) : Infinity; }

  private decide(sc: SafetyCar) {
    const { s, worst, first } = this, { t, setup, track } = s, left = first ? setup.laps - first.laps : 0, over = s.phase !== "run";
    if (this.flag === "green") {
      // a few seconds to see what has happened; on the last lap yellow flags have to do
      if (this.long < 2.6 || left < 2 || over) return;
      this.calls++;
      this.wants = left >= 3 && (worst >= 3 || this.lucky++ % 3 === 2);
      const exit = this.toExit();
      if (this.wants && exit > 500 && exit < 2800) { this.show("sc"); sc.wait(); } else this.show("vsc");
      // it only leads the first car: in a short race nobody waits most of a lap for that one to come round
      if (setup.laps < 15) this.wants = false;
      this.ends = 0;
      this.cheap();
      return;
    }
    if (this.flag === "vsc") {
      if (over) { this.end(); return; }
      if (worst >= 2) this.ends = 0;
      if (this.ends) { if (t > this.ends) this.end(); return; }
      if (this.wants && worst >= 2 && this.toExit() < 1500 && this.toExit() > 500) { this.show("sc"); sc.wait(); return; }
      if (worst < 2 && t - this.since > 14) { this.ends = t + 4 + 5 * s.chance(); s.notes.push({ t, kind: "control", flag: "vsc", ending: true }); }
      return;
    }
    if (this.flag === "sc") {
      // off it goes, just in front of the first car
      if (sc.pilot && first) {
        const far = this.toExit() + 30, when = far / clamp(first.car.speed, 25, 55), left = sc.gone ? Math.max(0, sc.pilot.lane.end - sc.pilot.m) / Math.max(12, sc.car.speed) : sc.away;
        if (!sc.gone) sc.gone = when < left + 4 && when > left + 1;
        sc.late = when < left + 0.8 || far > 0.5 * track.length;
      }
      if (!sc.gone && worst < 2 && t - this.since > 90) { sc.shown = sc.lamps = false; this.end(); return; }
      if (!sc.gone || sc.pilot) return;
      if (s.n % 30 === 0) sc.settle(first, this.gathered(sc));
      const at = sc.car.mid.s / track.length, clear = worst < 2 && !s.entries.some((e) => e.dead && !e.out && e.car.mid.beyond < 9), all = this.gathered(sc);
      if (((clear && (all || sc.led > 1.6 * track.length) && sc.led > 0.45 * track.length) || left <= 1) && at > 0.3 && at < 0.78) { this.show("in"); sc.lamps = false; sc.ai.hush = 1; }
      return;
    }
    if (this.flag === "in") {
      if (sc.pilot || !sc.shown) {
        this.show("restart");
        for (const e of s.entries) e.held = e.mark;
        const room = track.wrap(-sc.car.mid.s);
        this.goAt = 60 + (Math.min(room, 700) - 120) * (0.15 + 0.7 * s.chance());
      }
      return;
    }
    // the first car is over the line: racing again
    if (!first || first.mark > first.held || over) this.end();
  }
  private end() {
    const { s, first } = this;
    this.show("green");
    this.free = (first?.laps ?? 0) + 1;
    this.ends = this.long = 0;
    this.wants = false;
  }
  /** Is everybody in the queue? */
  private gathered(sc: SafetyCar) {
    const { s } = this, run = s.entries.filter((e) => !e.retired && !e.finished && !e.pilot && !this.lame(e));
    let back = 0;
    for (const e of run) back = Math.max(back, s.track.wrap(sc.car.mid.s - e.car.mid.s));
    return back < 60 + run.length * 24;
  }
  /** Too slow to be waited for: hurt, or giving a place back. */
  lame(e: Entry) {
    const c = e.car;
    return !!e.dead || e.limping || Math.max(...c.flat) > 0.3 || c.speed < 0.42 * this.s.ideal.v[Math.max(0, c.mid.i)] * (this.flag === "green" ? 1 : SLOW) || (e.owes.size > 0 && c.speed < 0.8 * SLOW * this.s.ideal.v[Math.max(0, c.mid.i)]);
  }

  /** What everybody may do now: how fast, and whether they may pass. */
  private orders() {
    const { s, flag } = this, { t, scene } = s, first = flag === "restart" ? this.first : null;
    if ((flag === "vsc" || flag === "sc") && this.flagWas === "green") this.called = t;
    this.flagWas = flag;
    for (const e of s.entries) {
      if (this.order(e, t, first)) s.fine(e, 5, flag === "vsc" ? "Too fast under the virtual safety car" : "Too fast under the safety car");
      scene.lame[e.id] = this.lame(e) ? 1 : 0;
    }
    scene.lame[s.entries.length] = 0;
  }
  /** The same for one car at one moment; `real`: time goes on, not a tick foreseen again. True when somebody has been too fast for too long. */
  order(e: Entry, t: number, first: Entry | null = null, real = true): boolean {
    const { s, flag } = this, { ideal } = s, d = e.ai, age = t - this.since, late = 0.25 + 0.08 * (e.id % 7), i = Math.max(0, e.car.mid.i);
    let share = 1, file = false;
    if (flag === "vsc" || flag === "sc" || flag === "in") {
      const down = 1 - (1 - SLOW) * ease((age - late) / 5.5);
      // first slowly to where it happened, then quicker to join the others behind the safety car
      const calm = flag === "vsc" ? down : t - this.called < 14 ? down : SLOW + (CATCH - SLOW) * ease((t - this.called - 14) / 3);
      share = this.ends && flag === "vsc" ? SLOW : calm;
      file = true;
    } else if (flag === "restart" && e.mark <= e.held) {
      file = true;
      if (e === first) { const to = e.held * s.track.length - e.prog; share = to > this.goAt ? 0.5 : 1; file = false; }
    }
    if (this.yellows.length && share === 1 && !e.dead && this.yellow(e.car.mid.s) && s.phase === "run" && t > s.green + 12) { share = 0.93; file = true; }
    // slowly past the people at work
    else if (share > 0.7 && share < 1 && this.yellows.length && this.yellow(e.car.mid.s)) share = 0.7;
    d.quiet = share < 1 ? ideal.v : null;
    d.hush = share;
    d.file = file;
    // people see how they do against the speed they have to keep to
    if (!e.human || !real) return false;
    if ((flag !== "vsc" && flag !== "sc") || e.pilot || e.retired || e.away) { e.slack = 0.35; e.rash = 0; return false; }
    const ref = ideal.v[i] * Math.min(1, share + 0.012), v = Math.max(0, d.along || e.car.speed);
    e.slack = clamp(e.slack + TICK * (1 - v / Math.max(8, ref)), -9.9, 9.9);
    if (flag === "sc" && t - this.called > 14) e.slack = Math.max(e.slack, 0);
    e.rash = e.slack < -1.1 ? e.rash + TICK : 0;
    if (e.rash <= 3) return false;
    e.rash = 0;
    e.slack = 0.3;
    return true;
  }
  private flagWas: Flag = "green";
  /** when everybody had to slow down */
  private called = 0;

  /** Nobody passes under yellow flags or behind the safety car. People who do are told, and fined if they keep the place. */
  private manners() {
    const { s } = this, { t, entries, track } = s;
    for (const e of entries) {
      if (!e.human) continue;
      const on = e.steered && e.ai.file && s.phase === "run", at = e.car.mid.s;
      if (!on) { e.near.clear(); if (this.flag === "green" && !e.ai.file && e.owes.size && ![...e.owes.values()].some((v) => t - v < BACK)) e.owes.clear(); }
      for (const o of entries) {
        if (o === e) continue;
        const gone = o.out || !!o.pilot || o.ghost > 0 || e.ghost > 0 || this.lame(o) || o.car.mid.beyond > 0.8, g = track.gap(at, o.car.mid.s);
        const since = e.owes.get(o.id);
        if (since !== undefined) {
          if (gone || g > 0.5) { e.owes.delete(o.id); continue; }
          if (t - since > BACK) { e.owes.delete(o.id); s.fine(e, 5, "Passed under yellow"); }
          continue;
        }
        if (!on) continue;
        const was = e.near.get(o.id);
        if (gone || Math.abs(g) > 90) { e.near.delete(o.id); continue; }
        if (was !== undefined && was > 0.5 && g < -2.5) { e.owes.set(o.id, t); s.notes.push({ t, kind: "swap", car: e.id, other: o.id }); e.near.set(o.id, g); }
        else if (was === undefined || g > 0.5 || was < 0) e.near.set(o.id, g);
      }
    }
  }

  /** A stop costs less while the others are slow: who can make use of it? */
  private cheap() {
    const { s } = this;
    for (const e of s.entries) {
      if (e.pitRequested || e.pilot || e.finished || e.retired) continue;
      const after = s.setup.laps - e.laps - 1, now = e.plan[e.stint];
      if (after < 1 || !now || e.stint + 1 >= e.plan.length || s.weather.wet > 0.08 || e.car.age < 0.35 * now.laps) continue;
      const tyre = s.cheapest(e, after);
      if (e.human && !e.away && e.assists.slow < 0.5) { s.notes.push({ t: s.t, kind: "pit", car: e.id, state: "advice", tyre, why: "cheap" }); continue; }
      if (!e.human && s.chance() > 0.8) continue;
      e.plan = [...e.plan.slice(0, e.stint), { tyre: e.car.tyre, laps: e.car.age + 1 }, { tyre, laps: after }];
      e.nextTyre = tyre;
      e.pitRequested = true;
      s.notes.push({ t: s.t, kind: "pit", car: e.id, state: "called", tyre, why: "cheap" });
    }
  }

  /** Online: everything about it as numbers, for the players' browsers. */
  get state(): number[] { const { s } = this, r = (v: number, d = 100) => Math.round(v * d) / d; return [FLAGS.indexOf(this.flag), r(this.since, 1e4), r(this.ends), this.free, r(this.called, 1e4), this.calls, ...this.yellows.flatMap((y) => [r(y.s, 1), r(y.until - s.t, 10)])]; }
  set state(v: number[]) {
    const { s } = this;
    this.flag = FLAGS[v[0]] ?? "green"; this.since = v[1]; this.ends = v[2]; this.free = v[3]; this.called = v[4]; this.calls = v[5];
    this.yellows.length = 0;
    for (let k = 6; k + 1 < v.length; k += 2) this.yellows.push({ s: v[k], until: s.t + v[k + 1] + 0.4 });
  }
  /** Online: the server's word that another flag is out. */
  hear(flag: Flag, at: number, ending: boolean) {
    if (ending) { this.ends = at + 9; return; }
    if (this.flag === "green" && (flag === "vsc" || flag === "sc")) { this.called = at; this.calls++; }
    if (flag === "restart") for (const e of this.s.entries) e.held = e.mark;
    this.flag = flag; this.since = at; this.ends = 0;
  }
}
