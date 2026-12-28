/**
 * One session on one circuit: every car, the clock and the timing. The browser runs it
 * for driving alone or against the computer; the game server runs the same code when
 * people race each other, and there its word is final.
 */
import { ASSISTS, Car, idle, TICK, type Assists, type Controls } from "./car";
import { pair, walls } from "./collide";
import { Driver, HELP, profile } from "./driver";
import { LONG, Scene } from "./racecraft";
import { codeOf, racer, teamOf, TEAMS, type Racer } from "./teams";
import type { Track } from "./track";
import { cost, lasts, LIMIT, Pilot, PitLane, plans, queue, suits, type Conditions, type Stint } from "./pits";
import { COMPOUNDS, isWet, type Compound } from "./tyres";
import { Weather, type WeatherPlan } from "./weather";

export type Mode = "trial" | "practice" | "qualifying" | "race";
/** grid: standing still, lights: the five lights, run: green, flag: the winner is home, done: everybody is */
export type Phase = "grid" | "lights" | "run" | "flag" | "done";

export interface Seat { racer: number; human: boolean; assists?: Assists; tyre?: Compound; /** of the person in it, online */ name?: string }
export interface Setup {
  circuit: number;
  mode: Mode;
  /** race distance; in qualifying the flying laps everybody has, 0 for as many as fit in the time */
  laps: number;
  /** length of practice and qualifying, 0 for no limit */
  minutes: number;
  /** two kinds of dry tyre have to be used; when left out, in races of RULE_LAPS and more */
  rule?: boolean;
  /** in the order of the grid */
  seats: Seat[];
  weather: WeatherPlan;
  /** strength of the computer drivers, 0.85 easy .. 1.02 */
  level: number;
  /** 0 none .. 1 full */
  damage: number;
  /** tyre wear and fuel use against reality, for short races */
  wear: number;
  burn: number;
  seed: number;
}

export interface Lap { n: number; time: number; sectors: number[]; valid: boolean; tyre: Compound }
/** advice: the engineer would stop now; auto: the computer takes the wheel; out: it gives it back */
export type PitState = "called" | "advice" | "cancelled" | "auto" | "box" | "served" | "out" | "tyre" | "missed";
export type Why = "plan" | "worn" | "damage" | "weather" | "rule";
export type Note =
  | { t: number; kind: "lap"; car: number; lap: Lap; best: boolean; overall: boolean; /** when the next one began */ at: number }
  | { t: number; kind: "invalid" | "limits" | "contact" | "reset" | "out" | "drs" | "finish"; car: number; v?: number; other?: number }
  | { t: number; kind: "pit"; car: number; state: PitState; tyre: Compound; why?: Why; v?: number }
  | { t: number; kind: "penalty"; car: number; seconds: number; reason: string }
  | { t: number; kind: "lights" | "go" | "flag" | "end"; n?: number };

/** races of so many laps have to be driven on two kinds of dry tyre */
export const RULE_LAPS = 10;
/** length of the pieces a lap is cut into for gaps, m */
const PIECE = 40;

export class Entry {
  readonly car = new Car();
  readonly ctl: Controls = idle();
  /** the same after help and limits */
  readonly fed: Controls = idle();
  readonly ai: Driver;
  /** metres since the finish line at the start of lap one; negative on the way to it */
  prog = 0;
  /** laps completed */
  laps = 0;
  /** the finish line crossing that comes next, counted in laps */
  mark = 1;
  timing = false;
  lapT = 0;
  sectors: number[] = [];
  valid = true;
  last: Lap | null = null;
  best: Lap | null = null;
  readonly log: Lap[] = [];
  bestSector = [Infinity, Infinity, Infinity];
  /** place in the race or on the timing sheet, from 1 */
  pos = 1;
  /** seconds to the leader and to the car in front; Infinity while unknown */
  gap = 0;
  interval = 0;
  finished = 0;
  out = false;
  drsOk = false;
  drsZone = -1;
  /** within a second at the last detection line */
  drsNext = false;
  /** seconds during which it cannot touch other cars, after being put back */
  ghost = 0;
  /** how long all four wheels have been over the white line, s */
  wide = 0;
  strikes = 0;
  stuck = 0;
  /** a stop is wanted at the end of this lap, and the tyres for it */
  pitRequested = false;
  nextTyre: Compound = "MEDIUM";
  pitStops = 0;
  pitSpeeding = false;
  /** takes the car through the pit lane */
  pilot: Pilot | null = null;
  /** the computer has the wheel of a person's car, on the way into the lane and through it */
  auto = false;
  /** this person wants to steer into the lane alone */
  manual = false;
  /** online: this person is not there at the moment, the computer drives for them */
  away = false;
  /** seconds added at the finish; the part a stop cannot settle; and what was waited out in the box */
  penalty = 0;
  fixed = 0;
  served = 0;
  /** tyres used so far, the race as planned, and the stint of it under way */
  readonly used = new Set<Compound>();
  plan: Stint[] = [];
  stint = 0;
  /** wear of the tyres at the last crossing of the line */
  tread = 0;
  /** water on the racing line then */
  puddle = 0;
  /** time at each piece of the lap, for gaps and for the delta to the best lap */
  readonly passed: Float64Array;
  readonly trace: Float32Array;
  bestTrace: Float32Array | null = null;
  /** the lap before this one, for whoever learns later that it was the best */
  done: Float32Array | null = null;
  piece = 0;

  constructor(readonly id: number, readonly racer: Racer, readonly human: boolean, public assists: Assists, track: Track, seed: number, level: number) {
    const team = teamOf(racer.team);
    this.ai = new Driver(track, { ...racer.skill, pace: racer.skill.pace * team.pace * level }, seed + racer.number * 977 + 1);
    const n = Math.ceil(track.length / PIECE) + 1;
    this.passed = new Float64Array(n);
    this.trace = new Float32Array(n);
  }
  get number() { return this.racer.number; }
  /** the controls that move the car at the moment, whoever has the wheel */
  get hands(): Controls { return this.pilot ? this.pilot.out : this.steered ? this.ctl : this.ai.out; }
  /** a person has the wheel now */
  get steered() { return this.human && !this.away && !this.finished && !this.auto && !this.pilot; }
}

export class Session {
  readonly entries: Entry[];
  /** entries in order of position */
  readonly order: Entry[];
  readonly weather: Weather;
  /** speed a good lap has at every station, for the line on the road and the scene's rubber */
  readonly ideal: { v: Float32Array; limit: Float32Array; time: number };
  phase: Phase;
  t = 0;
  n = 0;
  /** when the lights went out */
  green = 0;
  lights = 0;
  readonly notes: Note[] = [];
  bestLap: { car: number; time: number } | null = null;
  bestSector = [Infinity, Infinity, Infinity];
  /** where everybody is, for the computer drivers */
  readonly scene: Scene;
  readonly lane: PitLane | null;
  private lightAt = 0;
  private flagged = 0;
  private hold = 0;
  private seed: number;
  /** two kinds of dry tyre have to be used */
  readonly rule: boolean;

  constructor(readonly track: Track, readonly setup: Setup) {
    this.rule = setup.mode === "race" && (setup.rule ?? setup.laps >= RULE_LAPS);
    this.seed = setup.seed || 1;
    this.weather = new Weather(setup.weather, track.facts, track.line.lat);
    const f = track.facts, race = setup.mode === "race";
    this.entries = setup.seats.map((s, i) => {
      const seat = racer(s.racer) ?? racer(1)!, r = s.name ? { ...seat, name: s.name, code: codeOf(s.name, seat.code) } : seat, e = new Entry(i, r, s.human, s.human ? (s.assists ?? ASSISTS.easy) : HELP, track, this.seed, setup.level), c = e.car;
      c.wingLevel = f.wing;
      c.fit(s.tyre ?? (this.weather.wet > 0.5 ? "WET" : this.weather.wet > 0.08 ? "INTERMEDIATE" : race ? "MEDIUM" : "SOFT"), race ? 0 : 88);
      e.nextTyre = c.tyre;
      c.pace = setup.wear;
      c.burn = setup.burn;
      c.damage = setup.damage;
      c.fuel = race ? Math.min(105, 4 + setup.laps * 100 * setup.burn * (track.length / 305000)) : 14;
      return e;
    });
    this.order = [...this.entries];
    const probe = new Car();
    probe.fuel = 15;
    probe.wingLevel = f.wing;
    this.ideal = profile(track, probe, 0.97, f.grip * 0.98);
    this.scene = new Scene(this.entries.length, track, this.ideal.limit, 0.97 * 0.98 * f.grip);
    this.lane = track.c.pit ? new PitLane(track, this.ideal.v) : null;
    if (race && this.lane) for (const e of this.entries) {
      const chosen = setup.seats[e.id].tyre;
      this.plan(e, chosen ?? null);
      if (!chosen && this.weather.wet <= 0.08 && e.plan.length) e.car.fit(e.plan[0].tyre);
      e.nextTyre = e.plan[1]?.tyre ?? (e.car.tyre === "HARD" ? "MEDIUM" : "HARD");
    }
    for (const e of this.entries) { e.used.add(e.car.tyre); e.manual = e.human && e.assists.slow === 0 && e.assists.lean === 0; }
    this.phase = race ? "grid" : "run";
    if (race) this.entries.forEach((e, i) => { const g = track.gridSlot(i); this.set(e, g.x, g.y, g.yaw, 0); e.mark = 1; e.ai.sit(e.car); });
    else this.entries.forEach((e, i) => this.roll(e, this.runup() + i * 90));
    this.lightAt = 3.5;
    this.rank();
  }

  private rand() { this.seed = (this.seed * 48271) % 2147483647; return this.seed / 2147483647; }

  private set(e: Entry, x: number, y: number, yaw: number, v: number) {
    e.car.put(this.track, x, y, yaw, v);
    const s = e.car.mid.s, L = this.track.length;
    e.prog = s > L / 2 ? s - L : s;
    e.piece = Math.floor(e.prog / PIECE);
  }

  /** Metres before the finish line where a lap against the clock begins: just out of the last corner. */
  private runup() {
    const { line, step } = this.track;
    for (let d = 60; d < 1500; d += step) if (Math.abs(line.k[this.track.at(this.track.wrap(-d))]) > 1 / 260) return Math.max(60, d - 14);
    return 600;
  }

  /** Put a car `back` metres before the finish line at racing speed, for a timed lap. */
  roll(e: Entry, back: number) {
    const { track } = this, s = track.wrap(-back), i = track.at(s), p = track.place(s, track.line.lat[i]), q = track.place(s + 4, track.line.lat[track.at(s + 4)]);
    this.set(e, p.x, p.y, Math.atan2(q.y - p.y, q.x - p.x), this.ideal.v[i] * 0.9);
    e.prog = -back;
    e.piece = Math.floor(e.prog / PIECE);
    e.mark = 0;
    e.timing = false;
    e.valid = true;
    e.sectors = [];
    e.ai.off = e.ai.goal = 0;
    e.car.ers = 4e6;
  }

  /** Back on the road where it left it, standing still, and untouchable for a moment. */
  rescue(e: Entry) {
    if (e.pilot) return;
    const { track } = this, i = e.car.mid.i, p = track.place(e.car.mid.s, Math.max(-track.c.right[i] + 1.6, Math.min(track.c.left[i] - 1.6, track.line.lat[i]))), { fuel, tyre, ers } = e.car, wear = [...e.car.wear], heat = [...e.car.core];
    e.car.put(track, p.x, p.y, p.yaw, 0);
    e.car.fuel = fuel;
    e.car.ers = ers;
    e.car.tyre = tyre;
    for (let k = 0; k < 4; k++) { e.car.wear[k] = wear[k]; e.car.core[k] = heat[k]; }
    e.ghost = 10;
    e.stuck = 0;
    e.valid = false;
    e.ai.sit(e.car);
    this.notes.push({ t: this.t, kind: "reset", car: e.id });
  }

  /** Call or cancel a stop at the end of this lap. */
  requestPit(e: Entry) {
    if (!this.lane || this.setup.mode === "trial" || e.finished || e.out || e.pilot || e.auto) return;
    e.pitRequested = !e.pitRequested;
    this.say(e, e.pitRequested ? "called" : "cancelled");
  }

  /** Change the tyres the crew will fit at the next stop. */
  nextCompound(e: Entry, to?: Compound) {
    if (this.setup.mode === "trial" || (e.pilot && e.pilot.phase !== "in")) return;
    e.nextTyre = to ?? COMPOUNDS[(COMPOUNDS.indexOf(e.nextTyre) + 1) % COMPOUNDS.length];
    this.say(e, "tyre");
  }

  /** One sixtieth of a second. */
  step() {
    const { entries, track, weather } = this, race = this.setup.mode === "race";
    this.t = ++this.n * TICK;
    if (this.n % 60 === 0) weather.step(1, entries.length * 0.7);
    this.start();
    const held = this.phase === "grid" || this.phase === "lights";
    if (this.n % 3 === 0) this.wakes();
    if (!held) this.racecraft();

    for (const e of entries) {
      if (e.out) continue;
      if (!held) this.pits(e);
      this.move(e, held);
    }
    if (!held) for (let i = 0; i < entries.length; i++) for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i], b = entries[j];
      if (a.out || b.out || a.ghost > 0 || b.ghost > 0) continue;
      const v = pair(a.car, b.car);
      if (v > 1.5) this.notes.push({ t: this.t, kind: "contact", car: a.id, other: b.id, v });
    }
    for (const e of entries) if (!e.out) this.time(e, held);
    if (this.n % 6 === 0) this.rank();
    // time is up: laps already begun still count
    if (!race && this.phase === "run" && this.setup.mode !== "trial" && this.setup.minutes > 0 && this.t >= this.setup.minutes * 60) { this.phase = "flag"; this.flagged = this.t; this.notes.push({ t: this.t, kind: "flag" }); }
    if ((this.phase === "flag" && this.t > this.flagged + 1.5 * this.ideal.time + 30) || ((this.phase === "flag" || this.phase === "run") && entries.every((e) => e.finished || e.out))) { this.phase = "done"; this.rank(); this.notes.push({ t: this.t, kind: "end" }); }
    if (this.notes.length > 400) this.notes.splice(0, 200);
  }

  /** One car, one tick. A player's own browser does this for their car alone, ahead of the server. */
  move(e: Entry, held: boolean) {
    const { track, weather } = this, c = e.car, mine = e.steered, k = e.pilot ? e.pilot.drive(c, this.behindInLane(e, e.pilot)) : mine ? this.helped(e) : e.ai.drive(c), help = mine ? e.assists : HELP;
    // presses while the computer has the wheel must not count later
    if (!mine && e.human) { k.up = e.ctl.up & 255; k.down = e.ctl.down & 255; }
    if (e.pilot) k.drs = false;
    else if (!mine) { k.drs = e.drsOk && k.throttle > 0.3; if (e.finished) e.ai.cap = Math.min(e.ai.cap, 45); }
    if (held) { HELD.up = k.up; HELD.down = k.down; HELD.steer = k.steer; HELD.throttle = 0; c.tick(HELD, help, track, weather); c.vx = c.vy = c.yr = 0; return; }
    const drs = k.drs;
    k.drs = drs && e.drsOk;
    c.tick(k, help, track, weather);
    k.drs = drs;
    if (!e.pilot) walls(c, track);
  }

  /** Computer drivers look round: at whoever is close with every tick, for a better piece of road eight times a second. */
  private racecraft() {
    const { entries, scene } = this;
    entries.forEach((e, k) => scene.put(k, e.car, e.ai, e.prog, !e.out && e.ghost <= 0, e.steered, !!e.pilot && e.pilot.m > this.lane!.end - 90));
    entries.forEach((e, k) => {
      if (e.out || e.pilot || e.steered) return;
      e.ai.craft.room(k, scene, TICK);
      if ((this.n + k) % 8 === 0) e.ai.craft.choose(k, scene);
    });
  }

  /** What reaches the car when a person drives: their controls, made safe, with the help they asked for. */
  private helped(e: Entry): Controls {
    const c = e.ctl, k = e.fed, share = (v: number, lo: number) => (v >= lo && v <= 1 ? v : v > 1 ? 1 : v < lo ? lo : 0);
    k.steer = share(c.steer, -1);
    k.throttle = share(c.throttle, 0);
    k.brake = share(c.brake, 0);
    k.up = c.up & 255; k.down = c.down & 255;
    k.drs = !!c.drs; k.limiter = !!c.limiter; k.reverse = !!c.reverse;
    k.ers = c.ers === 0 || c.ers === 2 ? c.ers : 1;
    if (e.assists.lean > 0 || e.assists.slow > 0) e.ai.aid(e.car, k, e.assists);
    return k;
  }

  /** Five red lights a second apart, a pause nobody can predict, and out. */
  start() {
    if (this.phase === "grid" && this.t >= this.lightAt) { this.phase = "lights"; this.lightAt = this.t; this.hold = 0.6 + this.rand() * 2.2; }
    if (this.phase !== "lights") return;
    const n = Math.min(5, 1 + Math.floor(this.t - this.lightAt));
    if (n > this.lights) { this.lights = n; this.notes.push({ t: this.t, kind: "lights", n }); }
    if (this.t >= this.lightAt + 4 + this.hold) {
      this.phase = "run";
      this.lights = 0;
      this.green = this.t;
      this.notes.push({ t: this.t, kind: "go" });
      for (const e of this.entries) { e.timing = true; e.lapT = this.t; }
    }
  }

  /** Air a car leaves behind it: less drag close behind, but less grip too. */
  private wakes() {
    for (const e of this.entries) {
      const c = e.car;
      let tow = 0, dirty = 0;
      if (!e.out && c.speed > 30) for (const o of this.entries) {
        if (o === e || o.out || o.car.speed < 25) continue;
        const dx = o.car.px - c.px, dy = o.car.py - c.py, cs = Math.cos(o.car.yaw), sn = Math.sin(o.car.yaw), back = dx * cs + dy * sn, side = Math.abs(-dx * sn + dy * cs);
        if (back < 3 || back > 75 || side > 4) continue;
        const wide = 1.4 + back * 0.03, in_ = side < wide ? 1 : Math.max(0, 1 - (side - wide) / 1.2);
        tow = Math.max(tow, in_ * (1 - back / 75));
        dirty = Math.max(dirty, in_ * (1 - back / 55));
      }
      c.tow += (1 - 0.3 * tow - c.tow) * 0.25;
      c.down += (1 - 0.18 * Math.max(0, dirty) - c.down) * 0.25;
    }
  }

  /** Lap, sectors, track limits, DRS. */
  private time(e: Entry, held: boolean) {
    const { track, t } = this, c = e.car, L = track.length, s = c.mid.s, ds = track.gap(track.wrap(e.prog), s);
    // whoever was put back stays untouchable until it is up to speed and nobody is on top of it
    if (e.ghost > 0) {
      e.ghost -= TICK;
      if (e.ghost < 7 && c.speed > 0.55 * this.ideal.v[c.mid.i]) e.ghost = 0;
      if (e.ghost <= 0) e.ghost = this.entries.some((o) => o !== e && !o.out && Math.abs(o.car.px - c.px) < 7 && Math.abs(o.car.py - c.py) < 7) ? 0.3 : 0;
    }
    if (held) return;
    this.watch(e, ds);
    if (e.prog >= e.mark * L && ds > 0) this.line(e, t - Math.min(TICK, (e.prog - e.mark * L) / Math.max(1, ds / TICK)));

    // all four wheels over the white line: that lap does not count
    const wide = c.on.every((w) => w.beyond > 0.02 && w.p < 0);
    if (wide) { e.wide += TICK; if (e.wide > 0.12 && e.wide - TICK <= 0.12) this.limits(e); } else e.wide = 0;

    this.drs(e, s);
    // cars that cannot help themselves
    if (Math.abs(c.mid.beyond) > 90 && c.mid.p < 0 && c.mid.beyond > 0) this.rescue(e);
    e.stuck = c.speed < 1.2 && !e.steered && !e.pilot ? e.stuck + TICK : 0;
    if (e.stuck > 6 || (!e.steered && Math.abs(Math.cos(c.yaw) * track.c.centre.tx[c.mid.i] + Math.sin(c.yaw) * track.c.centre.ty[c.mid.i]) < 0.1 && c.speed < 3 && e.stuck > 2)) this.rescue(e);
  }

  /** Metres done, the time at every piece of the lap, and the first two sectors. */
  private watch(e: Entry, ds: number) {
    const { track, t } = this, f = track.facts;
    e.prog += ds;
    const p = Math.floor(e.prog / PIECE);
    if (p > e.piece) {
      e.piece = p;
      const k = ((p % e.passed.length) + e.passed.length) % e.passed.length;
      e.passed[k] = t;
    }
    const into = e.prog - (e.mark - 1) * track.length;
    if (e.timing) {
      const k = Math.max(0, Math.min(e.trace.length - 1, Math.floor(into / PIECE)));
      if (into > 0) for (let q = k; q >= 0 && !(e.trace[q] > 0); q--) e.trace[q] = t - e.lapT;
      const q = e.sectors.length;
      if (q < 2 && into >= f.sectors[q]) this.sector(e, q, t - e.lapT - e.sectors.reduce((a, b) => a + b, 0));
    }
  }

  /** In a player's own browser: the running clock of their car. Whether a lap counts, and everything else, is up to the server. */
  clock(e: Entry) {
    const { track, t } = this, ds = track.gap(track.wrap(e.prog), e.car.mid.s);
    this.watch(e, ds);
    if (e.prog < e.mark * track.length || ds <= 0) return;
    e.done = e.trace.slice();
    e.trace.fill(0);
    e.sectors = [];
    e.timing = true;
    e.valid = true;
    e.lapT = t;
    e.mark++;
  }

  private limits(e: Entry) {
    if (e.finished) return;
    if (e.valid && e.timing) { e.valid = false; this.notes.push({ t: this.t, kind: "invalid", car: e.id }); }
    // only where it could have gained something
    if (this.setup.mode === "race" && e.car.speed > 25) {
      e.strikes++;
      this.notes.push({ t: this.t, kind: "limits", car: e.id, v: e.strikes });
      if (e.strikes % 3 === 0) this.penalize(e, 5, "Track limits");
    }
  }

  private penalize(e: Entry, seconds: number, reason: string) {
    e.penalty += seconds;
    this.notes.push({ t: this.t, kind: "penalty", car: e.id, seconds, reason });
  }

  // ------------------------------------------------------------------ pit lane

  /** Calls, the way in, the stop and the way out. Every tick, before anybody drives. */
  private pits(e: Entry) {
    const { lane, track } = this, c = e.car, there = e.human && !e.away;
    if (!lane || e.out) return;
    const p = e.pilot;
    if (p) {
      p.taken = p.phase === "in" && this.entries.some((o) => o !== e && o.pilot && o.pilot.team === p.team && (o.pilot.phase === "box" || (o.pilot.phase === "in" ? o.pilot.m > p.m : o.pilot.m > p.m && o.pilot.m < p.box + 8)));
      if (p.arrived(c)) {
        p.phase = "box";
        p.left = p.work = this.service(e);
        this.say(e, "box");
      } else if (p.phase === "in" && p.m > p.box + 5 && c.speed < 3) {
        // slid past its crew: drive on and try again next time round
        p.phase = "out";
        this.say(e, "missed");
      } else if (p.phase === "box" && p.serve() && (this.free(e, p) || (p.held += TICK) > 12)) {
        // nobody waits for ever: after so long the others are driven through
        if (p.held > 12) e.ghost = 5;
        c.fit(e.nextTyre, isWet(e.nextTyre) ? 62 : 82);
        c.wing = c.body = 1;
        e.tread = 0;
        e.used.add(e.nextTyre);
        e.pitStops++;
        e.stint++;
        e.pitRequested = false;
        p.phase = "out";
        this.say(e, "served", undefined, p.work);
      } else if (p.done) { e.pilot = null; e.auto = false; e.ai.sit(c); e.ai.craft.join = 9; if (e.human) this.say(e, "out"); }
      return;
    }
    // metres to where the path into the lane begins
    const far = track.gap(c.mid.s, lane.from), inside = c.mid.p >= 0 && c.mid.beyond > 0.4;
    e.ai.bound = null;
    e.ai.ceiling = Infinity;
    if (e.pitRequested && !e.finished) {
      if (far > 0 && far < lane.approach) {
        const v0 = lane.speeds(c.gripNow())[0];
        // from here the computer has the wheel, unless the driver wants to do it alone or is too fast to make it
        if (there && !e.auto && !e.manual && c.speed ** 2 - v0 * v0 < 60 * (far + 20)) { e.auto = true; e.ai.sit(c); this.say(e, "auto"); }
        if (!there || e.auto) { e.ai.bound = lane.door; e.ai.ceiling = Math.sqrt(v0 * v0 + 40 * far); }
      }
      if (inside || ((!there || e.auto) && far <= 0 && far > -lane.before - 30)) {
        const q = new Pilot(lane, this.garage(e), c);
        if (q.find(c) && q.m < q.box - 14 && (inside || Math.abs(q.lat) < 3)) { e.pilot = q; e.auto = there; }
      }
      if (e.auto && !e.pilot && far < -lane.before - 40 && far > -500) { e.auto = false; this.say(e, "missed"); }
    } else if (inside && there) {
      // through the lane without a stop: only the limit counts
      const m = c.mid.p * track.c.pit!.step, [a, b] = track.facts.pitLimit;
      if (m > a && m < b && c.speed > LIMIT + 0.4 && !e.pitSpeeding) { e.pitSpeeding = true; this.penalize(e, 5, "Pit lane speeding"); }
    } else e.pitSpeeding = false;
  }

  garage(e: Entry) { return Math.max(0, TEAMS.findIndex((t) => t.name === e.racer.team)); }
  private say(e: Entry, state: PitState, why?: Why, v?: number) { this.notes.push({ t: this.t, kind: "pit", car: e.id, state, tyre: e.nextTyre, why, v }); }

  /** How long the crew will need, s: a good stop takes two seconds, some go wrong; penalties are waited out first. */
  private service(e: Entry) {
    let t = 2.05 + 1.5 * this.rand() ** 3;
    if (this.rand() < 0.045) t += 1.5 + 3 * this.rand();
    if (e.car.wing < 0.97) t += 4.5;
    if (e.car.body < 0.9) t += 2.5;
    const owed = e.penalty - e.fixed;
    if (owed > 0) { t += owed; e.penalty -= owed; e.served += owed; }
    return t;
  }

  /** Nobody coming down the lane whom the car would pull out in front of? */
  private free(e: Entry, p: Pilot) {
    return this.entries.every((o) => {
      const q = o.pilot;
      if (o === e || !q || q.phase === "box") return true;
      const back = p.m - q.m;
      if (back < -8 || back > 8 + 1.7 * Math.max(8, o.car.speed)) return true;
      // it stops before it gets here or waits for this very box, stands in a queue behind, or has only just begun to move
      return (back > -1 && o.car.speed < 1.2) || (back > 5.5 && ((q.phase === "in" && q.box < p.m + 6) || (q.phase === "out" && back > 14 && o.car.speed < 9)));
    });
  }

  /** Speed the others in the lane allow. */
  private behindInLane(e: Entry, p: Pilot) {
    let cap = Infinity;
    for (const o of this.entries) {
      const q = o.pilot;
      if (o === e || !q || q.m <= p.m || q.m - p.m > 45 || Math.abs(q.beside - p.beside) > (q.phase === "box" ? 2.2 : 2.6)) continue;
      cap = Math.min(cap, queue(q.m - p.m, o.car.speed, e.car.gripNow()));
    }
    // still, or again, on the road with everybody else
    const { scene, lane } = this;
    if (p.m < lane!.start + 12 || p.m > lane!.end - 30) for (const o of this.entries) {
      if (o === e || o.pilot || !scene.solid[o.id] || Math.abs(scene.d[o.id] - scene.d[e.id]) > 2.3) continue;
      const gap = scene.ahead(e.id, o.id) - LONG - 1;
      if (gap > -LONG && gap < 60) cap = Math.min(cap, gap > 0 ? Math.sqrt(scene.v[o.id] ** 2 + 26 * gap) : Math.max(0, scene.v[o.id] + gap * 1.5));
    }
    return cap;
  }

  /** What a stint here costs, for whoever plans. */
  conditions(laps: number): Conditions {
    const { setup, track, weather, lane } = this;
    return { laps, lap: this.ideal.time * 1.03, km: track.length / 1000, abrasion: weather.abrasion, wear: setup.wear, loss: lane?.loss ?? 25, rule: this.rule };
  }

  /** The dry race divided into stints; drivers differ, so not everybody stops on the same lap for the same tyres. */
  private plan(e: Entry, start: Compound | null) {
    const c = this.conditions(this.setup.laps), all = plans(c, start), most = all[0].time + 1.5 + 0.04 * this.setup.laps, good = e.human ? all.slice(0, 1) : all.filter((p) => p.time < most).slice(0, 5);
    e.plan = good[Math.floor(this.rand() ** 1.6 * good.length)].stints.map((s) => ({ ...s }));
    if (!e.human) for (let k = 0; k + 1 < e.plan.length; k++) if (e.plan[k].laps > 3) { const d = Math.round((this.rand() - 0.5) * Math.min(5, e.plan[k].laps * 0.35)); if (e.plan[k + 1].laps - d > 1 && lasts(e.plan[k].tyre, e.plan[k].laps + d, c) && lasts(e.plan[k + 1].tyre, e.plan[k + 1].laps - d, c)) { e.plan[k].laps += d; e.plan[k + 1].laps -= d; } }
  }

  /**
   * Stop at the end of the lap that has just begun? The computer's drivers decide this for
   * themselves; for a person it is what the engineer says.
   */
  stop(e: Entry): { tyre: Compound; why: Why } | null {
    const { setup, weather, lane } = this, c = e.car, after = setup.laps - e.laps - 1;
    if (!lane || setup.mode !== "race" || after < 1 || e.finished || e.out) return null;
    const cond = this.conditions(after), wear = Math.max(...c.wear), wet = isWet(c.tyre), wetNow = weather.lineWater;
    // the stop is a lap away: how wet will the line be by then, and a lap later, if it goes on like this?
    const trend = Math.min(0, wetNow - e.puddle), water = weather.rain > 0.1 ? Math.min(0.5, wetNow + weather.rain * 0.12) : Math.max(0, wetNow + trend), later = weather.rain > 0.1 ? water : Math.max(0, water + trend);
    const best = suits(c.tyre, wear, water, cond.lap, after, cond), dry = (["SOFT", "MEDIUM", "HARD"] as Compound[]).map((t) => ({ t, k: cost(t, after, cond) })).sort((a, b) => a.k - b.k);
    // two kinds of dry tyre have to be used in a longer dry race
    const need = cond.rule && ![...e.used].some(isWet) && e.used.size < 2, fresh = (need ? dry.find((d) => !e.used.has(d.t)) ?? dry[0] : dry[0]).t;
    const fit = water > 0.09 ? best.tyre : fresh;
    if (isWet(best.tyre) !== wet || (wet && best.tyre !== c.tyre)) { if (best.gain * Math.min(after, 6) > lane.loss * 0.8) return { tyre: isWet(best.tyre) ? best.tyre : fresh, why: "weather" }; }
    if (c.wing < 0.72 && after >= 2) return { tyre: wet ? best.tyre : fit, why: "damage" };
    // the set has to last until the end of the lap after this one if it stays on; on a drying road it goes faster every lap
    const rate = Math.max(wear / Math.max(1, c.age), wear - e.tread), bald = (w: number) => (wet && w < 0.06 ? 2.8 : 1);
    if (wear + rate * (bald(0.5 * (wetNow + water)) + bald(0.5 * (water + later))) > (after >= 2 ? 0.95 : 1.02)) return { tyre: fit, why: "worn" };
    if (wet || water > 0.09) return null;
    const now = e.plan[e.stint];
    if (now && e.stint + 1 < e.plan.length && c.age + 1 >= now.laps) return { tyre: need ? fresh : e.plan[e.stint + 1].tyre, why: "plan" };
    if (need && after === 1) return { tyre: fresh, why: "rule" };
    // stuck behind somebody near the planned stop: get out of the way of the dirty air first
    if (now && !e.human && e.stint + 1 < e.plan.length && c.age + 1 >= now.laps - Math.max(1, Math.round(now.laps * 0.15)) && e.interval > 0 && e.interval < 1.1 && this.rand() < 0.35) return { tyre: e.plan[e.stint + 1].tyre, why: "plan" };
    return null;
  }

  private strategy(e: Entry) {
    if (e.pitRequested || e.pilot) return;
    const s = this.stop(e);
    if (!s) return;
    // a person decides alone, unless they want all the help there is
    if (e.human && !e.away && e.assists.slow < 0.5) { this.notes.push({ t: this.t, kind: "pit", car: e.id, state: "advice", tyre: s.tyre, why: s.why }); return; }
    // not both cars of a team at once unless it cannot wait
    if (s.why === "plan" && this.setup.laps - e.laps > 3 && this.entries.some((o) => o !== e && o.racer.team === e.racer.team && (o.pitRequested || o.pilot) && Math.abs(o.prog - e.prog) < 500)) return;
    e.nextTyre = s.tyre;
    e.pitRequested = true;
    this.say(e, "called", s.why);
  }

  sector(e: Entry, k: number, time: number) {
    e.sectors.push(time);
    if (e.valid) { e.bestSector[k] = Math.min(e.bestSector[k], time); this.bestSector[k] = Math.min(this.bestSector[k], time); }
  }

  /** Across the finish line. */
  private line(e: Entry, at: number) {
    const race = this.setup.mode === "race";
    if (e.timing) {
      const time = at - e.lapT;
      while (e.sectors.length < 3) this.sector(e, e.sectors.length, time - e.sectors.reduce((a, b) => a + b, 0));
      const lap: Lap = { n: e.mark, time, sectors: e.sectors, valid: e.valid, tyre: e.car.tyre }, best = e.valid && (!e.best || time < e.best.time), overall = e.valid && (!this.bestLap || time < this.bestLap.time);
      e.last = lap;
      e.log.push(lap);
      e.laps++;
      e.car.age++;
      if (best) { e.best = lap; e.bestTrace = e.trace.slice(); }
      if (overall) this.bestLap = { car: e.id, time };
      this.notes.push({ t: this.t, kind: "lap", car: e.id, lap, best, overall, at });
    }
    e.timing = true;
    e.lapT = at;
    const worn = Math.max(...e.car.wear);
    e.sectors = [];
    e.trace.fill(0);
    e.valid = true;
    e.mark++;
    if (race && !e.finished && (e.laps >= this.setup.laps || this.phase === "flag")) {
      if (this.rule && e.laps >= this.setup.laps && e.used.size < 2 && ![...e.used].some(isWet)) { e.fixed += 30; this.penalize(e, 30, "Only one kind of tyre used"); }
      e.finished = at + e.penalty;
      this.notes.push({ t: this.t, kind: "finish", car: e.id });
      if (this.phase === "run") { this.phase = "flag"; this.flagged = this.t; this.notes.push({ t: this.t, kind: "flag" }); }
    } else if (race) { this.strategy(e); e.tread = worn; e.puddle = this.weather.lineWater; }
    else if (!e.finished && this.setup.mode !== "trial" && (this.phase === "flag" || (this.setup.mode === "qualifying" && this.setup.laps > 0 && e.laps >= this.setup.laps))) {
      e.finished = at;
      this.rank();
      this.notes.push({ t: this.t, kind: "finish", car: e.id });
    }
  }

  /** The flap may open in a zone: always when driving alone, within a second of the car ahead in a race. */
  private drs(e: Entry, s: number) {
    const zones = this.track.facts.drs, race = this.setup.mode === "race";
    let inside = -1;
    zones.forEach((z, k) => {
      if (this.track.wrap(s - z.from) < this.track.wrap(z.to - z.from)) inside = k;
      const past = this.track.wrap(s - z.detect);
      if (race && past < 12 && e.drsZone !== k + 100) { e.drsZone = k + 100; e.drsNext = e.laps >= 1 && e.pos > 1 && e.interval < 1 && this.weather.wet < 0.12; }
    });
    const ok = inside >= 0 && this.weather.wet < 0.12 && !e.out && (!race || e.drsNext);
    if (ok && !e.drsOk) this.notes.push({ t: this.t, kind: "drs", car: e.id });
    if (!ok && e.drsOk && inside < 0) e.drsNext = false;
    e.drsOk = ok && (e.steered ? e.fed.brake : e.ai.out.brake) < 0.1;
  }

  /** Seconds left in practice or qualifying, or null when nobody counts them. */
  get left() { const m = this.setup.minutes; return this.setup.mode === "race" || this.setup.mode === "trial" || !m ? null : Math.max(0, m * 60 - this.t); }

  /** Positions and gaps. */
  private rank() {
    const race = this.setup.mode === "race", { order } = this;
    if (race) order.sort((a, b) => (a.finished && b.finished ? a.finished - b.finished : a.finished ? -1 : b.finished ? 1 : +a.out - +b.out || b.prog - a.prog));
    else order.sort((a, b) => (a.best?.time ?? 1e9) - (b.best?.time ?? 1e9) || a.id - b.id);
    order.forEach((e, i) => {
      e.pos = i + 1;
      if (!race) { e.gap = i && e.best && order[0].best ? e.best.time - order[0].best.time : 0; e.interval = i && e.best && order[i - 1].best ? e.best.time - order[i - 1].best!.time : 0; return; }
      e.gap = i ? this.behind(e, order[0]) : 0;
      e.interval = i ? this.behind(e, order[i - 1]) : 0;
    });
  }

  /** Seconds since `o` was where `e` is now. */
  behind(e: Entry, o: Entry) {
    if (e.finished && o.finished) return e.finished - o.finished;
    const p = e.piece, n = e.passed.length;
    if (o.piece - p >= n - 1) return Infinity;
    const at = o.passed[((p % n) + n) % n], mine = e.passed[((p % n) + n) % n];
    // before the first pieces are timed, judge by distance
    if (!at || !mine || at > mine) return Math.max(0, (o.prog - e.prog) / Math.max(20, e.car.speed));
    return mine - at;
  }

  /** Seconds ahead (-) or behind (+) the driver's own best lap here, or null. */
  delta(e: Entry) {
    if (!e.timing || !e.bestTrace) return null;
    const into = (e.prog - (e.mark - 1) * this.track.length) / PIECE, k = Math.floor(into);
    if (k < 1 || k + 1 >= e.bestTrace.length || !(e.bestTrace[k] > 0)) return null;
    const b = e.bestTrace[k] + ((e.bestTrace[k + 1] || e.bestTrace[k]) - e.bestTrace[k]) * (into - k);
    return this.t - e.lapT - b;
  }
}
const HELD: Controls = { ...idle(), brake: 1 };
