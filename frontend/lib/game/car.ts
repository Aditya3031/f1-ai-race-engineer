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
const DRY = 800, HUBS = 100, IYAW = 1050, IPITCH = 1000, IROLL = 170, IWHEEL = 1.35;
/** size of the brake discs against the front ones */
const DISC = [1, 1, 0.88, 0.88];
/** a blow turns the whole car, wheels included */
const IR = 330, IP = 1250;
/** how far a bent wheel points aside, and how much lower a corner sits on a flat tyre or without its wheel */
const TOE = 0.075, FLAT = 0.045, DROP = 0.12;
/** the wider rear tyres hold a little more */
const WIDE = [1, 1, 1.05, 1.05];
/** stiffness of a corner, N/m: the tyre is a spring as well, and the two sit one on the other */
const KS = [190e3, 190e3, 172e3, 172e3], KT = 450e3, KU = KS.map((k) => 1 / (1 / k - 1 / KT)), BAR = [58e3, 68e3];
/** dampers, and what the rubber itself swallows, N s/m; rebound against compression; and where a damper gives way to a fast blow, m/s */
const DS = [9000, 9000, 8500, 8500], DT = 3500, REBOUND = 1.18, KNEE = 0.12, FAST = 0.4;
/** soft ground gives way under a tyre and swallows its bounce: what is left of the stiffness, and how much more it damps */
const EARTH = [0.3, 1.6];
/** rubber stops at the end of the travel, m and N/m; how far a wheel can hang down */
const STOPS = [0.031, 0.031, 0.044, 0.044], KSTOP = 3.5e5, DROOP = 0.03;
/** wheel, tyre, brake and upright, kg: they move on their own */
const HUB = [23, 23, 27, 27];
/** the links pass part of the tyres' push straight to the body: height of the roll centres over the road, m, and tangent of the pull against diving and squatting */
const ROLLC = [0.022, 0.024], ANTI = [-0.05, 0.05];
const C0 = [0, 1, 2, 3].map((i) => ((DRY + 40) * G * (i < 2 ? AR : AF)) / BASE / 2 / KS[i]);
/** slip that grips best: along (ratio) and across (tangent of the angle) */
export const KP = 0.105, AP = [0.1, 0.1, 0.07, 0.07];
/** how far the rubber is dragged across the road at that slip, as far as heat and wear go */
const DRAG = [0.118, 0.118, 0.098, 0.098];
const MU = 1.75, LOADS = 0.07, VMIN = 3.2;
/** air at 24 degrees and sea level, kg/m3 */
const RHO = 1.2;
export const density = (air: Climate) => (RHO * 297 * (air.thin ?? 1)) / (273 + air.air);
export const GEARS = [0, 14.6, 11.2, 9.1, 7.7, 6.7, 5.95, 5.35, 4.85], REVERSE = 15;
export const RPM_IDLE = 4500, RPM_MAX = 12500, RPM_SHIFT = 11900;
const ICE = 620e3, MGU = 120e3;
/** crankshaft, turbine shaft and clutch, kg m2: seen from the wheels it weighs more the lower the gear */
const CRANK = 0.034;
/** Torque of the engine at full throttle, Nm: the rules let less fuel flow below 10500 rpm, 100 kg an hour above. */
const torque = (rpm: number) => (rpm > RPM_MAX ? 0 : ((ICE * Math.min(100, 0.009 * rpm + 5.5)) / 100 / (rpm / 9.549)) * Math.min(1, 0.62 + rpm / 17000));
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
  /** density of the air for its height above the sea, 1 at sea level */
  thin?: number;
}

const NUM = ["x", "y", "z", "vx", "vy", "vz", "yaw", "yr", "pitch", "pr", "roll", "rr", "steer", "rpm", "gear", "shift", "want", "fuel", "ers", "flap", "wingL", "wingR", "nose", "tail", "body", "rear", "power", "lost", "ups", "downs", "revT", "mode", "cooling", "cogs", "boost", "oil", "cell", "pres", "under"] as const;
const ARR = ["w", "zg", "surf", "core", "wear", "disc", "bend", "flat", "spot", "turn", "rash", "scar", "pad", "sag", "hop", "side", "skew", "crown", "dirt", "fy"] as const;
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
  /** pressure from the turbo, 0..1 */
  boost = 0.3;
  /** engine oil and battery, degrees C */
  oil = 100; cell = 38;
  /** pressure in the brake lines, 0..1 */
  pres = 0;
  /** how well the floor works for the height it rides at: the air under it needs a moment to follow */
  under = 1;
  readonly w = new Float64Array(4);
  readonly zg = new Float64Array(4);
  /** tyre surface and inside, brake discs, degrees C; wear 0..1 */
  readonly surf = new Float64Array(4).fill(80);
  readonly core = new Float64Array(4).fill(80);
  readonly wear = new Float64Array(4);
  readonly disc = new Float64Array(4).fill(350);
  /** brake discs and pads worn away, 0 new .. 1 used up */
  readonly pad = new Float64Array(4);
  /** how far each tyre is pressed flat, m, and how fast each wheel moves up or down, m/s */
  readonly sag = new Float64Array(4);
  readonly hop = new Float64Array(4);
  /** sideways slip the carcass has taken up so far: it needs a stretch of road to twist */
  readonly side = new Float64Array(4);
  /** inner shoulder hotter than the outer, middle hotter than both, degrees; dirt picked up beside the road, 0..1 */
  readonly skew = new Float64Array(4);
  readonly crown = new Float64Array(4);
  readonly dirt = new Float64Array(4);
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
  /** density of the air, kg/m3 */
  rho = RHO;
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

  /** Downforce areas of the parts, m2: what each gives by the way it is set, what is left of it, the flap and the car ahead. */
  private get front_() { return Math.max(0, (1.3 + 0.714 * (this.wingLevel - 0.5)) * (0.12 + 0.88 * this.wing) * (1 - 2 * (1 - this.down))); }
  private get floor_() { return FLOOR * (0.5 + 0.5 * this.body) * (0.85 + 0.15 * this.tail) * (1 - 0.75 * (1 - this.down)); }
  private get rear_() { return (1.2 + 0.986 * (this.wingLevel - 0.5)) * this.tail * (1 - 0.66 * this.flap) * (1 - 0.6 * (1 - this.down)); }
  /** downforce and drag areas of the whole car, m2 */
  get lift() { return this.front_ + this.floor_ + this.rear_; }
  get drag() { return (1.1 + 0.5 * this.wingLevel) * this.tow * (1 - 0.24 * this.flap) * (1.12 - 0.12 * this.body) * (0.78 + 0.22 * this.tail); }
  /** share of downforce on the front axle: the front wing hangs ahead of it, the rear wing behind the rear one, so each lifts the other end a little */
  get balance() { return (AHEAD * this.front_ + MIDDLE * this.floor_ - BEHIND * this.rear_) / this.lift; }

  /** what is left of the engine's power once it has to be spared because it is too hot */
  get spared() { return 1 - HOLD * Math.max(0, Math.min(1, (this.cooling - WARM) / 12)); }

  /** Forward pull at full throttle at a speed, m/s2, if the tyres can take it. */
  pull(u: number, ers = this.mode, drag = this.drag) {
    const el = this.ers < 5e4 || !ers ? 0 : ers === 2 ? MGU : MGU * Math.min(1, this.ers / 1.2e6) * Math.max(0, Math.min(1, (84 - u) / 14)) * 0.92;
    return Math.min(9 + 0.0022 * u * u, (0.93 * ICE * this.power * this.spared + 0.955 * el) / Math.max(12, u) / this.mass) - (0.5 * this.rho * drag * u * u) / this.mass - 0.15 - 4.5e-5 * u * u;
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
      this.sag[i] = (C0[i] * KS[i]) / KT; this.hop[i] = this.side[i] = 0;
    }
    this.pitch = ((this.zg[0] + this.zg[1]) - (this.zg[2] + this.zg[3])) / 2 / BASE;
    this.roll = ((this.zg[0] + this.zg[2]) - (this.zg[1] + this.zg[3])) / 2 / 1.62;
    this.z = s / 4 - this.pitch * (AF - AR) / 2;
    track.probe(this.px, this.py, this.mid);
    this.gear = this.want = v > 1 ? best(v) : 1;
    this.rpm = Math.max(RPM_IDLE, (v / R) * GEARS[this.gear] * 9.549);
    this.hit = 0;
    this.pres = 0; this.under = 1; this.boost = 0.3;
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
    for (let i = 0; i < 4; i++) { track.probe(this.x + AX[i] * cs - TY[i] * sn, this.y + AX[i] * sn + TY[i] * cs, this.on[i]); this.zg[i] = this.on[i].z; this.w[i] = this.u / R; this.sag[i] = Math.max(0, this.rides(i) * KS[i]) / KT; this.hop[i] = this.vz; this.side[i] = 0; }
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
    for (const a of [this.wear, this.spot, this.turn, this.rash, this.scar, this.skew, this.crown, this.dirt]) a.fill(0);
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
    this.rho = density(air);
    // the turbine follows the exhaust; its electric motor helps it up and keeps it turning when the driver lifts
    const thick = this.rho / RHO, gust = 0.25 + 0.75 * c.throttle;
    this.boost += (gust - this.boost) * Math.min(1, dt / (gust > this.boost ? 0.05 + 0.14 * Math.max(0, 1 - this.rpm / RPM_MAX) : 0.45));

    for (let i = 0; i < 4; i++) {
      if (this.flat[i] > 0 && this.flat[i] < 1) this.flat[i] = Math.min(1, this.flat[i] + dt * 0.5);
      const t = this.on[i], d = (this.water[i] = t.i < 0 || t.kind === KERB || t.kind === 0 || t.kind === PAVED ? air.water(Math.max(0, t.i), t.lat) : air.water(Math.max(0, t.i), 99));
      const press = this.firm(i), dusty = air.dust && t.i >= 0 && t.kind === 0 ? air.dust(t.i, t.lat, d) : 1;
      this.soft[i] = 1 - 0.8 * press;
      // a soft tyre floats sooner than a hard one
      this.wetG[i] = waterGrip(r, d, v * (1 - 0.6 * press)) * dusty;
      // dirt and crumbs stick to hot rubber and are rolled off again on clean road
      const filth = t.kind >= GRASS ? 1 : dusty < 0.985 ? 0.25 : 0;
      this.dirt[i] += (filth - this.dirt[i]) * Math.min(1, (v * dt) / (filth > this.dirt[i] ? 14 : 110));
      // sliding heats the surface, bending the whole tyre; air, road and water carry it away
      const slide = this.heat[i] / SUB;
      this.heat[i] = 0;
      const S = this.surf[i], K = this.core[i], roll = (0.011 * this.load[i] * v) / (1 + 0.6 * press);
      const cool = (24 + 0.95 * v) * (S - air.air) + (30 + 1.1 * v) * (1 + 3.4 * d) * (S - air.track + 12 * d);
      this.surf[i] += ((0.66 * slide * r.heat - cool - 260 * (S - K)) * dt) / 3000;
      // the glowing disc inside the wheel warms rim and air, and so the tyre
      this.core[i] += ((260 * (S - K) + roll + 0.3 * (this.disc[i] - K) - 26.5 * (K - air.air)) * dt) / 13500;
      // the shoulder that carries more gets hotter: the inner one by the camber, the outer one in the bend; too much air heats the middle
      const use = this.load[i] > 50 ? Math.max(-1, Math.min(1, ((i % 2 ? 1 : -1) * this.fy[i]) / (1.6 * this.load[i]))) : 0, tilt = 9 * CAMBER[i] - 0.75 * Math.max(0, use), even = 0.45 + 0.006 * v;
      this.skew[i] += ((slide * r.heat * tilt) / 900 - even * this.skew[i]) * dt;
      this.crown[i] += ((slide * r.heat * press * 1.5) / 900 - even * this.crown[i]) * dt;
      const hot = 1 + Math.max(0, S - r.hi) * 0.02, rub = slide * 3.0e-8 * r.wear * air.abrasion * hot * this.pace * dt * (d > 0.1 && r.lo > 60 ? 0.5 : 1) * (d < 0.05 && r.lo < 60 ? 3 : 1);
      this.wear[i] = Math.min(1.2, this.wear[i] + rub * (1 + 0.5 * this.scar[i]));
      // sliding on a tyre that is cold inside tears its surface into grains; once it is warm the same sliding wipes them off
      const cold = Math.max(0, Math.min(1, (r.lo - 9 - K) / 16)) * (1 - Math.min(1, d * 8));
      this.rash[i] = Math.max(0, Math.min(1, this.rash[i] + rub * (GRAIN * cold * (1 - this.rash[i]) - WIPE * (1 - cold) * this.rash[i])));
      if (K > r.hi) this.scar[i] = Math.min(1, this.scar[i] + ((K - r.hi) / 20) * this.pace * dt * COOK);
      // a locked wheel grinds one place flat, and that place hits the road once a turn from then on
      if (this.skid[i] > 0) { this.spot[i] = Math.min(1, this.spot[i] + (this.skid[i] / SUB) * GRIND * (1 - 0.8 * Math.min(1, d * 6)) * dt); this.turn[i] = 0; this.skid[i] = 0; }
      this.grip[i] = air.grip * r.grip * tempGrip(r, 0.6 * S + 0.4 * K) * (1 - PATCH * press * press) * (1 - UNEVEN * (this.skew[i] ** 2 + this.crown[i] ** 2)) * (1 - 0.1 * this.dirt[i]) * wearGrip(this.wear[i]) * (1 - 0.045 * this.rash[i]) * (1 - 0.06 * this.scar[i]) * (1 - 0.035 * this.spot[i]);
      // brakes
      this.disc[i] += (this.work[i] / SUB - DISC[i] * (7 + 0.78 * v * thick * (0.55 + 0.45 * this.tow)) * (this.disc[i] - air.air)) * (dt / (DISC[i] * 1050 * (1 - 0.3 * this.pad[i])));
      // rubbing wears them, and carbon that glows burns away in the air
      this.pad[i] = Math.min(1, this.pad[i] + ((this.work[i] / SUB) * dt * GONE * this.pace * (1 + Math.max(0, this.disc[i] - 900) * 0.004)) / DISC[i]);
      this.work[i] = 0;
    }
    this.fuel = Math.max(0, this.fuel - 0.0278 * (0.04 + 0.96 * this.gas * Math.min(1, (0.009 * this.rpm + 5.5) / 100)) * dt * this.burn * (this.gear ? 1 : 0.3));
    this.ers = Math.min(STORE, Math.max(0, this.ers + this.flow * dt));
    // the engine warms its water; air through the side pods cools it, less in another car's wake and with broken side pods
    const wind = (5 + v) * thick * (1 - 1.1 * (1 - this.tow)) * (0.35 + 0.65 * this.body);
    this.cooling += ((this.gear || this.gas ? 1.1 : 0.4) + 7.6 * this.gas * (this.rpm / RPM_MAX) - 0.00092 * (12 + wind) * (this.cooling - air.air)) * dt * 0.55;
    // oil: heated by everything that turns, cooled through the water; battery: heated by what goes in and out of it
    const revs = this.rpm / RPM_MAX;
    this.oil += (0.9 * revs * revs * (0.4 + 0.6 * this.gas) - 0.035 * (this.oil - this.cooling)) * dt;
    this.cell += ((Math.abs(this.flow) / MGU) * 0.16 - 0.006 * (this.cell - air.air)) * dt;
    if (this.oil > SCORCH && this.damage > 0) this.power = Math.max(0.3, this.power - 0.008 * dt * this.damage);
    if (this.cooling > BOILS && this.damage > 0) this.power = Math.max(0.3, this.power - 0.012 * dt * this.damage);
  }
  private readonly work = new Float64Array(4);
  /** push of each spring on the body, and of each tyre along and across the car, in the step before */
  private readonly up = new Float64Array(4);
  /** how much harder each tyre rolls for want of air */
  private readonly soft = new Float64Array(4).fill(1);
  private readonly carX = new Float64Array(4);
  private readonly carY = new Float64Array(4);

  /** Battery power at the crank: + drives, - charges. */
  private electric(c: Controls, u: number) {
    if (this.gear <= 0 || u < 8) return 0;
    if (c.brake > 0.05 || c.throttle < 0.05) return -MGU * Math.min(1, c.brake > 0.05 ? 0.4 + c.brake : 0.25);
    if (c.throttle < 0.7 || this.ers < 1e4) return 0;
    const cool = Math.max(0.3, 1 - Math.max(0, this.cell - 58) * 0.05);
    if (c.ers === 2) return MGU * cool;
    if (c.ers === 0) return 0;
    // balanced: strong out of corners, fading where drag eats it
    return MGU * cool * Math.min(1, this.ers / 1.2e6) * Math.max(0, Math.min(1, (84 - u) / 14)) * 0.92;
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

    // --- air: it is the air that counts, not the road, and each part works by its own height over the ground
    const au = u - this.wx * cs - this.wy * sn, av = v + this.wx * sn - this.wy * cs, A = Math.hypot(au, av);
    const q = 0.5 * this.rho * A * A * (au > 0 ? 1 : 0.2), drag = 0.5 * this.rho * A * A * this.drag, fw = this.front_, fl = this.floor_, rw = this.rear_;
    // how much deeper each axle sits than that same downforce presses it by itself: braking dips the nose, a crest lifts the car
    const dipF = (this.rides(0) + this.rides(1)) / 2 - C0[0], dipR = (this.rides(2) + this.rides(3)) / 2 - C0[2], pressF = q * (AHEAD * fw + MIDDLE * fl - BEHIND * rw), pressR = q * (fw + fl + rw) - pressF;
    const lowF = dipF - pressF / 2 / KS[0], lowR = dipR - pressR / 2 / KS[2], nose = lowF + 0.25 * (lowF - lowR);
    const lean = (this.rides(0) + this.rides(2) - this.rides(1) - this.rides(3)) / 2;
    // the floor and its diffuser like to be low, but sealed off by the road the flow breaks down; it follows with a delay of its own length
    const want = RUNS * height(0.35 * lowF + 0.65 * lowR, 4.2, 3.2, 0.09) * (1 - STALL * Math.max(0, 0.35 * dipF + 0.65 * dipR - 0.045)) * (1 - 10 * lean * lean) * (1 - 0.12 * Math.min(0.3, Math.abs(this.steer)));
    this.under += (Math.max(0.5, want) - this.under) * Math.min(1, (h * A) / 2.6);
    const side = A > 4 ? 1 - YAWED * (av / A) ** 2 : 1, wing = RUNS * height(nose, 5, 3.4, 0.12) * (1 - 2 * Math.max(0, dipF - 0.047));
    const FW = q * side * fw * wing, FL = q * side * fl * this.under, RW = q * side * rw;
    const dF = AHEAD * FW + MIDDLE * FL - BEHIND * RW, DF = FW + FL + RW, dR = DF - dF;

    // --- springs: road, tyre, wheel, spring and damper, body, one on the other
    const { zg, load, squash, on, sag, hop, up } = this;
    this.scrape = 0;
    let P = 0, Q = 0, fz = 0;
    for (let i = 0; i < 4; i++) {
      const wx = this.x + AX[i] * cs - TY[i] * sn, wy = this.y + AX[i] * sn + TY[i] * cs;
      const vx = this.vx - yr * (AX[i] * sn + TY[i] * cs), vy = this.vy + yr * (AX[i] * cs - TY[i] * sn);
      const t = track.probe(wx, wy, on[i]), climb = t.gx * vx + t.gy * vy;
      // the tyre follows the slope exactly and rounds off edges shorter than itself
      zg[i] += climb * h;
      const edge = Math.max(-0.05, Math.min(0.05, (t.z - zg[i]) * 0.42));
      zg[i] += edge;
      if (Math.abs(t.z - zg[i]) > 0.4) zg[i] = t.z;
      const rise = climb + Math.max(-6, Math.min(6, edge / h)), body = this.vz + AX[i] * this.pr + TY[i] * this.rr, total = (squash[i] = this.rides(i) + FLAT * this.flat[i]);
      let f = 0;
      if (this.lost & (WHEEL << i)) {
        // no wheel there: the corner itself lies on the road
        const s = total - DROP;
        load[i] = s > 0 ? Math.max(0, Math.min(38e3, KS[i] * s + 6000 * Math.max(-1.5, Math.min(1.5, rise - body)))) : 0;
        if (s > 0) this.scrape = Math.max(this.scrape, 0.75);
        sag[i] = hop[i] = 0; f = load[i];
      } else {
        // what the tyre is short of: air, or the rubber of a flat spot that comes round
        const short = FLAT * this.flat[i] + (this.spot[i] > 0.02 ? DENT * this.spot[i] * Math.max(0, Math.cos(this.turn[i])) ** 4 : 0);
        const s = total - sag[i] + (i < 2 ? (i ? -JACK : JACK) * this.steer : 0), pressed = sag[i] - short, touches = pressed > 0, mu = HUB[i], KSU = KU[i];
        const ks = s > 0 || s < -DROOP ? KSU : 0, rest = s > 0 ? s : s < -DROOP ? s + DROOP : 0, rate = hop[i] - body, ar = Math.abs(rate);
        const cd = DS[i] * (rate > 0 ? 1 : REBOUND) * (ar < KNEE ? 1 : (KNEE + (ar - KNEE) * FAST) / ar), earth = t.kind >= GRASS, KTS = earth ? KT * EARTH[0] : KT, DTS = earth ? DT * EARTH[1] : DT, kt = touches ? KTS : 0, ct = touches ? DTS : 0;
        // the far side pulls through the anti-roll bar; the links carry some of the tyre's push past the spring; the stops push back at the end
        const k = i >> 1, other = squash[i ^ 1] - sag[i ^ 1], bar = this.lost & (WHEEL << (i ^ 1)) ? 0 : BAR[k] * (s - other), stop = s > STOPS[i] ? KSTOP * (s - STOPS[i]) : 0;
        const links = ANTI[k] * this.carX[i] - (this.carY[i] * ROLLC[k]) / TY[i], more = bar + stop + links;
        // stiff and light: solved for the end of the step, or it would shake itself apart
        const g = (mu / h) * hop[i] + kt * (pressed + rise * h) + ct * rise - ks * (rest - body * h) + cd * body - mu * G - more, z = mu / h + kt * h + ct + ks * h + cd, w = Math.max(body - 8, Math.min(body + 8, g / z));
        f = ks * (rest + (w - body) * h) + cd * (w - body) + more;
        sag[i] = Math.max(-0.1, Math.min(0.075, sag[i] + (rise - w) * h));
        hop[i] = w;
        load[i] = touches ? Math.max(0, Math.min(38e3, KTS * (sag[i] - short) + DTS * (rise - w))) : 0;
        // the plank under the middle of the floor touches the road first, its edges sit higher: that weight is no longer on the tyres
        const low = Math.max((total + squash[i ^ 1]) / 2 - 0.05, total - 0.085) - C0[i];
        if (low > 0) { f += 5e5 * low; this.scrape = Math.max(this.scrape, Math.min(1, low * 40)); }
      }
      up[i] = f; fz += f; P += AX[i] * f; Q += TY[i] * f;
    }

    // --- engine
    const { w } = this, wr = (w[2] + w[3]) / 2, ratio = this.gear > 0 ? GEARS[this.gear] : this.gear < 0 ? -REVERSE : 0;
    let thr = this.fuel > 0 && this.power > 0.2 ? c.throttle : 0;
    if (c.limiter) thr = Math.min(thr, Math.max(0, Math.min(1, (22.1 - u) * 0.5)));
    if (this.gear < 0) thr = Math.min(thr, Math.max(0, (9 + u) * 0.3));
    let rpm = Math.abs(wr * ratio) * 9.549, axle = 0, spin = 0, harvest = 0;
    const pull = this.gear === 1 || this.gear < 0 ? RPM_IDLE + 6300 * thr : RPM_IDLE;
    const slipping = rpm < pull; // clutch
    if (slipping) rpm = pull;
    if (this.neutral) this.rpm += (RPM_IDLE + 6300 * thr - this.rpm) * (thr > 0.05 ? 0.02 : 0.011);
    else this.rpm += (Math.min(RPM_MAX + 200, this.shift > 0 ? (this.want > this.gear ? rpm * 0.9 : rpm * 1.12) : rpm) - this.rpm) * 0.3;
    this.flow = 0;
    this.pres += (c.brake - this.pres) * (c.brake > this.pres ? 0.16 : 0.3);
    if (this.pres < 1e-3) this.pres = 0;
    if (ratio && !this.neutral) {
      const om = rpm / 9.549, changing = this.shift > 0, el = changing ? 0 : this.electric(c, u);
      // thin air costs little: the turbo turns faster to make up for it
      const full = this.power * this.spared * (0.9 + 0.1 * Math.min(1.1, this.rho / RHO)) * torque(rpm) * (0.45 + 0.55 * this.boost);
      // engine braking, held back in the low gears the way teams map it; thick cold oil drags more
      const fric = slipping ? 0 : Math.min(18 + rpm * 0.0062, 420 / Math.abs(ratio)) * (1 + NOTCH * this.coast) * (1 + 0.004 * Math.max(0, 90 - this.oil));
      let T = full * thr - fric * (1 - thr);
      if (changing) {
        const next = GEARS[Math.max(1, this.want)] / Math.abs(ratio);
        // the box engages the next gear before it lets go of the last one: the engine gives up revs, and they push the car on. A hurt box leaves a gap
        if (next < 1) T = (T > 0 ? 0.5 * T + (CRANK * om * (1 - next)) / 0.034 * thr : T) * this.cogs ** 3;
        // on the way down the engine is blipped to the higher revs, never quite enough: the rest comes out of the rear tyres
        else T = -Math.min(120, 0.12 * CRANK * om * (next - 1) / 0.05);
      }
      axle = (T + (el > 0 ? Math.min(el / om, 210) : 0)) * ratio * 0.955;
      if (el < 0 && this.ers < STORE) {
        // the electric motor brakes the rear axle: on the brakes it takes work off the discs, off the throttle it slows the car itself
        const k = (Math.min(-el / Math.max(om, 100), 200) * Math.abs(ratio)) / 0.955;
        if (c.brake > 0.05) harvest = k / 2; else axle -= k * Math.sign(ratio);
      }
      if (!slipping && !changing) spin = (CRANK * ratio * ratio) / 2;
      this.flow = el > 0 ? -el : 0.62 * -el;
      // the turbine drives a generator of its own at full throttle
      if (thr > 0.95 && this.boost > 0.9 && c.ers !== 2) this.flow += 46e3;
      if (this.lost & (WHEEL * 12)) axle = 0; // a broken driveshaft
    }

    // --- tyres
    const { grip, wetG, soft } = this;
    // the balance moves to the rear as the pedal comes up: the car has less weight on its nose then
    const bite = BRAKE * this.pres, share = this.bias - MOVES * (1 - this.pres);
    // a limited-slip differential passes torque to the slower wheel
    const lock = Math.max(-1, Math.min(1, (w[2] - w[3]) * 0.12)) * (Math.max(0, 60 + 45 * this.diff) + 0.32 * Math.abs(axle) * (1 + NOTCH * this.diff));
    let X = 0, Y = 0, N = 0, sx = 0, sy = 0, gas = 0, stop = 0;
    for (let i = 0; i < 4; i++) {
      const front = i < 2, t = on[i], F = load[i], bx = u - yr * TY[i], by = v + yr * AX[i];
      if (this.lost & (WHEEL << i)) {
        // no wheel there: the corner drags along the road
        const k = (0.42 * F) / Math.max(0.6, Math.hypot(bx, by)), fx = -k * bx, fy = -k * by;
        X += fx; Y += fy; N += AX[i] * fy - TY[i] * fx; sx += F * t.gx; sy += F * t.gy;
        w[i] = this.slip[i] = this.slipX[i] = this.fx[i] = this.fy[i] = this.carX[i] = this.carY[i] = this.side[i] = 0;
        continue;
      }
      // where the wheel points: the rack, its place in the bend, the way it is set up, what the push of the tyre bends in the links, and damage
      const turned = (front ? this.steer + (i ? -ACKER : ACKER) * this.steer * this.steer : 0) + TOES[i] - GIVES[i >> 1] * this.fy[i] + this.bend[i] * TOE, sd = Math.sin(turned), cd = Math.cos(turned);
      const flat = this.flat[i], vl = bx * cd + by * sd, vs = -bx * sd + by * cd, av_ = Math.abs(vl), den = Math.max(av_, VMIN);
      const kind = t.kind, wet = Math.min(1, this.water[i] * 2), off = kind === GRASS ? 0.44 - 0.2 * wet : kind === GRAVEL ? 0.5 : kind === KERB ? 0.95 - 0.24 * wet : kind === PAVED ? 0.97 - 0.05 * wet : 1;
      const mu = MU * WIDE[i] * Math.max(0.6, 1 - LOADS * (F / 4000 - 1)) * grip[i] * wetG[i] * off * (1 - 0.55 * flat) * this.leans(i, turned), top = mu * F;
      // pressed flat a tyre rolls on a smaller circle, spun fast it grows
      const re = R + GROWS * w[i] * w[i] - (sag[i] - 0.005) / 3 + FLAT * flat * 0.33;
      // the carcass has to twist before it pushes sideways, and that takes a stretch of road
      const ky = (this.side[i] += (vs / den / AP[i] - this.side[i]) * Math.min(1, (h * Math.max(av_, 2)) / TWIST[i >> 1]));
      const kx = (w[i] * re - vl) / den / KP, s = Math.hypot(kx, ky), f = s > 1e-4 ? (top * curve(s)) / s : top * 2.72;
      const spare = Math.sqrt(Math.max(0, top * top - this.fy[i] ** 2)) * R;
      let drive = 0, hold = ((bite * (front ? share : 1 - share)) / 2) * biting(this.disc[i]) * (1 - 0.6 * Math.max(0, this.pad[i] - 0.85) / 0.15);
      if (!front) {
        drive = axle / 2 + (i === 2 ? -lock : lock);
        if (a.tc && drive > 0) { const lim = spare * (a.tc > 1 ? 0.9 : 0.95) + 15; if (drive > lim) drive = lim; }
        gas += drive;
      }
      if (a.abs && hold > 0 && V > 4) { const lim = Math.max(0, spare * ABS[a.abs][front ? 0 : 1] + (front ? 0 : Math.min(0, drive))); if (hold > lim) hold = lim; }
      stop += hold;
      const J = IWHEEL + (front ? 0 : 0.35 + spin) + (h * R * R * f) / (den * KP);
      let o = w[i] + (h * (drive - f * kx * R)) / J;
      const br = (h * (hold + 6)) / J;
      o = Math.abs(o) <= br ? 0 : o - Math.sign(o) * br;
      w[i] = o;
      if (this.spot[i] > 0.02) { this.turn[i] += o * h; if (Math.abs(this.turn[i]) > Math.PI) this.turn[i] -= 2 * Math.PI * Math.sign(this.turn[i]); }
      // the discs get what the motor has not taken
      this.work[i] += (front ? hold : Math.max(0, hold - harvest)) * Math.abs(o);
      const k2 = (o * re - vl) / den / KP, Fx0 = f * k2, Fy0 = -f * ky;
      this.slip[i] = Math.hypot(k2, ky);
      this.slipX[i] = k2;
      const rubs = Math.hypot(Fx0 * k2 * KP, Fy0 * ky * DRAG[i]) * den;
      this.heat[i] += rubs;
      if (hold > 0 && av_ > 6 && Math.abs(o) * R < 0.12 * av_ && kind < GRASS) this.skid[i] += rubs;
      // loose ground has to be ploughed through and standing water pushed aside; a soft tyre rolls harder, and so does a fast one
      const plough = ((kind === GRAVEL ? 0.3 + 0.006 * V : kind === GRASS ? 0.05 : (0.0105 + 4e-7 * V * V) * soft[i]) + 0.03 * flat + 0.0006 * this.water[i] * V) * F / Math.max(2, Math.hypot(bx, by));
      let fx = Fx0 * cd - Fy0 * sd, fy = Fx0 * sd + Fy0 * cd;
      this.fx[i] = Fx0;
      this.fy[i] = Fy0;
      fx -= plough * bx;
      fy -= plough * by;
      this.carX[i] = fx; this.carY[i] = fy;
      X += fx; Y += fy;
      // the push sits a little behind the middle of the tyre, which straightens the car, until the tyre slides
      N += (AX[i] - TRAIL * Math.max(0, 1 - s)) * fy - TY[i] * fx;
      // a spinning wheel is a gyroscope: turned with the car it leans it outwards
      Q += IWHEEL * o * yr;
      sx += F * t.gx; sy += F * t.gy;
    }
    this.gas = this.neutral ? 0.45 * thr : axle > 1 ? thr * Math.max(0, Math.min(1, gas / axle)) : 0;
    this.stop = bite > 1 ? this.pres * Math.min(1, stop / bite) : 0;
    // air from the side pushes the car aside, and behind its middle: that turns the nose into the wind
    if (A > 0.05) { const f = (drag * av * 1.6) / A; X -= (drag * au) / A; Y -= f; N += FIN * f; }
    if (this.scrape) { X -= this.scrape * 1500 * Math.sign(u); }
    if (a.stability > 0 && V > 9) {
      // catch the car when it turns faster than it changes direction: that is the tail coming round
      const over = yr - Y / m / Math.max(9, u), spare = Math.abs(over) - 0.12, slip = Math.atan2(v, Math.abs(u) + 2);
      if (spare > 0 && over * yr > 0) N -= a.stability * IYAW * 6 * Math.sign(over) * spare;
      if (Math.abs(slip) > 0.05) N += a.stability * IYAW * 16 * (slip - Math.sign(slip) * 0.05);
    }

    // --- motion: the fuel sits in the middle and makes the car slower to turn only a little
    const tank = this.fuel * 0.35;
    this.vx += ((X * cs - Y * sn - sx) / m) * h;
    this.vy += ((X * sn + Y * cs - sy) / m) * h;
    this.vz += ((fz - DF) / (m - HUBS) - G) * h;
    this.yr += (N / (IYAW + tank)) * h;
    this.pr += ((P + X * CG - dF * AF + dR * AR) / (IPITCH + tank)) * h;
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
    // the driver turns a little further for what the links give way
    const held = Math.max(-full, Math.min(full, GIVES[0] * (this.fy[0] + this.fy[1]) * 0.5 + dir * (0.35 + 0.65 * a.steering) + Math.sign(s) * slipFor(Math.abs(s)) * peak));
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
    this.carX.fill(0); this.carY.set(this.fy);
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
/** the front wheel on the inside of a bend is turned more than the outer one: rad more per rad2 of steering, two fifths of what pure rolling would ask for */
const ACKER = 0.4 * 0.5 * (1.67 / BASE);
/** water in the engine, degrees C: where it is held back, by how much at most, and where it takes harm */
const WARM = 122, HOLD = 0.14, BOILS = 138;
/** downforce lost when the air comes from the side, and lost by the floor per metre once it all but touches the road */
const YAWED = 0.75, STALL = 9;
/** area of the floor, m2; share of each part's downforce that lands on the front axle, or is lifted off it */
const FLOOR = 3.55, AHEAD = 1.25, MIDDLE = 0.328, BEHIND = 0.167;
/** the areas are those of a car standing level; at speed it sinks to where they work this much better */
const RUNS = 1.08;
/** what a height over the road does to a part: `near` more per metre deeper up to `most`, `far` less per metre higher */
const height = (low: number, near: number, far: number, most: number) => (low > 0 ? 1 + most * (1 - Math.exp((-low * near) / most)) : Math.max(0.6, 1 + far * low));
/** toe: the front wheels point out a little, for a quick turn-in, the rear ones in, for calm; how far a push of 1 N across a tyre bends its links, front and rear, rad */
const TOES = [0.0015, -0.0015, -0.0022, 0.0022], GIVES = [3.5e-7, -1e-7];
/** road a tyre rolls over before it pushes sideways with most of its force, front and rear, m; how much it grows when it turns fast, m per (rad/s)2 */
const TWIST = [0.26, 0.3], GROWS = 1.05e-7;
/** The front wheels steer about an axis that leans back: turned, the inner one is pushed down and the outer one lifted, m per rad; how far behind its middle a tyre pushes sideways, m. */
const JACK = 0.006, TRAIL = 0.034;
/** grip lost to uneven heat across a tyre, per degree squared; oil that no longer protects the engine, degrees C */
const UNEVEN = 3e-5, SCORCH = 152;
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
    this.cl = (0.5 * car.rho * car.lift) / m;
    // the front axle gives up first at speed: it carries less of the downforce than of the weight
    this.front = this.cl * Math.min(1.02, (car.balance * BASE) / AR, ((1 - car.balance) * BASE) / AF);
    this.cd = (0.5 * car.rho * car.drag) / m;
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
