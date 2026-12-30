/**
 * One session on one circuit: every car, the clock and the timing. The browser runs it
 * for driving alone or against the computer; the game server runs the same code when
 * people race each other, and there its word is final.
 */
import { density, ASSISTS, Car, CG, clicks, notch, H, idle, ORIGIN, SUB, TICK, type Assists, type Controls } from "./car";
import { pair, sweep, touched } from "./collide";
import { crippled, crush, fault, HANGS, partShape, WHEEL, Zone, type Fault } from "./damage";
import { quatOf, Rigid, spun } from "./rigid";
import { Driver, HELP, profile } from "./driver";
import { LONG, Scene } from "./racecraft";
import { codeOf, racer, teamOf, TEAMS, type Racer } from "./teams";
import { spot, type Spot, type Track } from "./track";
import { Control, type Flag } from "./control";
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
  /** the safety car comes out when a car is stranded; left out: yes */
  safety?: boolean;
  /** breakdowns and mistakes of the computer's drivers: 0 none, 1 as in reality */
  trouble?: number;
  seed: number;
}

export interface Lap { n: number; time: number; sectors: number[]; valid: boolean; tyre: Compound }
/** advice: the engineer would stop now; auto: the computer takes the wheel; out: it gives it back */
export type PitState = "called" | "advice" | "cancelled" | "auto" | "box" | "served" | "out" | "tyre" | "missed";
/** cheap: a stop costs less while everybody is slow */
export type Why = "plan" | "worn" | "damage" | "flat" | "weather" | "rule" | "cheap";
export type Note =
  | { t: number; kind: "lap"; car: number; lap: Lap; best: boolean; overall: boolean; /** when the next one began */ at: number }
  | { t: number; kind: "invalid" | "limits" | "contact" | "reset" | "out" | "drs" | "finish"; car: number; v?: number; other?: number }
  /** a part has come off; `id` tells it from the others lying about */
  | { t: number; kind: "lost"; car: number; part: number; id: number }
  /** a loose part has been knocked about or has come to rest: online, everybody has to see it in the same place */
  | { t: number; kind: "part"; id: number; part: number; of: number; at: number[] }
  /** and one that marshals have picked up */
  | { t: number; kind: "gone"; id: number }
  /** race control shows another flag, or says that the virtual safety car is about to end */
  | { t: number; kind: "control"; flag: Flag; ending?: boolean }
  /** passed another car where nobody may: the place has to be given back */
  | { t: number; kind: "swap"; car: number; other: number }
  | { t: number; kind: "burst"; car: number; wheel: number }
  /** this car goes no further */
  | { t: number; kind: "dead"; car: number; why: Fault }
  | { t: number; kind: "pit"; car: number; state: PitState; tyre: Compound; why?: Why; v?: number }
  | { t: number; kind: "penalty"; car: number; seconds: number; reason: string }
  /** a person's car has left its place on the grid, `v` seconds after the lights went out */
  | { t: number; kind: "launch"; car: number; v: number }
  | { t: number; kind: "lights" | "go" | "flag" | "end"; n?: number };

/** races of so many laps have to be driven on two kinds of dry tyre */
export const RULE_LAPS = 10;
/** Something that has come off a car. */
export interface Loose { id: number; part: number; car: number; body: Rigid; /** where it lies against the racing line */ on: Spot; /** when it came off, and when others were last told about it */ t: number; told: number; knocked: boolean; lies: boolean }
/** place, speed, attitude and turning of a part, as it is sent */
const written = (b: Rigid) => [b.x, b.y, b.z, b.vx, b.vy, b.vz, ...b.q, ...b.o].map((v) => Math.round(v * 1e4) / 1e4);
/** most parts lying about; the oldest are cleared away first */
const LITTER = 48;
/** where nothing is lost by a crash: seconds until the player gets a new car */
const ANEW = 7;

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
  /** when the car gave up, 0 while it goes, and why */
  dead = 0;
  why: Fault | null = null;
  /** too badly hurt to go on racing: on its way to the garage */
  limping = false;
  /** damage a stop has already been called for */
  hurt = 0;
  /** what is going to fail on this car, and after how many metres of the race */
  ails: { at: number; what: "engine" | "power" | "tyre" } | null = null;
  /** its place on the grid; how long the driver, or the launch control, needs after the lights; wheelspin the computer's drivers begin with, s */
  readonly slot = { x: 0, y: 0 };
  react = 0.2;
  spin = 0;
  /** too keen to wait for the lights */
  keen = false;
  jumped = false;
  /** when it got away, counted from the lights, s */
  launch: number | null = null;
  /** seconds in hand against the speed everybody has to keep to behind the safety car, and how long too few */
  slack = 0.35;
  rash = 0;
  /** the line crossing before which nobody may pass on a restart */
  held = 0;
  /** cars this one has to let by again, and since when; and where the others were a moment ago */
  readonly owes = new Map<number, number>();
  readonly near = new Map<number, number>();
  drsOk = false;
  drsZone = -1;
  /** within a second at the last detection line */
  drsNext = false;
  /** seconds during which it cannot touch other cars, after being put back */
  ghost = 0;
  /** how long all four wheels have been over the white line, s */
  wide = 0;
  strikes = 0;
  /** seconds spent in front of a car that is a lap ahead, right behind this one */
  blue = 0;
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
  get steered() { return this.human && !this.away && !this.finished && !this.auto && !this.pilot && !this.dead; }
  /** drives no further in this session */
  get retired() { return this.out || this.dead > 0; }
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
  readonly control: Control;
  /** what has come off cars and lies about */
  readonly loose: Loose[] = [];
  private litter = 0;
  private lightAt = 0;
  private flagged = 0;
  private hold = 0;
  private seed: number;
  /** two kinds of dry tyre have to be used */
  readonly rule: boolean;

  constructor(readonly track: Track, readonly setup: Setup) {
    this.rule = setup.mode === "race" && (setup.rule ?? setup.laps >= RULE_LAPS);
    this.seed = setup.seed || 1;
    this.weather = new Weather(setup.weather, track.facts, track.line.lat, track.c.file.altitude_m);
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
    probe.rho = density(this.weather);
    this.ideal = profile(track, probe, 0.97, f.grip * 0.98);
    this.scene = new Scene(this.entries.length + 1, track, this.ideal.limit, 0.97 * 0.98 * f.grip);
    this.lane = track.c.pit ? new PitLane(track, this.ideal.v) : null;
    this.control = new Control(this);
    if (race && this.lane) for (const e of this.entries) {
      const chosen = setup.seats[e.id].tyre;
      this.plan(e, chosen ?? null);
      if (!chosen && this.weather.wet <= 0.08 && e.plan.length) e.car.fit(e.plan[0].tyre);
      e.nextTyre = e.plan[1]?.tyre ?? (e.car.tyre === "HARD" ? "MEDIUM" : "HARD");
    }
    const risk = setup.trouble ?? 0;
    if (risk) for (const e of this.entries) if (!e.human) {
      e.ai.slips = risk;
      if (!race || setup.damage < 0.9 || this.rand() > 0.035 * risk) continue;
      const k = this.rand();
      e.ails = { at: (0.06 + 0.88 * this.rand()) * setup.laps * track.length, what: k < 0.4 ? "engine" : k < 0.75 ? "power" : "tyre" };
    }
    for (const e of this.entries) { e.used.add(e.car.tyre); e.manual = e.human && e.assists.slow === 0 && e.assists.lean === 0; }
    this.phase = race ? "grid" : "run";
    if (race) this.entries.forEach((e, i) => { const g = track.gridSlot(i); this.set(e, g.x, g.y, g.yaw, 0); e.mark = 1; e.ai.sit(e.car); e.slot.x = e.car.x; e.slot.y = e.car.y; if (!e.human) this.nerve(e, risk); });
    else this.entries.forEach((e, i) => this.roll(e, this.runup() + i * 90));
    this.lightAt = 3.5;
    this.rank();
  }

  /** a crash here has a price: in a race and in qualifying */
  get counts() { return this.setup.mode === "race" || this.setup.mode === "qualifying"; }

  /** 0 .. 1, the same on every run of the same race */
  chance() { return this.rand(); }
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

  /** Nobody gets away in the same way twice: some are half asleep, some spin their wheels, very few cannot wait. */
  private nerve(e: Entry, risk: number) {
    const a = this.rand(), b = this.rand(), c = this.rand();
    e.react = 0.19 + 0.15 * a * a + (b > 0.94 ? 0.22 : 0);
    e.spin = c < 0.55 ? 0 : (c - 0.55) * 1.6;
    e.keen = this.rand() < 0.006 * risk;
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
    const lane = e.pilot && e.pilot.phase !== "box" ? e.pilot : null;
    if ((e.pilot && !lane) || e.out || (e.dead && this.counts)) return;
    // only where a result is at stake do dents stay
    if (!this.counts || !this.setup.damage) { e.car.repair(); e.dead = 0; e.why = null; e.limping = false; }
    const { track } = this, i = e.car.mid.i, p = track.place(e.car.mid.s, Math.max(-track.c.right[i] + 1.6, Math.min(track.c.left[i] - 1.6, track.line.lat[i]))), { fuel, tyre, ers } = e.car, wear = [...e.car.wear], heat = [...e.car.core];
    if (lane) { const w = lane.lane, j = Math.max(0, Math.min(w.n - 1, Math.round(lane.m / 2) + 1)); p.x = w.x[j]; p.y = w.y[j]; p.yaw = Math.atan2(w.ty[j], w.tx[j]); }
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
    if (!this.lane || this.setup.mode === "trial" || e.finished || e.retired || e.pilot || e.auto) return;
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
    if (!held) this.control.step();
    if (!held) this.racecraft();

    for (const e of entries) {
      if (e.out) continue;
      if (!held) this.pits(e);
      this.move(e, held);
      if (race && e.launch === null) this.leaves(e, held);
    }
    if (!held) for (let i = 0; i < entries.length; i++) for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i], b = entries[j];
      if (a.out || b.out || a.ghost > 0 || b.ghost > 0) continue;
      const v = pair(a.car, b.car);
      if (v > 1.5) { this.notes.push({ t: this.t, kind: "contact", car: a.id, other: b.id, v }); this.cut(a, b, v); }
    }
    const sc = this.control.safety;
    if (sc?.shown) { sc.step(this.control.flag !== "sc" && this.control.flag !== "vsc"); for (const e of entries) if (!e.out && e.ghost <= 0) pair(e.car, sc.car); }
    this.parts();
    for (const e of entries) if (!e.out) { this.health(e); this.time(e, held); }
    if (this.n % 6 === 0) this.rank();
    // time is up: laps already begun still count
    if (!race && this.phase === "run" && this.setup.mode !== "trial" && this.setup.minutes > 0 && this.t >= this.setup.minutes * 60) { this.phase = "flag"; this.flagged = this.t; this.notes.push({ t: this.t, kind: "flag" }); }
    if ((this.phase === "flag" && this.t > this.flagged + 1.5 * this.ideal.time + 30) || ((this.phase === "flag" || this.phase === "run") && entries.every((e) => e.finished || e.out || (e.dead && this.counts && this.t - e.dead > 6)))) { this.phase = "done"; this.rank(); this.notes.push({ t: this.t, kind: "end" }); }
    if (this.notes.length > 400) this.notes.splice(0, 200);
  }

  /**
   * Does this car still stand on the grid? Everybody needs a moment after the lights have gone out. With help the
   * car is held until then; without it the driver holds it with the brake and lets go. Only the car's place and
   * the time decide, so that a player's browser and the server agree.
   */
  private waits(e: Entry, k: Controls, held: boolean, since: number, mine: boolean) {
    const c = e.car, d = Math.hypot(c.x - e.slot.x, c.y - e.slot.y), alone = mine && !e.assists.tc, still = k.brake > 0.1 || k.throttle < 0.05;
    if (held) return d > CREEP || (alone ? still : mine || !e.keen || this.lights < 5 || this.t < this.lightAt + 4.25);
    if (c.speed > 0.05 || d > 0.02) return false;
    return alone ? still : since < e.react || (mine && k.throttle < 0.1);
  }
  /** The moment a car leaves its place, or creeps out of it too early. */
  private leaves(e: Entry, held: boolean) {
    const c = e.car, d = Math.hypot(c.x - e.slot.x, c.y - e.slot.y);
    if (held) { if (d > CREEP && !e.jumped) { e.jumped = true; this.penalize(e, 5, "Jump start"); } return; }
    if (c.speed < 0.05 && d < 0.02) return;
    e.launch = this.t - this.green;
    if (e.human) this.notes.push({ t: this.t, kind: "launch", car: e.id, v: e.launch });
  }

  /** One car, one tick. A player's own browser does this for their car alone, ahead of the server; `t` is the time of that tick. */
  move(e: Entry, held: boolean, t = this.t) {
    const { track, weather } = this, c = e.car;
    if (e.dead) { c.tick(this.coast(e), HELP, track, weather, true); return; }
    const mine = e.steered, k = e.pilot ? e.pilot.drive(c, this.behindInLane(e, e.pilot)) : mine ? this.helped(e) : e.ai.drive(c), since = t - this.green, start = held || (since < 60 && this.setup.mode === "race"), help = mine ? e.assists : start && since < e.react + e.spin ? SPIN : HELP;
    // presses while the computer has the wheel must not count later
    if (!mine && e.human) { k.up = e.ctl.up & 255; k.down = e.ctl.down & 255; }
    if (e.pilot) k.drs = false;
    else if (!mine) { k.drs = e.drsOk && k.throttle > 0.3; if (e.finished) e.ai.cap = Math.min(e.ai.cap, 45); }
    if (start && this.waits(e, k, held, since, mine)) {
      const { x, y } = c;
      HELD.up = k.up; HELD.down = k.down; HELD.steer = k.steer;
      // the engine follows the throttle; the others let theirs sing as well
      HELD.throttle = mine ? k.throttle : this.phase === "grid" ? 0.45 * Math.max(0, Math.sin(t * 2.1 + e.id * 1.7)) ** 8 : 0.62 + 0.1 * Math.sin(t * 7 + e.id * 2.4);
      c.neutral = true;
      c.tick(HELD, help, track, weather);
      c.neutral = false;
      c.x = x; c.y = y;
      c.vx = c.vy = c.yr = 0;
      return;
    }
    const drs = k.drs;
    k.drs = drs && e.drsOk;
    c.tick(k, help, track, weather, !e.pilot);
    k.drs = drs;
  }

  /** The engine is off, but as long as the car rolls on four wheels it can be steered out of the way. */
  private coast(e: Entry): Controls {
    const c = e.car;
    if (c.thrown || c.lost >= WHEEL || c.speed < 1.5 || (e.why !== "engine" && e.why !== "fuel" && e.why !== "wing")) return DEAD;
    if (e.human && !e.away && !e.finished) { const k = this.helped(e); k.throttle = 0; return k; }
    const { track } = this, on = e.ai.where(c), { line } = track, room = (i: number, side: number) => (side > 0 ? track.c.roomL : track.c.roomR)[i];
    // to whichever side has more room beside the road, and stop there
    if (e.ai.bound === null) { const i = track.at(c.mid.s + c.speed * 3); e.ai.bound = room(i, 1) - (line.left[i] < line.right[i] ? 0 : 6) > room(i, -1) - (line.left[i] < line.right[i] ? 6 : 0) ? 1 : -1; }
    e.ai.hurry = true;
    const side = e.ai.bound, off = (e.ai.stray = Math.min(7, 0.7 * room(on.i, side)));
    e.ai.goal = side > 0 ? line.left[on.i] + off : -line.right[on.i] - off;
    const k = e.ai.drive(c);
    k.throttle = 0;
    k.brake = Math.max(k.brake, Math.abs(on.d - e.ai.goal) < 1.5 || this.t - e.dead > (c.mid.beyond > 1.5 ? 12 : 24) ? 0.4 : c.speed > 45 ? 0.12 : 0);
    return k;
  }

  /** Computer drivers look round: at whoever is close with every tick, for a better piece of road eight times a second. */
  private racecraft() {
    const { entries, scene } = this;
    // debris that has come to rest where people drive
    if (this.n % 8 === 0) {
      scene.litter.length = 0;
      for (const { body: b, part, on } of this.loose) { this.track.beside(b.x, b.y, on); if (Math.abs(on.d) < 14 && b.z < 1.5 + this.track.c.centre.z[on.i]) scene.litter.push({ i: on.i, s: on.s, d: on.d, v: b.vx * on.tx + b.vy * on.ty, w: b.vy * on.tx - b.vx * on.ty, r: part >= WHEEL ? 0.45 : 0.55 }); }
      // and cars that stand in the way
      if (this.t > this.green + 15) for (const e of entries) if (!e.out && !e.pilot && e.car.speed < 7) { const on = e.ai.where(e.car), v = e.car; scene.litter.push({ i: on.i, s: on.s, d: on.d, v: v.vx * on.tx + v.vy * on.ty, w: 0, r: 1 + 1.9 * Math.abs(Math.sin(v.yaw) * on.tx - Math.cos(v.yaw) * on.ty) }); }
    }
    entries.forEach((e, k) => scene.put(k, e.car, e.ai, e.prog, !e.out && e.ghost <= 0, e.steered, !!e.pilot && e.pilot.m > this.lane!.end - 90));
    if (this.n % 30 === 0) this.moods();
    // the safety car is one more on the road
    const sc = this.control.safety, m = entries.length;
    if (sc?.shown) {
      scene.put(m, sc.car, sc.ai, (this.control.first?.prog ?? 0) + 40, sc.onRoad, false, true);
      if (!sc.pilot) { sc.ai.craft.room(m, scene, TICK); if ((this.n + m) % 8 === 0) sc.ai.craft.choose(m, scene); }
    } else scene.solid[m] = 0;
    entries.forEach((e, k) => {
      if (e.out || e.pilot || e.steered) return;
      if (e.dead) { if (e.car.speed > 3 && !e.car.thrown && e.car.lost < WHEEL) e.ai.craft.room(k, scene, TICK); return; }
      e.ai.craft.room(k, scene, TICK);
      if ((this.n + k) % 8 === 0) e.ai.craft.choose(k, scene);
    });
  }

  // ------------------------------------------------------------------ damage

  /** The edge of a front wing against somebody's tyre can cut it open. */
  private cut(a: Entry, b: Entry, v: number) {
    if (!this.setup.damage || v < 2) return;
    const wheel = (z: Zone) => (z >= Zone.Wheel0 && z <= Zone.Wheel3 ? z - Zone.Wheel0 : -1), wing = (z: Zone) => z === Zone.WingL || z === Zone.WingR;
    for (const [z, y, e] of [[touched.a, touched.b, b], [touched.b, touched.a, a]] as const) {
      const w = wheel(y);
      if (wing(z) && w >= 0 && this.rand() < (0.06 + 0.035 * v) * this.setup.damage) this.burst(e, w);
    }
  }
  private burst(e: Entry, wheel: number) {
    if (e.car.flat[wheel] || e.car.lost & (WHEEL << wheel)) return;
    e.car.flat[wheel] = 0.04;
    this.notes.push({ t: this.t, kind: "burst", car: e.id, wheel });
  }

  /** What has broken off since the last tick goes its own way; what lies on the road is in everybody's. */
  private parts() {
    const { entries, loose } = this;
    for (const e of entries) for (const part of e.car.shed.splice(0)) {
      if (part >= WHEEL && e.car.lost & ((part / WHEEL) * HANGS)) continue;
      const l = this.shedding(e, part);
      loose.push(l);
      this.notes.push({ t: this.t, kind: "lost", car: e.id, part, id: l.id }, this.written(l));
    }
    if (loose.length > LITTER) loose.splice(0, loose.length - LITTER);
    this.drift(true);
  }
  private written = (l: Loose): Note => ({ t: this.t, kind: "part", id: l.id, part: l.part, of: l.car, at: written(l.body) });
  /** where everything lies, for somebody who has just arrived */
  strewn() { return this.loose.map(this.written); }

  /** Loose parts, one tick on. Only where the race is decided do they hurt anybody. */
  drift(real: boolean) {
    for (const l of this.loose) {
      const b = l.body;
      for (let k = 0; k < SUB && !b.rest; k++) b.step(H, this.track);
      if (this.t - l.t > 0.35) for (const e of this.entries) {
        if (e.out || e.pilot || Math.abs(b.x - e.car.x) > 4 || Math.abs(b.y - e.car.y) > 4) continue;
        const v = sweep(e.car, b, l.part >= WHEEL ? 0.3 : 0.28);
        if (v > 0.5) l.knocked = true;
        if (real && v > 4 && this.setup.damage) this.struck(e, l, v);
      }
      if (real && ((l.knocked && this.t - l.told > 0.12) || (b.rest && !l.lies))) { l.told = this.t; l.knocked = false; this.notes.push(this.written(l)); }
      l.lies = b.rest;
    }
  }
  /** Online: the server's word about a part, `ago` ticks old. */
  lay(n: Extract<Note, { kind: "part" }>, ago: number) {
    let l = this.loose.find((q) => q.id === n.id);
    if (!l) {
      this.loose.push((l = { id: n.id, part: n.part, car: n.of, body: new Rigid(partShape(n.part).shape), on: { ...spot(), i: 0 }, t: this.t - ago * TICK, told: 0, knocked: false, lies: false }));
      if (this.loose.length > LITTER) this.loose.splice(0, this.loose.length - LITTER);
    }
    const b = l.body, a = n.at;
    [b.x, b.y, b.z, b.vx, b.vy, b.vz] = a;
    const q = 1 / Math.hypot(a[6], a[7], a[8], a[9]);
    for (let i = 0; i < 4; i++) b.q[i] = a[6 + i] * q;
    for (let i = 0; i < 3; i++) b.o[i] = a[10 + i];
    b.still = 0;
    // no speed at all: it has come to rest
    b.rest = !(a[3] || a[4] || a[5] || a[10] || a[11] || a[12]);
    for (let k = Math.min(60, ago) * SUB; k > 0 && !b.rest; k--) b.step(H, this.track);
  }
  /** Driving into a loose wheel breaks things; driving over carbon cuts tyres. */
  private struck(e: Entry, l: Loose, v: number) {
    const c = e.car, x = c.hitX, y = c.hitY, side = y > 0 ? 0 : 1, wheel = l.part >= WHEEL;
    if (x > 1.9) crush(c, side ? Zone.WingR : Zone.WingL, v * (wheel ? 0.011 : 0.0035), v, x, -1, 0);
    if (wheel && Math.abs(y) > 0.5 && v > 18) crush(c, (Zone.Wheel0 + side + (x < 0 ? 2 : 0)) as Zone, (v - 18) * 0.005, v, x, -1, 0);
    if (Math.abs(y) > 0.45 && this.rand() < (wheel ? 0.12 : 0.2)) this.burst(e, side + (this.rand() < 0.5 ? 2 : 0));
  }
  private shedding(e: Entry, part: number): Loose {
    const c = e.car, t = c.thrown, { at, shape } = partShape(part), b = new Rigid(shape), q = t ? t.q : quatOf(c.yaw, c.pitch, c.roll), up = spun(q, 0, 0, CG, [0, 0, 0]), r = () => this.rand() * 2 - 1;
    const p = spun(q, at[0] + ORIGIN, at[1], at[2] - CG, [0, 0, 0]), w = t ? t.o : spun(q, c.rr, -c.pr, c.yr, [0, 0, 0]), wheel = part >= WHEEL;
    for (let i = 0; i < 4; i++) b.q[i] = q[i];
    b.x = c.x + up[0] + p[0]; b.y = c.y + up[1] + p[1]; b.z = c.z + up[2] + p[2];
    b.vx = c.vx + w[1] * p[2] - w[2] * p[1]; b.vy = c.vy + w[2] * p[0] - w[0] * p[2]; b.vz = c.vz + w[0] * p[1] - w[1] * p[0];
    // the blow throws it up and outwards; a wheel goes on turning
    const out = spun(q, 0, Math.sign(at[1]) || r(), 0, [0, 0, 0]), kick = Math.min(5, 1 + c.hit * 0.22);
    b.vx += out[0] * kick * (0.5 + 0.5 * this.rand()) + r() * 1.2; b.vy += out[1] * kick * (0.5 + 0.5 * this.rand()) + r() * 1.2; b.vz += (wheel ? 1.2 : 2) + this.rand() * kick * 0.8;
    const turn = spun(q, wheel ? r() * 2 : r() * 9, wheel ? Math.max(6, c.u / 0.36) : r() * 11, r() * (wheel ? 3 : 9), [0, 0, 0]);
    for (let i = 0; i < 3; i++) b.o[i] = turn[i];
    return { id: ++this.litter, part, car: e.id, body: b, on: { ...spot(), i: Math.max(0, c.mid.i) }, t: this.t, told: this.t, knocked: false, lies: false };
  }

  /** Can this car go on? A wreck stays where it is until it is taken away. */
  private health(e: Entry) {
    const c = e.car;
    if (e.dead) { if (c.speed < 0.5 && (this.counts ? this.control.tow(e) : this.t - e.dead > ANEW)) this.tow(e); return; }
    if (e.ails && e.prog > e.ails.at && !e.pilot && !e.finished) {
      const { what } = e.ails;
      e.ails = null;
      // it stops, it gets home slowly, or it needs new tyres
      if (what === "tyre") this.burst(e, Math.floor(this.rand() * 4)); else c.power = Math.min(c.power, what === "engine" ? 0 : 0.42);
    }
    const why = fault(c);
    if (why && !e.finished) {
      // with damage off nothing ends a race
      if (this.setup.damage < 0.9) { if (why === "over") this.rescue(e); return; }
      e.dead = this.t;
      e.why = why;
      c.dead = true;
      e.pitRequested = e.auto = false;
      e.ai.bound = null;
      this.notes.push({ t: this.t, kind: "dead", car: e.id, why });
    } else if (!e.human && !e.limping && crippled(c)) e.limping = true;
  }
  private tow(e: Entry) {
    if (this.counts) { e.out = true; this.notes.push({ t: this.t, kind: "out", car: e.id }); } else this.rescue(e);
  }

  /** What reaches the car when a person drives: their controls, made safe, with the help they asked for. */
  private helped(e: Entry): Controls {
    const c = e.ctl, k = e.fed, share = (v: number, lo: number) => (v >= lo && v <= 1 ? v : v > 1 ? 1 : v < lo ? lo : 0);
    k.steer = share(c.steer, -1);
    k.throttle = share(c.throttle, 0);
    k.brake = share(c.brake, 0);
    k.up = c.up & 255; k.down = c.down & 255;
    k.drs = !!c.drs; k.limiter = !!c.limiter; k.reverse = !!c.reverse;
    k.bal = clicks(c.bal); k.diff = notch(c.diff); k.coast = notch(c.coast);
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
        const dx = o.car.px - c.px, dy = o.car.py - c.py, cs = Math.cos(o.car.yaw), sn = Math.sin(o.car.yaw), back = dx * cs + dy * sn, side = Math.abs(-dx * sn + dy * cs + ((c.wy * cs - c.wx * sn) * back) / o.car.speed); // the wind blows the wake aside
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
    const wide = !e.dead && c.on.every((w) => w.beyond > 0.02 && w.p < 0);
    if (wide) { e.wide += TICK; if (e.wide > 0.12 && e.wide - TICK <= 0.12) this.limits(e); } else e.wide = 0;

    this.drs(e, s);
    // cars that cannot help themselves
    if (e.dead) return;
    if (!e.pilot && Math.abs(c.mid.beyond) > 90 && c.mid.p < 0 && c.mid.beyond > 0) this.rescue(e);
    // in the pits only who wants to go and cannot: against a wall, with everybody else behind
    e.stuck = (e.pilot ? c.speed < 0.6 && e.pilot.phase !== "box" && e.pilot.out.throttle > 0.4 : c.speed < 1.2 && !e.steered) ? e.stuck + TICK : 0;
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
    if (this.setup.mode === "race" && e.car.speed > 25 && !e.limping) {
      e.strikes++;
      this.notes.push({ t: this.t, kind: "limits", car: e.id, v: e.strikes });
      if (e.strikes % 3 === 0) this.penalize(e, 5, "Track limits");
    }
  }

  /** The stewards' word. */
  fine(e: Entry, seconds: number, reason: string) { this.penalize(e, seconds, reason); }
  private penalize(e: Entry, seconds: number, reason: string) {
    e.penalty += seconds;
    this.notes.push({ t: this.t, kind: "penalty", car: e.id, seconds, reason });
  }

  // ------------------------------------------------------------------ pit lane

  /** Calls, the way in, the stop and the way out. Every tick, before anybody drives. */
  private pits(e: Entry) {
    const { lane, track } = this, c = e.car, there = e.human && !e.away;
    if (!lane || e.retired) return;
    const p = e.pilot;
    if (p) {
      p.taken = p.phase === "in" && this.entries.some((o) => o !== e && o.pilot && o.pilot.team === p.team && (o.pilot.phase === "box" || (o.pilot.phase === "in" ? o.pilot.m > p.m : o.pilot.m > p.m && o.pilot.m < p.box + 8)));
      if (p.arrived(c)) {
        p.phase = "box";
        this.service(e, p);
        this.say(e, "box");
      } else if (p.phase === "in" && p.m > p.box + 5 && c.speed < 3) {
        // slid past its crew: drive on and try again next time round
        p.phase = "out";
        this.say(e, "missed");
      } else if (p.phase === "box" && p.serve() && (this.free(e, p) || (p.held += TICK) > 12)) {
        // nobody waits for ever: after so long the others are driven through
        if (p.held > 12) e.ghost = 5;
        // what is bent cannot be put right in a pit stop: the car goes into the garage
        if (!e.human && e.limping) { e.why = "bent"; e.out = true; e.pilot = null; this.notes.push({ t: this.t, kind: "out", car: e.id }); return; }
        c.fit(e.nextTyre, isWet(e.nextTyre) ? 62 : 82);
        c.mend();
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
    // what has broken since the lap began cannot wait for the next one, if there is still time to come in
    const hurt = (Math.max(...c.flat) > 0.3 ? 1 : 0) + (c.wing < 0.72 ? 2 : 0) + (e.limping ? 4 : 0);
    if (hurt & ~e.hurt && !e.pitRequested && !e.finished && this.phase === "run" && this.t > this.green + 5 && (far > lane.approach + 60 || far < -500)) { e.hurt = hurt; this.strategy(e); } else if (hurt < e.hurt) e.hurt = hurt;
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
  private service(e: Entry, p: Pilot) {
    let t = 2.05 + 1.5 * this.rand() ** 3;
    p.wait = 0;
    if (!e.human && e.limping) { p.left = p.work = t; return; }
    if (this.rand() < 0.045) t += 1.5 + 3 * this.rand();
    if (e.car.wing < 0.97) t += 4.5;
    if (e.car.body < 0.9) t += 2.5;
    const owed = e.penalty - e.fixed;
    if (owed > 0) { t += owed; e.penalty -= owed; e.served += owed; p.wait = owed; }
    p.left = p.work = t;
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
    if (!lane || setup.mode !== "race" || after < 1 || e.finished || e.retired) return null;
    const cond = this.conditions(after), wear = Math.max(...c.wear), wet = isWet(c.tyre), wetNow = weather.lineWater;
    // the stop is a lap away: how wet will the line be by then, and a lap later, if it goes on like this?
    const trend = Math.min(0, wetNow - e.puddle), water = weather.rain > 0.1 ? Math.min(0.5, wetNow + weather.rain * 0.12) : Math.max(0, wetNow + trend), later = weather.rain > 0.1 ? water : Math.max(0, water + trend);
    const best = suits(c.tyre, wear, water, cond.lap, after, cond), dry = (["SOFT", "MEDIUM", "HARD"] as Compound[]).map((t) => ({ t, k: cost(t, after, cond) })).sort((a, b) => a.k - b.k);
    // two kinds of dry tyre have to be used in a longer dry race
    const need = cond.rule && ![...e.used].some(isWet) && e.used.size < 2, fresh = (need ? dry.find((d) => !e.used.has(d.t)) ?? dry[0] : dry[0]).t;
    const fit = water > 0.09 ? best.tyre : fresh;
    if (isWet(best.tyre) !== wet || (wet && best.tyre !== c.tyre)) { if (best.gain * Math.min(after, 6) > lane.loss * 0.8) return { tyre: isWet(best.tyre) ? best.tyre : fresh, why: "weather" }; }
    if (!e.human && e.limping) return { tyre: fit, why: "damage" };
    if (Math.max(...c.flat) > 0.3) return { tyre: fit, why: "flat" };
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

  /** Tyres for the rest of the race when a stop is made now. */
  cheapest(e: Entry, after: number): Compound {
    const cond = this.conditions(after), dry = (["SOFT", "MEDIUM", "HARD"] as Compound[]).map((t) => ({ t, k: cost(t, after, cond) })).sort((a, b) => a.k - b.k);
    return (cond.rule && e.used.size < 2 ? dry.find((d) => !e.used.has(d.t)) ?? dry[0] : dry[0]).t;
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
    const ok = inside >= 0 && this.weather.wet < 0.12 && !e.retired && (!race || (e.drsNext && this.control.racing && e.laps >= this.control.free && !e.ai.file));
    if (ok && !e.drsOk) this.notes.push({ t: this.t, kind: "drs", car: e.id });
    if (!ok && e.drsOk && inside < 0) e.drsNext = false;
    e.drsOk = ok && (e.steered ? e.fed.brake : e.ai.out.brake) < 0.1;
  }

  /** Seconds left in practice or qualifying, or null when nobody counts them. */
  get left() { const m = this.setup.minutes; return this.setup.mode === "race" || this.setup.mode === "trial" || !m ? null : Math.max(0, m * 60 - this.t); }

  /** Who is about to lap this car: blue flags are waved while there is somebody. */
  lapping(e: Entry): Entry | null {
    const L = this.track.length, near = 16 + e.car.speed * 0.8;
    if (e.retired || e.finished || e.pilot) return null;
    for (const o of this.entries) {
      if (o === e || o.retired || o.pilot || o.dead || o.prog - e.prog < 0.6 * L) continue;
      const back = this.track.gap(o.car.mid.s, e.car.mid.s);
      if (back > 0 && back < near && o.car.speed > e.car.speed - 8) return o;
    }
    return null;
  }

  /**
   * Who drives flat out and who saves tyres: whoever leads with room behind goes no faster than it has to,
   * whoever sees somebody ahead goes after them, and towards the end everybody gives everything.
   */
  private moods() {
    const { order, setup } = this, race = setup.mode === "race" && this.phase === "run", last = Math.max(1, Math.round(setup.laps * 0.15));
    for (const e of order) {
      const o = race ? this.lapping(e) : null;
      e.ai.yields = !!o;
      if (!o || !this.control.racing) { e.blue = Math.max(0, e.blue - 0.25); continue; }
      const was = e.blue;
      e.blue += 0.5;
      if (was < IGNORED && e.blue >= IGNORED) { this.penalize(e, 5, "Ignoring blue flags"); e.blue = 0; }
    }
    order.forEach((e, i) => {
      if (!race || e.laps < 1 || setup.laps - e.laps <= last || e.retired) { e.ai.calm = 0; return; }
      const next = order.slice(i + 1).find((o) => !o.retired), back = next ? this.behind(next, e) : 99, safe = Math.max(0, Math.min(1, (back - 1.3) / 1.2)), far = i ? e.interval : 99;
      e.ai.calm = safe * (far > 12 ? 1 : far > 7 ? 0.5 : 0);
    });
  }

  /** Positions and gaps. */
  private rank() {
    const race = this.setup.mode === "race", { order } = this;
    if (race) order.sort((a, b) => (a.finished && b.finished ? a.finished - b.finished : a.finished ? -1 : b.finished ? 1 : +a.retired - +b.retired || b.prog - a.prog));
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
/** seconds in the way of a car that laps this one before race control has had enough */
const IGNORED = 14;
const HELD: Controls = { ...idle(), brake: 1 };
/** wheels that spin for a moment */
const SPIN: Assists = { ...HELP, tc: 0 };
/** metres a car may move on the grid before it has jumped the start */
const CREEP = 0.15;
/** nobody drives any more, but the brakes still work */
const DEAD: Controls = { ...idle(), brake: 0.3 };
