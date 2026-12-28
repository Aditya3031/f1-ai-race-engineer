/**
 * One session on one circuit: every car, the clock and the timing. The browser runs it
 * for driving alone or against the computer; the game server runs the same code when
 * people race each other, and there its word is final.
 */
import { ASSISTS, Car, idle, TICK, type Assists, type Controls } from "./car";
import { pair, walls } from "./collide";
import { Driver, HELP, profile } from "./driver";
import { Scene } from "./racecraft";
import { racer, teamOf, TEAMS, type Racer } from "./teams";
import type { Track } from "./track";
import type { Compound } from "./tyres";
import { Weather, type WeatherPlan } from "./weather";

export type Mode = "trial" | "practice" | "qualifying" | "race";
/** grid: standing still, lights: the five lights, run: green, flag: the winner is home, done: everybody is */
export type Phase = "grid" | "lights" | "run" | "flag" | "done";

export interface Seat { racer: number; human: boolean; assists?: Assists; tyre?: Compound }
export interface Setup {
  circuit: number;
  mode: Mode;
  laps: number;
  /** length of practice and qualifying */
  minutes: number;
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
export type Note =
  | { t: number; kind: "lap"; car: number; lap: Lap; best: boolean; overall: boolean }
  | { t: number; kind: "invalid" | "limits" | "contact" | "reset" | "out" | "drs" | "finish"; car: number; v?: number; other?: number }
  | { t: number; kind: "pit"; car: number; state: "called" | "cancelled" | "box" | "served" | "tyre" | "missed"; tyre?: Compound }
  | { t: number; kind: "penalty"; car: number; seconds: number; reason: string }
  | { t: number; kind: "lights" | "go" | "flag" | "end"; n?: number };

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
  pitRequested = false;
  pitService = 0;
  pitStops = 0;
  pitMissed = false;
  nextTyre: Compound = "MEDIUM";
  penalty = 0;
  pitSpeeding = false;
  /** time at each piece of the lap, for gaps and for the delta to the best lap */
  readonly passed: Float64Array;
  readonly trace: Float32Array;
  bestTrace: Float32Array | null = null;
  piece = 0;

  constructor(readonly id: number, readonly racer: Racer, readonly human: boolean, public assists: Assists, track: Track, seed: number, level: number) {
    const team = teamOf(racer.team);
    this.ai = new Driver(track, { ...racer.skill, pace: racer.skill.pace * team.pace * level }, seed + racer.number * 977 + 1);
    const n = Math.ceil(track.length / PIECE) + 1;
    this.passed = new Float64Array(n);
    this.trace = new Float32Array(n);
  }
  get number() { return this.racer.number; }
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
  private lightAt = 0;
  private hold = 0;
  private seed: number;

  constructor(readonly track: Track, readonly setup: Setup) {
    this.seed = setup.seed || 1;
    this.weather = new Weather(setup.weather, track.facts, track.line.lat);
    const f = track.facts, race = setup.mode === "race";
    this.entries = setup.seats.map((s, i) => {
      const r = racer(s.racer) ?? racer(1)!, e = new Entry(i, r, s.human, s.human ? (s.assists ?? ASSISTS.easy) : HELP, track, this.seed, setup.level), c = e.car;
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
    const { track } = this, i = e.car.mid.i, p = track.place(e.car.mid.s, Math.max(-track.c.right[i] + 1.6, Math.min(track.c.left[i] - 1.6, track.line.lat[i]))), { fuel, tyre, ers } = e.car, wear = [...e.car.wear], heat = [...e.car.core];
    e.car.put(track, p.x, p.y, p.yaw, 0);
    e.car.fuel = fuel;
    e.car.ers = ers;
    e.car.tyre = tyre;
    for (let k = 0; k < 4; k++) { e.car.wear[k] = wear[k]; e.car.core[k] = heat[k]; }
    e.ghost = 4;
    e.stuck = 0;
    e.valid = false;
    e.ai.sit(e.car);
    this.notes.push({ t: this.t, kind: "reset", car: e.id });
  }

  /** Call or cancel a stop. The driver must still enter the lane and stop in their own box. */
  requestPit(e: Entry) {
    if (this.setup.mode !== "race" || e.finished || e.out || e.pitService > 0) return;
    e.pitRequested = !e.pitRequested;
    this.notes.push({ t: this.t, kind: "pit", car: e.id, state: e.pitRequested ? "called" : "cancelled", tyre: e.nextTyre });
  }

  /** Change the compound the crew will fit at the next stop. */
  nextCompound(e: Entry) {
    if (this.setup.mode !== "race" || e.pitService > 0) return;
    const compounds: Compound[] = ["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"], i = compounds.indexOf(e.nextTyre);
    e.nextTyre = compounds[(i + 1) % compounds.length];
    this.notes.push({ t: this.t, kind: "pit", car: e.id, state: "tyre", tyre: e.nextTyre });
  }

  /** One sixtieth of a second. */
  step() {
    const { entries, track, weather } = this, race = this.setup.mode === "race";
    this.n++;
    this.t += TICK;
    if (this.n % 60 === 0) weather.step(1, entries.length * 0.7);
    this.start();
    const held = this.phase === "grid" || this.phase === "lights";
    if (this.n % 3 === 0) this.wakes();
    if (!held) this.racecraft();

    for (const e of entries) {
      if (e.out) continue;
      const c = e.car, k = e.human && !e.finished ? this.helped(e) : e.ai.drive(c);
      if (!e.human || e.finished) { k.drs = e.drsOk && k.throttle > 0.3; if (e.finished) e.ai.cap = Math.min(e.ai.cap, 45); }
      if (held) { HELD.up = k.up; HELD.down = k.down; HELD.steer = k.steer; HELD.throttle = 0; c.tick(HELD, e.assists, track, weather); c.vx = c.vy = c.yr = 0; continue; }
      if (e.pitService > 0) { k.steer = 0; k.throttle = 0; k.brake = 1; k.drs = false; }
      const drs = k.drs;
      k.drs = drs && e.drsOk;
      c.tick(k, e.assists, track, weather);
      k.drs = drs;
      walls(c, track);
      this.pit(e);
    }
    if (!held) for (let i = 0; i < entries.length; i++) for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i], b = entries[j];
      if (a.out || b.out || a.ghost > 0 || b.ghost > 0) continue;
      const v = pair(a.car, b.car);
      if (v > 1.5) this.notes.push({ t: this.t, kind: "contact", car: a.id, other: b.id, v });
    }
    for (const e of entries) if (!e.out) this.time(e, held);
    if (this.n % 6 === 0) this.rank();
    if (race && this.phase === "flag" && entries.every((e) => e.finished || e.out)) { this.phase = "done"; this.notes.push({ t: this.t, kind: "end" }); }
    if (this.notes.length > 400) this.notes.splice(0, 200);
  }

  /** Computer drivers look round: at whoever is close with every tick, for a better piece of road eight times a second. */
  private racecraft() {
    const { entries, scene } = this;
    entries.forEach((e, k) => scene.put(k, e.car, e.ai, e.prog, !e.out && e.ghost <= 0, e.human && !e.finished));
    entries.forEach((e, k) => {
      if (e.out || (e.human && !e.finished)) return;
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
  private start() {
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
    if (e.ghost > 0) e.ghost -= TICK;
    if (held) return;
    e.prog += ds;
    const p = Math.floor(e.prog / PIECE);
    if (p > e.piece) {
      e.piece = p;
      const k = ((p % e.passed.length) + e.passed.length) % e.passed.length;
      e.passed[k] = t;
    }
    const f = track.facts, into = e.prog - (e.mark - 1) * L;
    if (e.timing) {
      const k = Math.max(0, Math.min(e.trace.length - 1, Math.floor(into / PIECE)));
      if (into > 0) for (let q = k; q >= 0 && !(e.trace[q] > 0); q--) e.trace[q] = t - e.lapT;
      const q = e.sectors.length;
      if (q < 2 && into >= f.sectors[q]) this.sector(e, q, t - e.lapT - e.sectors.reduce((a, b) => a + b, 0));
    }
    if (e.prog >= e.mark * L && ds > 0) this.line(e, t - Math.min(TICK, (e.prog - e.mark * L) / Math.max(1, ds / TICK)));

    // all four wheels over the white line: that lap does not count
    const wide = c.on.every((w) => w.beyond > 0.02 && w.p < 0);
    if (wide) { e.wide += TICK; if (e.wide > 0.12 && e.wide - TICK <= 0.12) this.limits(e); } else e.wide = 0;

    this.drs(e, s);
    // cars that cannot help themselves
    if (Math.abs(c.mid.beyond) > 90 && c.mid.p < 0 && c.mid.beyond > 0) this.rescue(e);
    e.stuck = c.speed < 1.2 && !e.human ? e.stuck + TICK : 0;
    if (e.stuck > 6 || (!e.human && Math.abs(Math.cos(c.yaw) * track.c.centre.tx[c.mid.i] + Math.sin(c.yaw) * track.c.centre.ty[c.mid.i]) < 0.1 && c.speed < 3 && e.stuck > 2)) this.rescue(e);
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

  /** Pit speed enforcement and the player's stationary tyre change. */
  private pit(e: Entry) {
    const lane = this.track.c.pit;
    if (this.setup.mode !== "race" || !lane || e.out) return;
    const c = e.car, station = c.mid.p;
    if (e.pitService > 0) {
      e.pitService = Math.max(0, e.pitService - TICK);
      if (e.pitService === 0) {
        c.fit(e.nextTyre);
        c.wing = c.body = 1;
        e.pitStops++;
        e.pitRequested = false;
        this.notes.push({ t: this.t, kind: "pit", car: e.id, state: "served", tyre: e.nextTyre });
      }
      return;
    }
    if (station < 0) { e.pitSpeeding = false; e.pitMissed = false; return; }
    const metres = station * lane.step, [entry, exit] = this.track.facts.pitLimit;
    if (metres >= entry && metres <= exit) {
      if (c.speed > 22.35 && !e.pitSpeeding) {
        e.pitSpeeding = true;
        this.penalize(e, 5, "Pit lane speeding");
      }
    } else e.pitSpeeding = false;
    if (!e.pitRequested) return;
    const team = Math.max(0, TEAMS.findIndex((t) => t.name === e.racer.team));
    const box = this.track.boxS(team), delta = Math.abs(metres - box);
    if (e.pitRequested && metres > box + 3 && !e.pitMissed) {
      e.pitMissed = true;
      this.notes.push({ t: this.t, kind: "pit", car: e.id, state: "missed", tyre: e.nextTyre });
    }
    if (delta < 1.9 && Math.abs(c.mid.pitLat) < 1.2 && c.speed < 1.45 && e.fed.limiter) {
      e.pitService = 2.6;
      e.pitMissed = false;
      this.notes.push({ t: this.t, kind: "pit", car: e.id, state: "box", tyre: e.nextTyre });
    }
  }

  private sector(e: Entry, k: number, time: number) {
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
      this.notes.push({ t: this.t, kind: "lap", car: e.id, lap, best, overall });
    }
    e.timing = true;
    e.lapT = at;
    e.sectors = [];
    e.trace.fill(0);
    e.valid = true;
    e.mark++;
    if (race && !e.finished && (e.laps >= this.setup.laps || this.phase === "flag")) {
      e.finished = at + e.penalty;
      this.notes.push({ t: this.t, kind: "finish", car: e.id });
      if (this.phase === "run") { this.phase = "flag"; this.notes.push({ t: this.t, kind: "flag" }); }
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
    e.drsOk = ok && (e.human ? e.fed.brake : e.ai.out.brake) < 0.1;
  }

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
