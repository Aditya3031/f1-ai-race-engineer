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
import { cushions, walls, zoneAt } from "./collide";
import { carShape, crush, WHEEL, type Corner } from "./damage";
import { quatOf, Rigid, spun } from "./rigid";
import { GRASS, GRAVEL, KERB, PAVED, touch, type Touch, type Track } from "./track";
import { curve, RUBBER, slipFor, tempGrip, waterGrip, wearGrip, type Compound } from "./tyres";

export const TICK = 1 / 60, SUB = 4, H = TICK / SUB;
const G = 9.81;
/** the car's drawn origin, midway between the axles, seen from its centre of gravity */
export const ORIGIN = 0.16;
const AF = 1.8 + ORIGIN, AR = 1.8 - ORIGIN, BASE = AF + AR;
const AX = [AF, AF, -AR, -AR], TY = [0.835, -0.835, 0.785, -0.785];
export const R = 0.36;
/** height of the centre of gravity */
export const CG = 0.3;
const DRY = 800, IYAW = 1050, IPITCH = 1000, IROLL = 170, IWHEEL = 1.35;
/** size of the brake discs against the front ones */
const DISC = [1, 1, 0.88, 0.88];
/** a blow turns the whole car, wheels included */
const IR = 330, IP = 1250;
/** how far a bent wheel points aside, and how much lower a corner sits on a flat tyre or without its wheel */
const TOE = 0.075, FLAT = 0.045, DROP = 0.12;
/** the wider rear tyres hold a little more */
const WIDE = [1, 1, 1.05, 1.05];
const KS = [190e3, 190e3, 172e3, 172e3], DS = [6400, 6400, 6200, 6200], BAR = [48e3, 56e3];
const C0 = [0, 1, 2, 3].map((i) => ((DRY + 40) * G * (i < 2 ? AR : AF)) / BASE / 2 / KS[i]);
/** slip that grips best: along (ratio) and across (tangent of the angle) */
export const KP = 0.105, AP = [0.1, 0.1, 0.07, 0.07];
/** how far the rubber is dragged across the road at that slip, as far as heat and wear go */
const DRAG = [0.118, 0.118, 0.098, 0.098];
const MU = 1.75, LOADS = 0.07, VMIN = 3.2;
const RHO = 1.2;
export const GEARS = [0, 14.6, 11.2, 9.1, 7.7, 6.7, 5.95, 5.35, 4.85], REVERSE = 15;
export const RPM_IDLE = 4500, RPM_MAX = 12500, RPM_SHIFT = 11900;
const ICE = 620e3, MGU = 120e3;
export const STORE = 4e6;
const BRAKE = 19500;
/** share of the braking the front axle does, what one click moves, and the most clicks either way */
export const BIAS = 0.56, CLICK = 0.005, CLICKS = 8;
/** whole clicks of brake balance, within what the car allows */
export const clicks = (v: number) => (v >= -CLICKS && v <= CLICKS ? Math.round(v) : v > CLICKS ? CLICKS : v < -CLICKS ? -CLICKS : 0);

/** clicks either way on the differential and on engine braking, and what one of them changes */
export const SETS = 5, NOTCH = 0.13;
const notch = (v: number) => (v >= -SETS && v <= SETS ? Math.round(v) : v > SETS ? SETS : v < -SETS ? -SETS : 0);
export { notch };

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
  /** brake balance in clicks: + more to the front, - more to the rear */
  bal: number;
  /** differential in clicks: + holds the rear wheels together more, - lets them turn apart */
  diff: number;
  /** engine braking in clicks: + slows the rear wheels more off the throttle, - lets the car roll */
  coast: number;
}
export const idle = (): Controls => ({ steer: 0, throttle: 0, brake: 0, up: 0, down: 0, drs: false, ers: 1, limiter: false, reverse: false, bal: 0, diff: 0, coast: 0 });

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
  medium: { tc: 1, abs: 1, auto: true, stability: 0.8, steering: 1, lean: 0.6, slow: 0 },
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
  /** grip by what lies on the road there, `d` the water on it: rubber on the line, dust and crumbs beside it; 1 = a clean line */
  dust?(i: number, lat: number, d: number): number;
  /** wind at the height of the car, m/s, the way it blows */
  windX?: number; windY?: number;
}

const NUM = ["x", "y", "z", "vx", "vy", "vz", "yaw", "yr", "pitch", "pr", "roll", "rr", "steer", "rpm", "gear", "shift", "want", "fuel", "ers", "flap", "wingL", "wingR", "nose", "tail", "body", "rear", "power", "lost", "ups", "downs", "revT", "mode", "cooling", "cogs"] as const;
const ARR = ["w", "zg", "surf", "core", "wear", "disc", "bend", "flat", "spot", "turn", "rash", "scar", "pad"] as const;
/** the last eight say whether it is off its wheels, how it lies in the air and how it turns */
export const STATE = NUM.length + ARR.length * 4 + 8;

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
  /** the clutch is pulled, waiting on the grid: the engine turns freely */
  neutral = false;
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
  /** halves of the front wing, nose, rear wing, floor and sides, rear crash structure, engine; 1 = whole */
  wingL = 1; wingR = 1; nose = 1; tail = 1; body = 1; rear = 1; power = 1;
  /** parts that have come off, as bits: see damage.ts */
  lost = 0;
  /** its driver has given up */
  dead = false;
  ups = 0; downs = 0;
  revT = 0;
  mode = 1;
  /** cooling water of the engine, degrees C */
  cooling = 95;
  /** the gearbox, 1 = whole: the worse it is, the longer a change of gear takes */
  cogs = 1;
  readonly w = new Float64Array(4);
  readonly zg = new Float64Array(4);
  /** tyre surface and inside, brake discs, degrees C; wear 0..1 */
  readonly surf = new Float64Array(4).fill(80);
  readonly core = new Float64Array(4).fill(80);
  readonly wear = new Float64Array(4);
  readonly disc = new Float64Array(4).fill(350);
  /** brake discs and pads worn away, 0 new .. 1 used up */
  readonly pad = new Float64Array(4);
  /** wheels knocked out of line, -1 (points right) .. 1, and tyres losing air, 0..1 */
  readonly bend = new Float64Array(4);
  readonly flat = new Float64Array(4);
  /** rubber ground flat by a locked wheel, 0..1, and the angle of that place from the road */
  readonly spot = new Float64Array(4);
  readonly turn = new Float64Array(4);
  /** graining: the surface torn while the inside was cold, 0..1; it can be driven off. Blisters: cooked from inside, 0..1; they stay */
  readonly rash = new Float64Array(4);
  readonly scar = new Float64Array(4);
  /** off its wheels: flying, rolling over or lying on its back */
  thrown: Rigid | null = null;

  // --- the rest follows from it
  tyre: Compound = "MEDIUM";
  /** laps on this set */
  age = 0;
  /** 0 low .. 1 high */
  wingLevel = 0.5;
  bias = BIAS;
  /** settings of the differential and of engine braking, in clicks */
  diff = 0; coast = 0;
  /** wind over the road where the car is, m/s, the way it blows */
  wx = 0; wy = 0;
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
  private readonly skid = new Float64Array(4);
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
  /** parts that came off and nobody has picked up yet */
  readonly shed: number[] = [];
  /** its outline, worked out again after every dent: see outline() */
  shape_: Corner[] | null = null;
  /** how far soft walls have been pushed in, by their number: the same for everybody in a session */
  dents: Map<number, number> | null = null;
  /** joules recovered and used in this tick, for the display */
  flow = 0;

  get mass() { return DRY + this.fuel; }
  get wing() { return (this.wingL + this.wingR) / 2; }
  /** the driven wheels stand on grass or gravel */
  get loose() { return this.on[2].kind >= GRASS || this.on[3].kind >= GRASS; }
  get speed() { return Math.hypot(this.vx, this.vy); }
  /** speed along the car */
  get u() { return this.vx * Math.cos(this.yaw) + this.vy * Math.sin(this.yaw); }
  get v() { return -this.vx * Math.sin(this.yaw) + this.vy * Math.cos(this.yaw); }
  /** midway between the axles */
  get px() { return this.x + Math.cos(this.yaw) * ORIGIN; }
  get py() { return this.y + Math.sin(this.yaw) * ORIGIN; }

  /** downforce and drag areas, m2 */
  get lift() { return (5.2 + 1.7 * this.wingLevel) * this.down * (1 - 0.13 * this.flap) * (0.7 + 0.3 * this.body) * (this.presses(0) + this.presses(1)); }
  get drag() { return (1.1 + 0.5 * this.wingLevel) * this.tow * (1 - 0.24 * this.flap) * (1.12 - 0.12 * this.body) * (0.78 + 0.22 * this.tail); }
  /** share of downforce on the front axle; another car's wake costs the front wing more than the floor */
  get balance() { const lack = 1 - this.down, f = this.presses(0) * (1 - 1.35 * lack), r = this.presses(1) * (1 - 0.74 * lack); return f / (f + r) + (this.flap > 0.5 ? 0.02 : 0); }
  /** downforce on the front and the rear axle against a whole car's total: without a wing, its axle keeps what the floor gives */
  private presses(end: 0 | 1) { return end ? 0.572 * (0.42 + 0.58 * this.tail) : 0.428 * (0.45 + 0.55 * this.wing); }

  /** what is left of the engine's power once it has to be spared because it is too hot */
  get spared() { return 1 - HOLD * Math.max(0, Math.min(1, (this.cooling - WARM) / 12)); }

  /** Forward pull at full throttle at a speed, m/s2, if the tyres can take it. */
  pull(u: number, ers = this.mode, drag = this.drag) {
    const el = this.ers < 5e4 || !ers ? 0 : ers === 2 ? MGU : MGU * Math.min(1, this.ers / 1.2e6) * Math.max(0, Math.min(1, (84 - u) / 14)) * 0.92;
    return Math.min(9 + 0.0022 * u * u, (0.93 * ICE * this.power * this.spared + 0.955 * el) / Math.max(12, u) / this.mass) - (0.5 * RHO * drag * u * u) / this.mass - 0.15 - 4.5e-5 * u * u;
  }

  /** What the engine could do at full throttle at a speed, m/s2, whether or not the tyres can take it. */
  thrust(u: number) { return (0.93 * ICE * this.power * this.spared + (this.ers > 5e4 && this.mode ? 0.955 * MGU : 0)) / Math.max(12, u) / this.mass; }

  /** Put the car down at rest (or rolling at `v`). */
  put(track: Track, x: number, y: number, yaw: number, v = 0) {
    this.thrown = null;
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

  /** As new. */
  repair() {
    this.wingL = this.wingR = this.nose = this.tail = this.body = this.rear = this.power = this.cogs = 1;
    this.pad.fill(0);
    this.lost = 0;
    this.dead = false;
    this.bend.fill(0);
    this.flat.fill(0);
    this.shed.length = 0;
    this.shape_ = null;
  }
  /** What a crew can do in a few seconds: nose, front wing, tyres. */
  mend() { this.wingL = this.wingR = this.nose = 1; this.lost &= ~7; this.flat.fill(0); this.body = Math.max(this.body, 0.9); this.shape_ = null; }

  /** A push J (N s) at a point of the world, `up` metres over the road. */
  push(px: number, py: number, up: number, jx: number, jy: number, jz: number) {
    const rx = px - this.x, ry = py - this.y, rz = up - CG, t = this.thrown;
    if (t) { t.push(px - t.x, py - t.y, Math.max(-0.5, Math.min(0.5, this.z + up - t.z)), jx, jy, jz); this.vx = t.vx; this.vy = t.vy; this.vz = t.vz; return; }
    const m = this.mass, cs = Math.cos(this.yaw), sn = Math.sin(this.yaw), tx = ry * jz - rz * jy, ty = rz * jx - rx * jz;
    this.vx += jx / m; this.vy += jy / m; this.vz += jz / m;
    this.yr = Math.max(-9, Math.min(9, this.yr + (rx * jy - ry * jx) / IYAW));
    this.rr += (tx * cs + ty * sn) / IR;
    this.pr -= (ty * cs - tx * sn) / IP;
  }
  shove(dx: number, dy: number) { this.x += dx; this.y += dy; if (this.thrown) { this.thrown.x += dx; this.thrown.y += dy; } }

  /** Off its wheels: from now on it moves like any other thing that is thrown. */
  fly() {
    if (this.thrown) return;
    const r = new Rigid(carShape(this)), q = quatOf(this.yaw, this.pitch, this.roll), a = [0, 0, 0];
    for (let i = 0; i < 4; i++) r.q[i] = q[i];
    spun(q, 0, 0, CG, a);
    r.x = this.x + a[0]; r.y = this.y + a[1]; r.z = this.z + a[2];
    r.vx = this.vx; r.vy = this.vy; r.vz = this.vz;
    spun(q, this.rr, -this.pr, this.yr, r.o);
    r.dents = this.dents;
    this.thrown = r;
  }
  private tumble(c: Controls, track: Track) {
    const r = this.thrown!;
    r.braked = c.brake;
    r.step(H, track);
    if (r.hit > 3) {
      const [x, y] = r.where, v = r.hit;
      if (v > this.hit) { this.hit = v; this.hitX = x - ORIGIN; this.hitY = y; }
      const was = this.lost;
      crush(this, zoneAt(this, x - ORIGIN, y), (v - 3) * 0.028, v, x, -Math.sign(x), 0);
      if (this.lost !== was) r.reshape(carShape(this));
    }
    this.scrape = r.touching && !r.rest && r.speed > 4 ? 0.7 : 0;
    this.lies();
  }
  /** Place and attitude, read off the thrown body. */
  private lies() {
    const r = this.thrown!, q = r.q;
    spun(q, 0, 0, CG, P);
    this.x = r.x - P[0]; this.y = r.y - P[1]; this.z = r.z - P[2];
    this.vx = r.vx; this.vy = r.vy; this.vz = r.vz;
    spun(q, 1, 0, 0, P);
    if (Math.hypot(P[0], P[1]) > 0.2) { const to = Math.atan2(P[1], P[0]) - this.yaw; this.yaw += Math.atan2(Math.sin(to), Math.cos(to)); }
    this.pitch = Math.asin(Math.max(-1, Math.min(1, P[2])));
    const up = 1 - 2 * (q[0] * q[0] + q[1] * q[1]);
    spun(q, 0, 1, 0, P);
    this.roll = Math.atan2(P[2], up);
    this.yr = r.o[2];
  }
  /** Back on its wheels? Then its springs take over again. */
  private lands(track: Track) {
    const r = this.thrown!, t = this.mid, n = 1 / Math.hypot(t.gx, t.gy, 1);
    if (r.rest && this.upright > 0.9) r.rest = false;
    spun(r.q, 0, 0, 1, P);
    if ((P[2] - P[0] * t.gx - P[1] * t.gy) * n < 0.965 || this.z - t.z > 0.16) return;
    const [ox, oy, oz] = r.o;
    spun(r.q, 1, 0, 0, P);
    const rr = ox * P[0] + oy * P[1] + oz * P[2];
    spun(r.q, 0, 1, 0, P);
    const pr = -(ox * P[0] + oy * P[1] + oz * P[2]);
    if (Math.abs(rr) > 1.7 || Math.abs(pr) > 1.5 || Math.abs(this.vz - t.gx * this.vx - t.gy * this.vy) > 1.6) return;
    this.thrown = null;
    this.rr = rr; this.pr = pr;
    const cs = Math.cos(this.yaw), sn = Math.sin(this.yaw);
    for (let i = 0; i < 4; i++) { track.probe(this.x + AX[i] * cs - TY[i] * sn, this.y + AX[i] * sn + TY[i] * cs, this.on[i]); this.zg[i] = this.on[i].z; this.w[i] = this.u / R; }
  }
  /** 1 on its wheels, 0 on its side, -1 on its back */
  get upright() { const q = this.thrown?.q; return q ? 1 - 2 * (q[0] * q[0] + q[1] * q[1]) : 1; }

  /** How far a corner's spring and tyre are pressed together, m; below 0 the wheel hangs in the air by that much. */
  rides(i: number) { return C0[i] + this.zg[i] - (this.z + AX[i] * this.pitch + TY[i] * this.roll) - FLAT * this.flat[i]; }
  /** The load that goes with it, N, without what the dampers and the anti-roll bars add for a moment. */
  bears(i: number) { return Math.max(0, KS[i] * this.rides(i)); }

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
    for (const a of [this.wear, this.spot, this.turn, this.rash, this.scar]) a.fill(0);
  }

  /** Most grip the tyres can give now against a perfect dry medium, for drivers who plan ahead. */
  gripNow() { return (this.grip[0] * this.wetG[0] + this.grip[1] * this.wetG[1] + this.grip[2] * this.wetG[2] + this.grip[3] * this.wetG[3]) / 4; }
  /** The same for a careful driver: once one axle is much worse than the other, the car is only as good as that one. */
  gripSafe() {
    const f = (this.grip[0] * this.wetG[0] + this.grip[1] * this.wetG[1]) / 2, r = (this.grip[2] * this.wetG[2] + this.grip[3] * this.wetG[3]) / 2;
    let hurt = 1;
    for (let i = 0; i < 4; i++) hurt = Math.min(hurt, 1 - 0.5 * this.flat[i], 1 - 0.22 * Math.abs(this.bend[i]));
    return ((f + r) / 2 - 0.75 * Math.max(0, Math.abs(f - r) - 0.05)) * hurt;
  }

  /** One sixtieth of a second. `solid`: walls can stop it. */
  tick(c: Controls, a: Assists, track: Track, air: Climate, solid = false) {
    this.accX = this.accY = 0;
    this.hit *= 0.6;
    this.slow(c, a, air);
    const vx = this.vx, vy = this.vy;
    for (let i = 0; i < SUB; i++) {
      if (this.thrown) { this.tumble(c, track); continue; }
      this.step(c, a, track);
      if (solid) { cushions(this, track); walls(this, track); }
      const g = this.zg;
      if (Math.abs(this.roll - (g[0] + g[2] - g[1] - g[3]) / 2 / 1.62) > 0.23 || Math.abs(this.pitch - (g[0] + g[1] - g[2] - g[3]) / 2 / BASE) > 0.2 || this.z - (g[0] + g[1] + g[2] + g[3]) / 4 > 0.42) this.fly();
    }
    const cs = Math.cos(this.yaw), sn = Math.sin(this.yaw), ax = (this.vx - vx) / TICK, ay = (this.vy - vy) / TICK;
    this.accX = ax * cs + ay * sn;
    this.accY = -ax * sn + ay * cs;
    track.probe(this.px, this.py, this.mid);
    if (this.thrown) this.lands(track);
  }

  /** What changes slowly: gears, wing, temperatures, wear, fuel, battery. */
  private slow(c: Controls, a: Assists, air: Climate) {
    const dt = TICK, v = this.speed, u = this.u, r = RUBBER[this.tyre];
    // gears
    const wheel = Math.max(Math.abs(this.w[2] + this.w[3]) / 2, (u / R) * 0.97) * 9.549; // locked wheels must not fool the gearbox
    if (this.shift > 0) { this.shift -= dt; if (this.shift <= 0) { this.shift = 0; this.gear = this.want; } }
    const ask = (g: number, t: number) => { if (g !== this.gear && this.shift <= 0) { this.want = g; this.shift = t * (1 + SLOWER * (1 - this.cogs)); } };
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
        else if (downs > 0 && downs < 100 && this.gear > 1 && wheel * GEARS[this.gear - 1] < RPM_MAX + 500) {
          // changing down too early sends more revs through the gearbox than it is made for
          if (wheel * GEARS[this.gear - 1] > RPM_MAX + 100) this.cogs = Math.max(0, this.cogs - ABUSE * this.damage);
          ask(this.gear - 1, 0.05);
        }
        if (this.gear > 1 && wheel * GEARS[this.gear] < 3300) ask(this.gear - 1, 0.05); // it would stall
      }
    }
    this.flap += Math.max(-dt * 8, Math.min(dt * 6, (c.drs ? 1 : 0) - this.flap));
    this.mode = c.ers;
    this.bias = BIAS + CLICK * clicks(c.bal);
    this.diff = notch(c.diff);
    this.coast = notch(c.coast);
    this.wx = air.windX ?? 0; this.wy = air.windY ?? 0;

    for (let i = 0; i < 4; i++) {
      if (this.flat[i] > 0 && this.flat[i] < 1) this.flat[i] = Math.min(1, this.flat[i] + dt * 0.5);
      const t = this.on[i], d = (this.water[i] = t.i < 0 || t.kind === KERB || t.kind === 0 || t.kind === PAVED ? air.water(Math.max(0, t.i), t.lat) : air.water(Math.max(0, t.i), 99));
      this.wetG[i] = waterGrip(r, d, v) * (air.dust && t.i >= 0 && t.kind === 0 ? air.dust(t.i, t.lat, d) : 1);
      // sliding heats the surface, bending the whole tyre; air, road and water carry it away
      const slide = this.heat[i] / SUB;
      this.heat[i] = 0;
      const S = this.surf[i], K = this.core[i], press = this.firm(i), roll = (0.011 * this.load[i] * v) / (1 + 0.6 * press);
      const cool = (24 + 0.95 * v) * (S - air.air) + (30 + 1.1 * v) * (1 + 3.4 * d) * (S - air.track + 12 * d);
      this.surf[i] += ((0.66 * slide * r.heat - cool - 260 * (S - K)) * dt) / 3000;
      this.core[i] += ((260 * (S - K) + roll - 24 * (K - air.air)) * dt) / 13500;
      const hot = 1 + Math.max(0, S - r.hi) * 0.02, rub = slide * 3.0e-8 * r.wear * air.abrasion * hot * this.pace * dt * (d > 0.1 && r.lo > 60 ? 0.5 : 1) * (d < 0.05 && r.lo < 60 ? 3 : 1);
      this.wear[i] = Math.min(1.2, this.wear[i] + rub * (1 + 0.5 * this.scar[i]));
      // sliding on a tyre that is cold inside tears its surface into grains; once it is warm the same sliding wipes them off
      const cold = Math.max(0, Math.min(1, (r.lo - 9 - K) / 16)) * (1 - Math.min(1, d * 8));
      this.rash[i] = Math.max(0, Math.min(1, this.rash[i] + rub * (GRAIN * cold * (1 - this.rash[i]) - WIPE * (1 - cold) * this.rash[i])));
      if (K > r.hi) this.scar[i] = Math.min(1, this.scar[i] + ((K - r.hi) / 20) * this.pace * dt * COOK);
      // a locked wheel grinds one place flat, and that place hits the road once a turn from then on
      if (this.skid[i] > 0) { this.spot[i] = Math.min(1, this.spot[i] + (this.skid[i] / SUB) * GRIND * (1 - 0.8 * Math.min(1, d * 6)) * dt); this.turn[i] = 0; this.skid[i] = 0; }
      this.grip[i] = air.grip * r.grip * tempGrip(r, 0.6 * S + 0.4 * K) * (1 - PATCH * press * press) * wearGrip(this.wear[i]) * (1 - 0.045 * this.rash[i]) * (1 - 0.06 * this.scar[i]) * (1 - 0.035 * this.spot[i]);
      // brakes
      this.disc[i] += (this.work[i] / SUB - (DISC[i] * (7 + 0.78 * v)) * (this.disc[i] - air.air)) * (dt / (DISC[i] * 1050 * (1 - 0.3 * this.pad[i])));
      // rubbing wears them, and carbon that glows burns away in the air
      this.pad[i] = Math.min(1, this.pad[i] + ((this.work[i] / SUB) * dt * GONE * this.pace * (1 + Math.max(0, this.disc[i] - 900) * 0.004)) / DISC[i]);
      this.work[i] = 0;
    }
    this.fuel = Math.max(0, this.fuel - 0.0278 * (0.04 + 0.96 * this.gas) * dt * this.burn * (this.gear ? 1 : 0.3));
    this.ers = Math.min(STORE, Math.max(0, this.ers + this.flow * dt));
    // the engine warms its water; air through the side pods cools it, less in another car's wake and with broken side pods
    const wind = (5 + v) * (1 - 1.1 * (1 - this.tow)) * (0.35 + 0.65 * this.body);
    this.cooling += ((this.gear || this.gas ? 1.1 : 0.4) + 7.6 * this.gas * (this.rpm / RPM_MAX) - 0.00092 * (12 + wind) * (this.cooling - air.air)) * dt * 0.55;
    if (this.cooling > BOILS && this.damage > 0) this.power = Math.max(0.3, this.power - 0.012 * dt * this.damage);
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

  /** What the height of an axle over the road does to the downforce on it; 1 where that same downforce holds it when nothing else moves the car. */
  private gap(i: 0 | 2, press: number) {
    const s = (this.rides(i) + this.rides(i + 1)) / 2 - C0[i], low = s - press / 2 / KS[i];
    return Math.max(0.55, 1 + (low > 0 ? Math.min(NEAR * low, 0.08) : FAR * low) - STALL * Math.max(0, s - 0.05));
  }

  /** How much harder a tyre is than it grips best at, as a share: its air warms and swells with it. */
  private firm(i: number) { const r = RUBBER[this.tyre]; return (this.core[i] - (r.lo + r.hi) / 2) / 368; }
  /** air pressure in a tyre, psi */
  psi(i: number) { return ((i < 2 ? 25 : 22.5) * (1 + 1.6 * this.firm(i))) * (1 - this.flat[i]); }

  /** Grip by how the wheel stands on the road: leaning into the bend it holds more, leaning out less, and upright is best for braking. */
  private leans(i: number, turned: number) {
    const g = this.zg, roll = this.roll - (g[0] + g[2] - g[1] - g[3]) / 2 / 1.62;
    // the top of the wheel, + to the left: as it is set up, by the body's roll, by the steering, and knocked out of line
    const lean = (i % 2 ? CAMBER[i] : -CAMBER[i]) - 0.5 * roll + 0.16 * turned - 0.05 * this.bend[i], F = this.load[i];
    const use = F > 50 ? Math.max(-1, Math.min(1, this.fy[i] / (1.6 * F))) : 0;
    return 1 + LEAN * lean * use - 1.6 * lean * lean;
  }

  /** One 240th of a second. */
  private step(c: Controls, a: Assists, track: Track) {
    const h = H, cs = Math.cos(this.yaw), sn = Math.sin(this.yaw), m = this.mass;
    const u = this.vx * cs + this.vy * sn, v = -this.vx * sn + this.vy * cs, yr = this.yr, V = Math.hypot(u, v);

    // --- air
    const au = u - this.wx * cs - this.wy * sn, av = v + this.wx * sn - this.wy * cs, A = Math.hypot(au, av);
    const q = 0.5 * RHO * A * A, DF0 = q * this.lift * (au > 0 ? 1 : 0.2), bal = this.balance, drag = q * this.drag;
    // the floor works by its gap to the road: more when an axle is pressed down, less when it rises, and it stalls on the ground
    const side = A > 4 ? 1 - YAWED * (av / A) ** 2 : 1, dF = DF0 * bal * side * this.gap(0, DF0 * bal), dR = DF0 * (1 - bal) * side * this.gap(2, DF0 * (1 - bal)), DF = dF + dR;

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
      const gone = this.lost & (WHEEL << i), s = (squash[i] = C0[i] + zg[i] - (this.z + AX[i] * this.pitch + TY[i] * this.roll) - (gone ? DROP : FLAT * this.flat[i] + (this.spot[i] > 0.02 ? DENT * this.spot[i] * Math.max(0, Math.cos(this.turn[i])) ** 4 : 0)));
      const rate = Math.max(-1.5, Math.min(1.5, (zg[i] - was) / h - (this.vz + AX[i] * this.pr + TY[i] * this.rr)));
      let f = s > 0 ? KS[i] * s + DS[i] * damp(rate) : 0;
      const low = s - C0[i] - 0.05;
      if (gone) { if (s > 0) this.scrape = Math.max(this.scrape, 0.75); } else if (low > 0) { f += 5e5 * low; this.scrape = Math.max(this.scrape, Math.min(1, low * 40)); }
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
    let thr = this.fuel > 0 && this.power > 0.2 ? c.throttle : 0;
    if (c.limiter) thr = Math.min(thr, Math.max(0, Math.min(1, (22.1 - u) * 0.5)));
    if (this.gear < 0) thr = Math.min(thr, Math.max(0, (9 + u) * 0.3));
    let rpm = Math.abs(wr * ratio) * 9.549, axle = 0;
    const pull = this.gear === 1 || this.gear < 0 ? RPM_IDLE + 6300 * thr : RPM_IDLE;
    const slipping = rpm < pull; // clutch
    if (slipping) rpm = pull;
    if (this.neutral) this.rpm += (RPM_IDLE + 6300 * thr - this.rpm) * (thr > 0.05 ? 0.02 : 0.011);
    else this.rpm += (Math.min(RPM_MAX + 200, this.shift > 0 ? (this.want > this.gear ? rpm * 0.9 : rpm * 1.12) : rpm) - this.rpm) * 0.3;
    this.flow = 0;
    if (this.shift <= 0 && ratio && !this.neutral) {
      const om = rpm / 9.549, el = this.electric(c, u);
      const full = this.power * this.spared * Math.min(ICE / om, 565) * Math.min(1, 0.55 + rpm / 15500) * (rpm > RPM_MAX ? 0 : 1);
      // engine braking, held back in the low gears the way teams map it
      const fric = slipping ? 0 : Math.min(18 + rpm * 0.0062, 420 / Math.abs(ratio)) * (1 + NOTCH * this.coast);
      axle = (full * thr - fric * (1 - thr) + (el > 0 ? Math.min(el / om, 210) : 0)) * ratio * 0.955;
      this.flow = el > 0 ? -el : 0.62 * -el;
      if (thr > 0.95 && c.ers !== 2) this.flow += 46e3;
      if (this.lost & (WHEEL * 12)) axle = 0; // a broken driveshaft
    }

    // --- tyres
    const { w, grip, wetG } = this;
    // the balance moves to the rear as the pedal comes up: the car has less weight on its nose then
    const bite = BRAKE * c.brake, front_ = this.bias - MOVES * (1 - c.brake);
    // a limited-slip differential passes torque to the slower wheel
    const lock = Math.max(-1, Math.min(1, (w[2] - w[3]) * 0.12)) * (Math.max(0, 60 + 45 * this.diff) + 0.32 * Math.abs(axle) * (1 + NOTCH * this.diff));
    let X = 0, Y = 0, N = 0, P = 0, Q = 0, fz = 0, sx = 0, sy = 0, gas = 0, stop = 0;
    for (let i = 0; i < 4; i++) {
      const front = i < 2, t = on[i], F = load[i], bx = u - yr * TY[i], by = v + yr * AX[i];
      if (this.lost & (WHEEL << i)) {
        // no wheel there: the corner drags along the road
        const k = (0.42 * F) / Math.max(0.6, Math.hypot(bx, by)), fx = -k * bx, fy = -k * by;
        X += fx; Y += fy; N += AX[i] * fy - TY[i] * fx; P += AX[i] * F; Q += TY[i] * F; fz += F; sx += F * t.gx; sy += F * t.gy;
        w[i] = this.slip[i] = this.slipX[i] = this.fx[i] = this.fy[i] = 0;
        continue;
      }
      let sd = 0, cd = 1;
      const turned = front ? this.steer + (i ? -ACKER : ACKER) * this.steer * this.steer : 0;
      if (front) { sd = Math.sin(turned); cd = Math.cos(turned); }
      if (this.bend[i]) { const q = turned + this.bend[i] * TOE; sd = Math.sin(q); cd = Math.cos(q); }
      const flat = this.flat[i], vl = bx * cd + by * sd, vs = -bx * sd + by * cd, den = Math.max(Math.abs(vl), VMIN);
      const kind = t.kind, off = kind === GRASS ? 0.44 - 0.2 * Math.min(1, this.water[i] * 2) : kind === GRAVEL ? 0.5 : kind === KERB ? 0.95 - 0.3 * Math.min(1, this.water[i] * 1.6) : kind === PAVED ? 0.97 : 1;
      const mu = MU * WIDE[i] * Math.max(0.6, 1 - LOADS * (F / 4000 - 1)) * grip[i] * wetG[i] * off * (1 - 0.55 * flat) * this.leans(i, turned), top = mu * F;
      const kx = (w[i] * R - vl) / den / KP, ky = vs / den / AP[i], s = Math.hypot(kx, ky), f = s > 1e-4 ? (top * curve(s)) / s : top * 2.72;
      const spare = Math.sqrt(Math.max(0, top * top - this.fy[i] ** 2)) * R;
      let drive = 0, hold = ((bite * (front ? front_ : 1 - front_)) / 2) * biting(this.disc[i]) * (1 - 0.6 * Math.max(0, this.pad[i] - 0.85) / 0.15);
      if (!front) {
        drive = axle / 2 + (i === 2 ? -lock : lock);
        if (a.tc && drive > 0) { const lim = spare * (a.tc > 1 ? 0.9 : 0.97) + 25; if (drive > lim) drive = lim; }
        gas += drive;
      }
      if (a.abs && hold > 0 && V > 4) { const lim = Math.max(0, spare * ABS[a.abs][front ? 0 : 1] + (front ? 0 : Math.min(0, drive))); if (hold > lim) hold = lim; }
      stop += hold;
      const J = IWHEEL + (front ? 0 : 0.35) + (h * R * R * f) / (den * KP);
      let o = w[i] + (h * (drive - f * kx * R)) / J;
      const br = (h * (hold + 6)) / J;
      o = Math.abs(o) <= br ? 0 : o - Math.sign(o) * br;
      w[i] = o;
      if (this.spot[i] > 0.02) { this.turn[i] += o * h; if (Math.abs(this.turn[i]) > Math.PI) this.turn[i] -= 2 * Math.PI * Math.sign(this.turn[i]); }
      this.work[i] += hold * Math.abs(o);
      const k2 = (o * R - vl) / den / KP, Fx0 = f * k2, Fy0 = -f * ky;
      this.slip[i] = Math.hypot(k2, ky);
      this.slipX[i] = k2;
      const rubs = Math.hypot(Fx0 * k2 * KP, Fy0 * ky * DRAG[i]) * den;
      this.heat[i] += rubs;
      if (hold > 0 && Math.abs(vl) > 6 && Math.abs(o) * R < 0.12 * Math.abs(vl) && kind < GRASS) this.skid[i] += rubs;
      // loose ground also has to be ploughed through
      const plough = ((kind === GRAVEL ? 0.3 + 0.006 * V : kind === GRASS ? 0.05 : 0.012) + 0.03 * flat) * F / Math.max(2, Math.hypot(bx, by));
      let fx = Fx0 * cd - Fy0 * sd, fy = Fx0 * sd + Fy0 * cd;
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
    this.gas = this.neutral ? 0.45 * thr : axle > 1 ? thr * Math.max(0, Math.min(1, gas / axle)) : 0;
    this.stop = bite > 1 ? c.brake * Math.min(1, stop / bite) : 0;
    // air from the side pushes the car aside, and behind its middle: that turns the nose into the wind
    if (A > 0.05) { const f = (drag * av * 1.6) / A; X -= (drag * au) / A; Y -= f; N += FIN * f; }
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
    const t = this.thrown;
    out[k++] = t ? (t.rest ? 2 : 1) : 0;
    for (let i = 0; i < 4; i++) out[k++] = t ? t.q[i] : 0;
    for (let i = 0; i < 3; i++) out[k++] = t ? t.o[i] : 0;
    return out;
  }
  load_(from: ArrayLike<number>) {
    let k = 0;
    for (const f of NUM) this[f] = from[k++];
    for (const f of ARR) for (let i = 0; i < 4; i++) this[f][i] = from[k++];
    this.shape_ = null;
    const how = from[k];
    if (how) this.lie([from[k + 1], from[k + 2], from[k + 3], from[k + 4]], [from[k + 5], from[k + 6], from[k + 7]], how > 1); else this.thrown = null;
  }
  /** Off its wheels the way somebody else has seen it: place and speed are known, `q` is how it lies, `o` how it turns. */
  lie(q: ArrayLike<number>, o: ArrayLike<number>, rest: boolean) {
    this.thrown = null;
    this.fly();
    const t = this.thrown! as Rigid, l = 1 / Math.hypot(q[0], q[1], q[2], q[3]);
    for (let i = 0; i < 4; i++) t.q[i] = q[i] * l;
    for (let i = 0; i < 3; i++) t.o[i] = o[i];
    t.rest = rest;
    spun(t.q, 0, 0, CG, P);
    t.x = this.x + P[0]; t.y = this.y + P[1]; t.z = this.z + P[2];
  }
}

const P = [0, 0, 0];
/** how far the wheels lean in at the top, rad: the most the tyre maker allows is about 3.3 degrees in front and 1.8 behind */
const CAMBER = [0.056, 0.056, 0.03, 0.03], LEAN = 0.34;
/** grip lost to a tyre that is too soft or too hard, by the square of how much */
const PATCH = 2.2;
/** share of the braking that moves to the rear when the pedal is let go; brake wear per joule: set so that a full race on a hard circuit uses up most of them */
const MOVES = 0.012, GONE = 3.1e-9;
/** how much longer a broken gearbox takes for a gear, and what one change at too many revs costs it */
const SLOWER = 7, ABUSE = 0.02;
/** how far behind the middle the air pushes a car from the side, m */
const FIN = 0.2;
/** a damper resists slow movements, from braking and cornering, more than the fast blows of a kerb */
const damp = (v: number) => { const a = Math.abs(v); return a < 0.12 ? v : Math.sign(v) * (0.12 + (a - 0.12) * 0.8); };
/** the front wheel on the inside of a bend is turned more than the outer one: rad more per rad2 of steering, two fifths of what pure rolling would ask for */
const ACKER = 0.4 * 0.5 * (1.67 / BASE);
/** water in the engine, degrees C: where it is held back, by how much at most, and where it takes harm */
const WARM = 122, HOLD = 0.14, BOILS = 138;
/** downforce gained per metre an axle is pushed down, lost per metre it rises, lost when the air comes from the side, and lost per metre once the floor all but touches the road */
const NEAR = 4, FAR = 3, YAWED = 0.75, STALL = 2;
/** share of its grip a tyre may use for braking with ABS, front and rear: the rear axle always keeps something for the bend */
const ABS = [[0, 0], [1, 0.9], [0.92, 0.9]];
/** how quickly tyres grain, clean up, blister and are ground flat, and how deep a flat spot is, m: set by hand so that they matter within a stint */
const GRAIN = 9, WIPE = 26, COOK = 0.012, GRIND = 1.7e-6, DENT = 0.0075;
/** how well a brake disc works at its temperature: carbon needs some heat, and fades when it glows */
export const biting = (t: number) => 1 - 0.24 * Math.max(0, Math.min(1, (t - 1000) / 250)) - 0.22 * Math.max(0, Math.min(1, (190 - t) / 140));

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
  private wx = 0; private wy = 0; private tail = 0;
  /** Which way the road goes where the next questions are about: the wind counts by it. */
  at(tx: number, ty: number) { this.tail = this.wx * tx + this.wy * ty; }
  /** what the wind makes of the downforce and drag at a speed */
  air(v2: number) { if (!this.tail) return 1; const f = 1 - this.tail / Math.max(8, Math.sqrt(v2)); return f * f; }
  /** deceleration by drag, m/s2 */
  slows(v2: number) { return this.cd * v2 * this.air(v2); }
  set(car: Car, grip: number) {
    this.wx = car.wx; this.wy = car.wy; this.tail = 0;
    const m = (this.m = car.mass);
    this.cl = (0.5 * RHO * car.lift) / m;
    // the front axle gives up first at speed: it carries less of the downforce than of the weight
    this.front = this.cl * Math.min(1.02, (car.balance * BASE) / AR);
    this.cd = (0.5 * RHO * car.drag) / m;
    this.mu = MU * grip;
    return this;
  }
  private rub(v2: number, dip: number, air: number) { return this.mu * Math.max(0.6, 1 - LOADS * ((this.m * (G + (this.cl * air + dip) * v2) * 1.36) / 16000 - 1)); }
  /** hardest cornering at a speed, m/s2 */
  hold(v2: number, dip: number) { const air = this.air(v2); return Math.max(2, this.rub(v2, dip, air) * (G + (this.front * air + dip) * v2)); }
  /** fastest a bend of curvature k can be taken, as v2 */
  corner(k: number, dip: number) {
    if (k < 5e-4) return 14400;
    let v2 = Math.min(14400, (this.mu * G) / k);
    for (let r = 0; r < 3; r++) {
      const air = this.air(v2), mu = this.rub(v2, dip, air), room = k - mu * (this.front * air + dip);
      v2 = room > 1e-5 ? Math.min(14400, (mu * G) / room) : 14400;
    }
    return v2;
  }
}
export { G, MU };
