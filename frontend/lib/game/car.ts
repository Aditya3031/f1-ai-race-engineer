/**
 * One car: four tyres, springs, wings, engine, gearbox, brakes and batteries.
 *
 * The body moves freely over the ground (x, y, yaw) and rides on its springs (height,
 * pitch, roll). Each tyre is pressed on the ground by its spring and pushes back with
 * what its slip, temperature, wear and the surface allow. Nothing here knows about the
 * screen or the network. Time advances in fixed steps: 60 ticks a second, four steps each.
 *
 * Car frame: +x forward, +y left. Wheels in the order front left, front right, rear
 * left, rear right. SI units unless a name says otherwise. Figures are those of a 2025
 * Formula 1 car as far as they are published, and tuned on the recorded laps beyond that.
 */
import { GRASS, GRAVEL, KERB, PAVED, touch, type Touch, type Track } from "./track";
import { curve, RUBBER, slipFor, tempGrip, waterGrip, wearGrip, type Compound } from "./tyres";

export const TICK = 1 / 60, SUB = 4, H = TICK / SUB;
const G = 9.81;
/** the car's drawn origin, midway between the axles, seen from its centre of gravity */
export const ORIGIN = 0.16;
const AF = 1.8 + ORIGIN, AR = 1.8 - ORIGIN, BASE = AF + AR;
const AX = [AF, AF, -AR, -AR], TY = [0.835, -0.835, 0.785, -0.785];
export const R = 0.36;
const DRY = 800, IYAW = 1050, IPITCH = 1000, IROLL = 170, CG = 0.3, IWHEEL = 1.35;
/** the wider rear tyres hold a little more */
const WIDE = [1, 1, 1.05, 1.05];
const KS = [190e3, 190e3, 172e3, 172e3], DS = [6400, 6400, 6200, 6200], BAR = [48e3, 56e3];
const C0 = [0, 1, 2, 3].map((i) => ((DRY + 40) * G * (i < 2 ? AR : AF)) / BASE / 2 / KS[i]);
/** slip that grips best: along (ratio) and across (tangent of the angle) */
export const KP = 0.105, AP = [0.118, 0.118, 0.098, 0.098];
const MU = 1.75, LOADS = 0.07, VMIN = 3.2;
const RHO = 1.2;
export const GEARS = [0, 14.6, 11.2, 9.1, 7.7, 6.7, 5.95, 5.35, 4.85], REVERSE = 15;
export const RPM_IDLE = 4500, RPM_MAX = 12500, RPM_SHIFT = 11900;
const ICE = 620e3, MGU = 120e3;
export const STORE = 4e6;
const BRAKE = 19500;

export interface Controls {
  /** -1 right .. 1 left */
  steer: number;
  throttle: number;
  brake: number;
  /** counts of presses, so none is lost between messages */
  up: number;
  down: number;
  drs: boolean;
  /** 0 recharge, 1 balanced, 2 overtake */
  ers: number;
  limiter: boolean;
  reverse: boolean;
}
export const idle = (): Controls => ({ steer: 0, throttle: 0, brake: 0, up: 0, down: 0, drs: false, ers: 1, limiter: false, reverse: false });

export interface Assists {
  /** 0 off, 1 some, 2 full */
  tc: number;
  abs: number;
  auto: boolean;
  /** 0..1 */
  stability: number;
  /** steers towards where the car is going, so letting go of the wheel straightens it */
  steering: number;
  /** leans the wheel towards the racing line while the driver does not, 0..1 */
  lean: number;
  /** brakes when the car is too fast for what comes, 0..1 */
  slow: number;
}
export const ASSISTS: Record<"easy" | "medium" | "hard", Assists> = {
  easy: { tc: 2, abs: 2, auto: true, stability: 1, steering: 1, lean: 0.7, slow: 0.75 },
  medium: { tc: 1, abs: 1, auto: true, stability: 0.6, steering: 1, lean: 0.35, slow: 0 },
  hard: { tc: 0, abs: 0, auto: false, stability: 0, steering: 0.5, lean: 0, slow: 0 },
};

/** Air around the car and light on the road, the same for everybody at one place. */
export interface Climate {
  air: number;
  track: number;
  /** grip and roughness of this tarmac, 1 = usual */
  grip: number;
  abrasion: number;
  /** water at a station, 0 dry .. 1 standing, by distance from the racing line */
  water(i: number, lat: number): number;
}

const NUM = ["x", "y", "z", "vx", "vy", "vz", "yaw", "yr", "pitch", "pr", "roll", "rr", "steer", "rpm", "gear", "shift", "want", "fuel", "ers", "flap", "wing", "body", "ups", "downs", "revT", "mode"] as const;
const ARR = ["w", "zg", "surf", "core", "wear", "disc"] as const;
export const STATE = NUM.length + ARR.length * 4;

export class Car {
  // --- state that has to travel between server and browser
  /** centre of gravity */
  x = 0; y = 0; z = 0;
  vx = 0; vy = 0; vz = 0;
  yaw = 0; yr = 0;
  /** nose up, left side up */
  pitch = 0; pr = 0; roll = 0; rr = 0;
  /** angle of the front wheels, + = left */
  steer = 0;
  rpm = RPM_IDLE;
  /** -1 reverse, 0 neutral, 1..8 */
  gear = 1;
  /** seconds left of a gear change, and the gear it goes to */
  shift = 0;
  want = 1;
  fuel = 30;
  /** joules in the battery */
  ers = STORE;
  /** DRS flap, 0 shut .. 1 open */
  flap = 0;
  /** front wing and floor, 1 = whole */
  wing = 1;
  body = 1;
  ups = 0; downs = 0;
  revT = 0;
  mode = 1;
  readonly w = new Float64Array(4);
  readonly zg = new Float64Array(4);
  /** tyre surface and inside, brake discs, degrees C; wear 0..1 */
  readonly surf = new Float64Array(4).fill(80);
  readonly core = new Float64Array(4).fill(80);
  readonly wear = new Float64Array(4);
  readonly disc = new Float64Array(4).fill(350);

  // --- the rest follows from it
  tyre: Compound = "MEDIUM";
  /** laps on this set */
  age = 0;
  /** 0 low .. 1 high */
  wingLevel = 0.5;
  bias = 0.56;
  readonly on: Touch[] = [touch(), touch(), touch(), touch()];
  readonly mid: Touch = touch();
  readonly load = new Float64Array(4);
  readonly squash = new Float64Array(4);
  /** slip against the best slip: over 1 the tyre slides */
  readonly slip = new Float64Array(4);
  readonly slipX = new Float64Array(4);
  readonly fx = new Float64Array(4);
  readonly fy = new Float64Array(4);
  private readonly heat = new Float64Array(4);
  private readonly grip = new Float64Array(4).fill(1);
  private readonly wetG = new Float64Array(4).fill(1);
  readonly water = new Float64Array(4);
  /** what the engine got after traction control, and the brakes after ABS */
  gas = 0; stop = 0;
  /** share of downforce and drag left by the cars ahead */
  down = 1; tow = 1;
  /** last collision: speed into the obstacle, and where on the car it hit */
  hit = 0; hitX = 0; hitY = 0;
  /** floor on the road, 0..1 */
  scrape = 0;
  accX = 0; accY = 0;
  /** tyre wear and fuel use, sped up for short races */
  pace = 1;
  burn = 1;
  damage = 1;
  /** joules recovered and used in this tick, for the display */
  flow = 0;

  get mass() { return DRY + this.fuel; }
  get speed() { return Math.hypot(this.vx, this.vy); }
  /** speed along the car */
  get u() { return this.vx * Math.cos(this.yaw) + this.vy * Math.sin(this.yaw); }
  get v() { return -this.vx * Math.sin(this.yaw) + this.vy * Math.cos(this.yaw); }
  /** midway between the axles */
  get px() { return this.x + Math.cos(this.yaw) * ORIGIN; }
  get py() { return this.y + Math.sin(this.yaw) * ORIGIN; }

  /** downforce and drag areas, m2 */
  get lift() { return (5.2 + 1.7 * this.wingLevel) * this.down * (1 - 0.13 * this.flap) * (0.7 + 0.3 * this.body); }
  get drag() { return (1.1 + 0.5 * this.wingLevel) * this.tow * (1 - 0.24 * this.flap) * (1.12 - 0.12 * this.body); }
  /** share of downforce on the front axle */
  get balance() { return 0.428 * (0.45 + 0.55 * this.wing) + (this.flap > 0.5 ? 0.02 : 0); }

  /** Forward pull at full throttle at a speed, m/s2, if the tyres can take it. */
  pull(u: number, ers = this.mode, drag = this.drag) {
    const el = this.ers < 5e4 || !ers ? 0 : ers === 2 ? MGU : MGU * Math.min(1, this.ers / 1.2e6) * Math.max(0, Math.min(1, (84 - u) / 14)) * 0.92;
    return Math.min(9 + 0.0022 * u * u, (0.93 * ICE + 0.955 * el) / Math.max(12, u) / this.mass) - (0.5 * RHO * drag * u * u) / this.mass - 0.15 - 4.5e-5 * u * u;
  }

  /** Put the car down at rest (or rolling at `v`). */
  put(track: Track, x: number, y: number, yaw: number, v = 0) {
    this.x = x - Math.cos(yaw) * ORIGIN;
    this.y = y - Math.sin(yaw) * ORIGIN;
    this.yaw = yaw;
    this.vx = Math.cos(yaw) * v;
    this.vy = Math.sin(yaw) * v;
    this.vz = this.yr = this.pr = this.rr = this.steer = this.shift = 0;
    for (const t of [...this.on, this.mid]) t.i = -1;
    let s = 0;
    for (let i = 0; i < 4; i++) {
      const c = Math.cos(yaw), n = Math.sin(yaw);
      track.probe(this.x + AX[i] * c - TY[i] * n, this.y + AX[i] * n + TY[i] * c, this.on[i]);
      s += this.zg[i] = this.on[i].z;
      this.w[i] = v / R;
    }
    this.pitch = ((this.zg[0] + this.zg[1]) - (this.zg[2] + this.zg[3])) / 2 / BASE;
    this.roll = ((this.zg[0] + this.zg[2]) - (this.zg[1] + this.zg[3])) / 2 / 1.62;
    this.z = s / 4 - this.pitch * (AF - AR) / 2;
    track.probe(this.px, this.py, this.mid);
    this.gear = this.want = v > 1 ? best(v) : 1;
    this.rpm = Math.max(RPM_IDLE, (v / R) * GEARS[this.gear] * 9.549);
    this.hit = 0;
  }

  /** How it sits on its springs against the ground under its wheels: height, nose up, left side up. */
  sits(): [number, number, number] {
    const g = this.zg, p = (g[0] + g[1] - g[2] - g[3]) / 2 / BASE, r = (g[0] + g[2] - g[1] - g[3]) / 2 / 1.62;
    return [this.z - (g[0] + g[1] + g[2] + g[3]) / 4 + (p * (AF - AR)) / 2, this.pitch - p, this.roll - r];
  }
  /** For a car whose place comes from elsewhere: puts its wheels on the ground there. */
  settle(track: Track, heave: number, pitch: number, roll: number) {
    const c = Math.cos(this.yaw), n = Math.sin(this.yaw), g = this.zg, w = this.u / R;
    for (let i = 0; i < 4; i++) {
      track.probe(this.x + AX[i] * c - TY[i] * n, this.y + AX[i] * n + TY[i] * c, this.on[i]);
      g[i] = this.on[i].z;
      this.w[i] = w;
    }
    track.probe(this.px, this.py, this.mid);
    const p = (g[0] + g[1] - g[2] - g[3]) / 2 / BASE;
    this.pitch = p + pitch;
    this.roll = (g[0] + g[2] - g[1] - g[3]) / 2 / 1.62 + roll;
    this.z = (g[0] + g[1] + g[2] + g[3]) / 4 - (p * (AF - AR)) / 2 + heave;
  }

  fit(tyre: Compound, warm = 0) {
    const r = RUBBER[tyre], t = warm || (r.lo > 70 ? 74 : 58);
    this.tyre = tyre;
    this.age = 0;
    this.surf.fill(t);
    this.core.fill(t);
    this.wear.fill(0);
  }

  /** Most grip the tyres can give now against a perfect dry medium, for drivers who plan ahead. */
  gripNow() { return (this.grip[0] * this.wetG[0] + this.grip[1] * this.wetG[1] + this.grip[2] * this.wetG[2] + this.grip[3] * this.wetG[3]) / 4; }
  /** The same for a careful driver: once one axle is much worse than the other, the car is only as good as that one. */
  gripSafe() {
    const f = (this.grip[0] * this.wetG[0] + this.grip[1] * this.wetG[1]) / 2, r = (this.grip[2] * this.wetG[2] + this.grip[3] * this.wetG[3]) / 2;
    return (f + r) / 2 - 0.75 * Math.max(0, Math.abs(f - r) - 0.05);
  }

  /** One sixtieth of a second. */
  tick(c: Controls, a: Assists, track: Track, air: Climate) {
    this.accX = this.accY = 0;
    this.hit *= 0.6;
    this.slow(c, a, air);
    const vx = this.vx, vy = this.vy;
    for (let i = 0; i < SUB; i++) this.step(c, a, track);
    const cs = Math.cos(this.yaw), sn = Math.sin(this.yaw), ax = (this.vx - vx) / TICK, ay = (this.vy - vy) / TICK;
    this.accX = ax * cs + ay * sn;
    this.accY = -ax * sn + ay * cs;
    track.probe(this.px, this.py, this.mid);
  }

  /** What changes slowly: gears, wing, temperatures, wear, fuel, battery. */
  private slow(c: Controls, a: Assists, air: Climate) {
    const dt = TICK, v = this.speed, u = this.u, r = RUBBER[this.tyre];
    // gears
    const wheel = Math.max(Math.abs(this.w[2] + this.w[3]) / 2, (u / R) * 0.97) * 9.549; // locked wheels must not fool the gearbox
    if (this.shift > 0) { this.shift -= dt; if (this.shift <= 0) { this.shift = 0; this.gear = this.want; } }
    const ask = (g: number, t: number) => { if (g !== this.gear && this.shift <= 0) { this.want = g; this.shift = t; } };
    if (c.reverse && v < 3 && this.gear >= 0) { this.gear = this.want = -1; this.shift = 0; }
    else if (!c.reverse && this.gear < 0 && u > -1.5) { this.gear = this.want = 1; }
    const ups = (c.up - this.ups) & 255, downs = (c.down - this.downs) & 255;
    this.ups = c.up; this.downs = c.down;
    if (this.gear > 0 && this.shift <= 0) {
      const slide = Math.max(this.slipX[2], this.slipX[3]);
      if (a.auto) {
        if (wheel * GEARS[this.gear] > RPM_SHIFT && this.gear < 8 && slide < 1.4 && c.throttle > 0.05) ask(this.gear + 1, 0.034);
        else if (this.gear > 1 && wheel * GEARS[this.gear - 1] < (c.brake > 0.05 ? 11000 : c.throttle > 0.6 ? 10700 : 9600)) ask(this.gear - 1, 0.05);
      } else {
        if (ups > 0 && ups < 100 && this.gear < 8) ask(this.gear + 1, 0.034);
        else if (downs > 0 && downs < 100 && this.gear > 1 && wheel * GEARS[this.gear - 1] < RPM_MAX + 500) ask(this.gear - 1, 0.05);
        if (this.gear > 1 && wheel * GEARS[this.gear] < 3300) ask(this.gear - 1, 0.05); // it would stall
      }
    }
    this.flap += Math.max(-dt * 8, Math.min(dt * 6, (c.drs ? 1 : 0) - this.flap));
    this.mode = c.ers;

    for (let i = 0; i < 4; i++) {
      const t = this.on[i], d = (this.water[i] = t.i < 0 || t.kind === KERB || t.kind === 0 || t.kind === PAVED ? air.water(Math.max(0, t.i), t.lat) : air.water(Math.max(0, t.i), 99));
      this.wetG[i] = waterGrip(r, d, v);
      // sliding heats the surface, bending the whole tyre; air, road and water carry it away
      const slide = this.heat[i] / SUB;
      this.heat[i] = 0;
      const S = this.surf[i], K = this.core[i], roll = 0.011 * this.load[i] * v;
      const cool = (24 + 0.95 * v) * (S - air.air) + (30 + 1.1 * v) * (1 + 3.4 * d) * (S - air.track + 12 * d);
      this.surf[i] += ((0.66 * slide * r.heat - cool - 260 * (S - K)) * dt) / 3000;
      this.core[i] += ((260 * (S - K) + roll - 24 * (K - air.air)) * dt) / 13500;
      const hot = 1 + Math.max(0, S - r.hi) * 0.02;
      this.wear[i] = Math.min(1.2, this.wear[i] + slide * 3.0e-8 * r.wear * air.abrasion * hot * this.pace * dt * (d > 0.1 && r.lo > 60 ? 0.5 : 1) * (d < 0.05 && r.lo < 60 ? 3 : 1));
      this.grip[i] = air.grip * r.grip * tempGrip(r, 0.6 * S + 0.4 * K) * wearGrip(this.wear[i]);
      // brakes
      this.disc[i] += (this.work[i] / SUB - (16 + 2.1 * v) * (this.disc[i] - air.air)) * (dt / 2300);
      this.work[i] = 0;
    }
    this.fuel = Math.max(0, this.fuel - 0.0278 * (0.04 + 0.96 * this.gas) * dt * this.burn * (this.gear ? 1 : 0.3));
    this.ers = Math.min(STORE, Math.max(0, this.ers + this.flow * dt));
  }
  private readonly work = new Float64Array(4);

  /** Battery power at the crank: + drives, - charges. */
  private electric(c: Controls, u: number) {
    if (this.gear <= 0 || u < 8) return 0;
    if (c.brake > 0.05 || c.throttle < 0.05) return -MGU * Math.min(1, c.brake > 0.05 ? 0.4 + c.brake : 0.25);
    if (c.throttle < 0.7 || this.ers < 1e4) return 0;
    if (c.ers === 2) return MGU;
    if (c.ers === 0) return 0;
    // balanced: strong out of corners, fading where drag eats it
    return MGU * Math.min(1, this.ers / 1.2e6) * Math.max(0, Math.min(1, (84 - u) / 14)) * 0.92;
  }

  /** One 240th of a second. */
  private step(c: Controls, a: Assists, track: Track) {
    const h = H, cs = Math.cos(this.yaw), sn = Math.sin(this.yaw), m = this.mass;
    const u = this.vx * cs + this.vy * sn, v = -this.vx * sn + this.vy * cs, yr = this.yr, V = Math.hypot(u, v);

    // --- air
    const q = 0.5 * RHO * V * V, DF = q * this.lift * (u > 0 ? 1 : 0.2), bal = this.balance, dF = DF * bal, dR = DF * (1 - bal), drag = q * this.drag;

    // --- springs
    const { zg, load, squash, on } = this;
    this.scrape = 0;
    for (let i = 0; i < 4; i++) {
      const wx = this.x + AX[i] * cs - TY[i] * sn, wy = this.y + AX[i] * sn + TY[i] * cs;
      const vx = this.vx - yr * (AX[i] * sn + TY[i] * cs), vy = this.vy + yr * (AX[i] * cs - TY[i] * sn);
      const t = track.probe(wx, wy, on[i]), was = zg[i];
      // the tyre follows the slope exactly and rounds off edges shorter than itself
      zg[i] += (t.gx * vx + t.gy * vy) * h;
      zg[i] += Math.max(-0.05, Math.min(0.05, (t.z - zg[i]) * 0.42));
      if (Math.abs(t.z - zg[i]) > 0.4) zg[i] = t.z;
      const s = (squash[i] = C0[i] + zg[i] - (this.z + AX[i] * this.pitch + TY[i] * this.roll));
      const rate = Math.max(-1.5, Math.min(1.5, (zg[i] - was) / h - (this.vz + AX[i] * this.pr + TY[i] * this.rr)));
      let f = s > 0 ? KS[i] * s + DS[i] * rate : 0;
      const low = s - C0[i] - 0.05;
      if (low > 0) { f += 5e5 * low; this.scrape = Math.max(this.scrape, Math.min(1, low * 40)); }
      load[i] = Math.max(0, Math.min(38e3, f));
    }
    for (let k = 0; k < 2; k++) {
      const l = 2 * k, r = l + 1;
      if (squash[l] <= 0 && squash[r] <= 0) continue;
      const d = BAR[k] * (squash[l] - squash[r]);
      load[l] = Math.max(0, load[l] + d);
      load[r] = Math.max(0, load[r] - d);
    }

    // --- engine
    const wr = (this.w[2] + this.w[3]) / 2, ratio = this.gear > 0 ? GEARS[this.gear] : this.gear < 0 ? -REVERSE : 0;
    let thr = this.fuel > 0 ? c.throttle : 0;
    if (c.limiter) thr = Math.min(thr, Math.max(0, Math.min(1, (22.1 - u) * 0.5)));
    if (this.gear < 0) thr = Math.min(thr, Math.max(0, (9 + u) * 0.3));
    let rpm = Math.abs(wr * ratio) * 9.549, axle = 0;
    const pull = this.gear === 1 || this.gear < 0 ? RPM_IDLE + 6300 * thr : RPM_IDLE;
    const slipping = rpm < pull; // clutch
    if (slipping) rpm = pull;
    this.rpm += (Math.min(RPM_MAX + 200, this.shift > 0 ? (this.want > this.gear ? rpm * 0.9 : rpm * 1.12) : rpm) - this.rpm) * 0.3;
    this.flow = 0;
    if (this.shift <= 0 && ratio) {
      const om = rpm / 9.549, el = this.electric(c, u);
      const full = Math.min(ICE / om, 565) * Math.min(1, 0.55 + rpm / 15500) * (rpm > RPM_MAX ? 0 : 1);
      // engine braking, held back in the low gears the way teams map it
      const fric = slipping ? 0 : Math.min(18 + rpm * 0.0062, 420 / Math.abs(ratio));
      axle = (full * thr - fric * (1 - thr) + (el > 0 ? Math.min(el / om, 210) : 0)) * ratio * 0.955;
      this.flow = el > 0 ? -el : 0.62 * -el;
      if (thr > 0.95 && c.ers !== 2) this.flow += 46e3;
    }

    // --- tyres
    const sd = Math.sin(this.steer), cd = Math.cos(this.steer), { w, grip, wetG } = this;
    const bite = BRAKE * c.brake * (1 - 0.22 * Math.max(0, Math.min(1, (this.disc[0] - 1000) / 250)));
    // a limited-slip differential passes torque to the slower wheel
    const lock = Math.max(-1, Math.min(1, (w[2] - w[3]) * 0.12)) * (60 + 0.32 * Math.abs(axle));
    let X = 0, Y = 0, N = 0, P = 0, Q = 0, fz = 0, sx = 0, sy = 0, gas = 0, stop = 0;
    for (let i = 0; i < 4; i++) {
      const front = i < 2, t = on[i], F = load[i], bx = u - yr * TY[i], by = v + yr * AX[i];
      const vl = front ? bx * cd + by * sd : bx, vs = front ? -bx * sd + by * cd : by, den = Math.max(Math.abs(vl), VMIN);
      const kind = t.kind, off = kind === GRASS ? 0.44 - 0.2 * Math.min(1, this.water[i] * 2) : kind === GRAVEL ? 0.5 : kind === KERB ? 0.95 - 0.3 * Math.min(1, this.water[i] * 1.6) : kind === PAVED ? 0.97 : 1;
      const mu = MU * WIDE[i] * Math.max(0.6, 1 - LOADS * (F / 4000 - 1)) * grip[i] * wetG[i] * off, top = mu * F;
      const kx = (w[i] * R - vl) / den / KP, ky = vs / den / AP[i], s = Math.hypot(kx, ky), f = s > 1e-4 ? (top * curve(s)) / s : top * 2.72;
      const spare = Math.sqrt(Math.max(0, top * top - this.fy[i] ** 2)) * R;
      let drive = 0, hold = (bite * (front ? this.bias : 1 - this.bias)) / 2;
      if (!front) {
        drive = axle / 2 + (i === 2 ? -lock : lock);
        if (a.tc && drive > 0) { const lim = spare * (a.tc > 1 ? 0.9 : 1.06) + 25; if (drive > lim) drive = lim; }
        gas += drive;
      }
      if (a.abs && hold > 0 && V > 4) { const lim = Math.max(0, spare * (a.abs > 1 ? 0.92 : 1.06) + (front ? 0 : Math.min(0, drive))); if (hold > lim) hold = lim; }
      stop += hold;
      const J = IWHEEL + (front ? 0 : 0.35) + (h * R * R * f) / (den * KP);
      let o = w[i] + (h * (drive - f * kx * R)) / J;
      const br = (h * (hold + 6)) / J;
      o = Math.abs(o) <= br ? 0 : o - Math.sign(o) * br;
      w[i] = o;
      this.work[i] += hold * Math.abs(o);
      const k2 = (o * R - vl) / den / KP, Fx0 = f * k2, Fy0 = -f * ky;
      this.slip[i] = Math.hypot(k2, ky);
      this.slipX[i] = k2;
      this.heat[i] += Math.hypot(Fx0 * k2 * KP, Fy0 * ky * AP[i]) * den;
      // loose ground also has to be ploughed through
      const plough = (kind === GRAVEL ? 0.3 + 0.006 * V : kind === GRASS ? 0.05 : 0.012) * F / Math.max(2, Math.hypot(bx, by));
      let fx = front ? Fx0 * cd - Fy0 * sd : Fx0, fy = front ? Fx0 * sd + Fy0 * cd : Fy0;
      this.fx[i] = Fx0;
      this.fy[i] = Fy0;
      fx -= plough * bx;
      fy -= plough * by;
      X += fx; Y += fy;
      N += AX[i] * fy - TY[i] * fx;
      P += AX[i] * F; Q += TY[i] * F;
      fz += F;
      sx += F * t.gx; sy += F * t.gy;
    }
    this.gas = axle > 1 ? thr * Math.max(0, Math.min(1, gas / axle)) : 0;
    this.stop = bite > 1 ? c.brake * Math.min(1, stop / bite) : 0;
    if (V > 0.05) { X -= (drag * u) / V; Y -= (drag * v * 1.6) / V; }
    if (this.scrape) { X -= this.scrape * 1500 * Math.sign(u); }
    if (a.stability > 0 && V > 9) {
      // catch the car when it turns faster than it changes direction: that is the tail coming round
      const over = yr - Y / m / Math.max(9, u), spare = Math.abs(over) - 0.12, slip = Math.atan2(v, Math.abs(u) + 2);
      if (spare > 0 && over * yr > 0) N -= a.stability * IYAW * 6 * Math.sign(over) * spare;
      if (Math.abs(slip) > 0.05) N += a.stability * IYAW * 16 * (slip - Math.sign(slip) * 0.05);
    }

    // --- motion
    this.vx += ((X * cs - Y * sn - sx) / m) * h;
    this.vy += ((X * sn + Y * cs - sy) / m) * h;
    this.vz += ((fz - DF) / m - G) * h;
    this.yr += (N / IYAW) * h;
    this.pr += ((P + X * CG - dF * AF + dR * AR) / IPITCH) * h;
    this.rr += ((Q + Y * CG) / IROLL) * h;
    if (V < 0.4 && c.throttle < 0.05) { this.vx *= 0.9; this.vy *= 0.9; this.yr *= 0.9; }
    this.x += this.vx * h;
    this.y += this.vy * h;
    this.z += this.vz * h;
    this.yaw += this.yr * h;
    this.pitch += this.pr * h;
    this.roll += this.rr * h;
    if (Math.abs(this.pitch) > 0.6) { this.pitch = 0.6 * Math.sign(this.pitch); this.pr = 0; }
    if (Math.abs(this.roll) > 0.6) { this.roll = 0.6 * Math.sign(this.roll); this.rr = 0; }

    // --- steering: the wheel turns towards what the driver asks for
    const to = this.aim(c.steer, a, u, v);
    this.steer += Math.max(-h * 2.6, Math.min(h * 2.6, to - this.steer));
  }

  /** Angle of the front wheels for a given turn of the steering wheel. */
  private aim(s: number, a: Assists, u: number, v: number) {
    const full = 0.36;
    if (a.steering <= 0) return s * full;
    // assisted: full lock asks the front tyres for their best grip, no more, half of it for half
    // the force, and with the wheel let go they point where the car is moving
    const dir = Math.atan2(v + this.yr * AF, Math.max(4, Math.abs(u))) * Math.sign(u || 1);
    const near = Math.max(0, Math.min(1, (u - 5) / 9)), peak = AP[0] * 1.02;
    const held = Math.max(-full, Math.min(full, dir * (0.35 + 0.65 * a.steering) + Math.sign(s) * slipFor(Math.abs(s)) * peak));
    return s * full * (1 - near) + held * near;
  }

  save(out = new Float64Array(STATE)) {
    let k = 0;
    for (const f of NUM) out[k++] = this[f];
    for (const f of ARR) { out.set(this[f], k); k += 4; }
    return out;
  }
  load_(from: ArrayLike<number>) {
    let k = 0;
    for (const f of NUM) this[f] = from[k++];
    for (const f of ARR) for (let i = 0; i < 4; i++) this[f][i] = from[k++];
  }
}

/** Gear for a speed. */
export function best(v: number) {
  for (let g = 1; g < 8; g++) if ((v / R) * GEARS[g] * 9.549 < 11300) return g;
  return 8;
}

/**
 * What a car can do on the road ahead, for anyone who plans: the computer drivers and
 * the braking hints on the racing line. Fill in once per plan, then ask for any station.
 */
export class Limits {
  private m = 840; private cl = 0; private front = 0; private mu = 1;
  /** drag as deceleration per v2 */
  cd = 0;
  set(car: Car, grip: number) {
    const m = (this.m = car.mass);
    this.cl = (0.5 * RHO * car.lift) / m;
    // the front axle gives up first at speed: it carries less of the downforce than of the weight
    this.front = this.cl * Math.min(1.02, (car.balance * BASE) / AR);
    this.cd = (0.5 * RHO * car.drag) / m;
    this.mu = MU * grip;
    return this;
  }
  private rub(v2: number, dip: number) { return this.mu * Math.max(0.6, 1 - LOADS * ((this.m * (G + (this.cl + dip) * v2) * 1.36) / 16000 - 1)); }
  /** hardest cornering at a speed, m/s2 */
  hold(v2: number, dip: number) { return Math.max(2, this.rub(v2, dip) * (G + (this.front + dip) * v2)); }
  /** fastest a bend of curvature k can be taken, as v2 */
  corner(k: number, dip: number) {
    if (k < 5e-4) return 14400;
    let v2 = Math.min(14400, (this.mu * G) / k);
    for (let r = 0; r < 3; r++) {
      const mu = this.rub(v2, dip), room = k - mu * (this.front + dip);
      v2 = room > 1e-5 ? Math.min(14400, (mu * G) / room) : 14400;
    }
    return v2;
  }
}
export { G, MU };
