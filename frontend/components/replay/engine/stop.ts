/**
 * One team's crew at a pit stop: who stands where, and what hands, tools, wheels and jacks do at
 * which moment. How long a stop takes is given from outside; this only fills that time. Places are in
 * the space of the stop, see crew.ts.
 */
import * as THREE from "three";
import { CHEST, ease, FOOT, HAND, HIP, LOOK, mix, pose, span, SPLAY, stride, TILT, TWIST, X, Y, YAW, Z, type CrewArt, type Pose, type Strip } from "./crew";

/**
 * Seconds of work in all; of these a penalty is waited out first, then repairs are made; `stuck`: the wheel that takes
 * longer when the stop does; `nose`: it gets a new one, `body`: its side is patched up; `push`: it cannot go on and is
 * pushed into the garage instead.
 */
export interface Job { work: number; wait: number; fix: number; stuck: number; nose?: boolean; body?: boolean; push?: boolean }

/** gun on the nut and nut loose, old wheel comes off, new one goes on, gun on again and nut tight */
interface Corner { a: number; loose: number; p0: number; p1: number; q0: number; q1: number; b0: number; b1: number }
interface Plan { /** the car may be touched */ from: number; start: number; end: number; up: [number, number][]; down: [number, number]; corner: Corner[] }

const FRONT = [0.05, 0.3, 0.34, 0.66, 0.52, 0.88, 0.92, 1.38], BACK = [0.1, 0.46, 0.58, 0.88, 0.76, 1.08, 1.12, 1.52];
/** the quickest a crew can be, s */
const QUICK = 2.05;
function planned(j: Job): Plan {
  const start = Math.max(0, Math.min(j.wait + j.fix, j.work - QUICK)), D = j.work - start, k = Math.min(1.1, Math.max(1, D / QUICK)), late = Math.max(0, D - QUICK * k), end = j.work;
  const corner = [0, 1, 2, 3].map((i) => { const [a, loose, p0, p1, q0, q1, b0, b1] = (i < 2 ? FRONT : BACK).map((t) => start + t * k); return { a, loose, p0, p1, q0, q1, b0, b1: b1 + (i === j.stuck ? late : 0) }; });
  if (j.push) return { from: 0, start: 0, end, up: [[1e9, 2e9], [0.45, 0.65]], down: [1e9, 2e9], corner: [0, 1, 2, 3].map(() => ({ a: 1e9, loose: 1e9, p0: 1e9, p1: 2e9, q0: 1e9, q1: 2e9, b0: 1e9, b1: 1e9 })) };
  return { from: Math.min(j.wait, start), start, end, up: [[start + 0.08 * k, start + 0.26 * k], [start + 0.38 * k, start + 0.55 * k]], down: [end - 0.42, end - 0.28], corner };
}

const HUB = 0.36, RISE = 0.075, AX = [1.8, 1.8, -1.8, -1.8], OUT = [0.835, 0.835, 0.785, 0.785], SIDE = [-1, 1, -1, 1];
/** where the jacks touch the car: along it, above the road; and their cradles from the axle: length and angle */
const NOSE = [2.9, 0.094, 0.331, 0.0907], TAIL = [-2.42, 0.28, 0.414, 0.5174], AXLE = 0.055;

/** the lamps that let a car go: ahead of it, above the road, and to the side away from the garages. The driver sees them just under the halo. */
export const LIGHT = [4.6, 1.82, 0.62];
/** the frame over the car from which the air lines hang: height, and how far from its middle the lines come down along the car and across it */
export const FRAME = [3.42, 1.33, 1.3];

const GUN = 0, OFF = 1, ON = 2, JACK_F = 3, JACK_R = 4, HOLD = 5, LEAD = 6, SPARE = 7, TAKE = 8, GIVE = 9;
/** the old nose is free, the new one is on, and its people let go, s after they may begin; and where the two who carry it stand: along the car, and beside its middle */
const FREE = 0.85, SET = 3.4, DONE = 4.1, BEAR = [2.86, 1.36];
interface Member { kind: number; j: number; x: number; z: number; yaw: number; far: number; v: number; /** 0 on the way .. 1 at its place, which is the garage or the car */ b: number; post: boolean; /** 1 a new wheel, 2 an old one */ load: number; /** the way it is walking */ go: number; hx: number; hz: number; wait: number; seed: number }

/** a tool or wheel */
class Spot { readonly p = new THREE.Vector3(); readonly q = new THREE.Quaternion(); m(o: THREE.Matrix4) { return o.compose(this.p, this.q, ONE); } mix(a: Spot, b: Spot, f: number) { this.p.lerpVectors(a.p, b.p, f); this.q.slerpQuaternions(a.q, b.q, f); return this; } }
/** nine numbers in the tool's own axes: what is gripped, where the fingers point, where the palm faces */
type Grip = readonly number[];

export type Mode = "home" | "ready" | "work" | "push" | "gone";

export class Crew {
  readonly people: Member[] = [];
  mode: Mode = "home";
  /** seconds since the car stopped; it goes on counting when the car has left */
  t = -1;
  private plan = planned({ work: 2.2, wait: 0, fix: 0, stuck: 0 });
  private left = 0;
  private clock = 0;
  /** the car gets a new nose; its side is patched up */
  private swap = false;
  private patch = false;
  private shove = false;
  /** how fast it is being pushed, m/s */
  pace = 0;

  /** `side`: where the garages are, 1 right, -1 left; `door`: metres from the middle of the box to them; `full`: with the people who are not strictly needed */
  constructor(readonly side: 1 | -1, readonly door: number, full: boolean) {
    const add = (kind: number, j: number, hx: number, row: number) => this.add(kind, j, hx, side * (door + 1.5 + row * 0.95));
    for (let j = 0; j < 4; j++) {
      const f = j < 2 ? 1 : -1, row = SIDE[j] === side ? 0 : 1;
      // those behind can get past the ones in front
      add(GUN, j, AX[j] * 0.95 + row * 0.42, row);
      add(OFF, j, AX[j] * 0.95 - f * 0.85 + row * 0.42, row);
      add(ON, j, AX[j] * 0.95 + f * 0.95 + row * 0.42, row);
    }
    add(JACK_F, -1, 5.0, 0.5);
    add(JACK_R, -1, -3.9, 0.5);
    if (!full) return;
    add(HOLD, 0, 0.25, 2);
    add(HOLD, 1, -0.4, 2);
    add(LEAD, -1, 3.7, 1.0);
    add(SPARE, -1, -4.4, 1.6);
  }

  private add(kind: number, j: number, hx: number, hz: number) {
    const n = this.people.length, far = Math.sign(SIDE[j] ?? 0) !== this.side;
    this.people.push({ kind, j, x: hx, z: hz, yaw: -this.side * Math.PI / 2, far: n * 0.37, v: 0, b: 1, post: false, load: kind === ON ? 1 : 0, go: 0, hx, hz, wait: 0.55 + 0.1 * (n % 5) + (far ? 0.55 : 0), seed: n * 1.7 + 0.3 });
  }
  /** Is a new nose needed? Four more people for that, two of them bring it. */
  expect(nose: boolean) {
    if (nose === this.swap) return;
    this.swap = nose;
    if (!nose) { for (let i = this.people.length; i--; ) if (this.people[i].kind >= TAKE) this.people.splice(i, 1); return; }
    for (const j of [0, 1]) this.add(TAKE, j, BEAR[0] + 2.55, this.side * (this.door + 1.5) + SIDE[j] * BEAR[1]);
    for (const j of [0, 1]) this.add(GIVE, j, BEAR[0] + 1, this.side * (this.door + 2.75) + SIDE[j] * BEAR[1]);
  }

  /** a car is on its way; when there is no time left to walk, everybody stands where they should */
  call(late = false) {
    if (this.mode === "home" || (this.mode === "gone" && this.left > 0.9)) { this.mode = "ready"; this.t = -1; }
    if (late) for (const m of this.people) { if (m.kind === ON) m.load = 1; else if (m.kind === OFF) m.load = 0; this.arrive(m); }
  }
  /** nobody comes after all */
  cancel() { if (this.mode === "ready") { this.mode = "gone"; this.left = 9; } }
  begin(j: Job, t = 0) {
    this.plan = planned(j);
    this.patch = !!j.body;
    this.shove = !!j.push;
    const more = !!j.nose && !this.swap;
    if (more) this.expect(true);
    this.mode = "work";
    this.t = t;
    for (const m of this.people) if (t > 0.6 || (more && m.kind >= TAKE)) this.arrive(m);
  }
  /** What cannot go on is rolled away: from here on the people at it are in the space of the car, which somebody else moves. */
  push() { if (this.mode === "work") { this.mode = "push"; this.left = 0; } }
  /** It stands in the garage: `at` turns the space of the car into that of the stop. */
  parked(x: number, z: number, yaw: number) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (const m of this.people) if (m.post) { const u = m.x, v = m.z; m.x = x + c * u - s * v; m.z = z + s * u + c * v; m.yaw += yaw; m.go += yaw; m.b = 0; m.post = false; }
    this.mode = "gone";
    this.left = 9;
    this.shove = false;
  }
  release() { this.mode = "gone"; this.left = 0; this.t = Math.max(this.t, this.plan.end); }
  /** all back in the garage */
  get idle() { return this.mode === "home" || (this.mode === "gone" && this.people.every((m) => !m.post && m.b === 1)); }

  /** how far the front and the rear axle are lifted, m */
  lift(o: [number, number]) {
    const { up, down } = this.plan, t = this.t, d = this.mode === "work" || this.mode === "gone" ? 1 - span(down[0], down[1], t) : 0;
    o[0] = RISE * span(up[0][0], up[0][1], t) * d;
    o[1] = RISE * span(up[1][0], up[1][1], t) * d;
    return o;
  }
  /** the nose: 0 the old one is on the car, 1 none, 2 the new one */
  get nose() { const n = this.t - this.plan.from; return !this.swap || n < FREE ? 0 : n < SET ? 1 : 2; }
  /** wheel j: 0 the old one is on the car, 1 none, 2 the new one */
  wheel(j: number) { const c = this.plan.corner[j]; return this.t < c.p0 ? 0 : this.t < c.q1 ? 1 : 2; }
  /** guns turning a nut now: for the ear and the hand */
  get turning() { return this.mode !== "work" ? 0 : this.plan.corner.filter((c) => (this.t > c.a && this.t < c.loose) || (this.t > c.b0 && this.t < c.b1)).length; }
  /** red until the car may go, then green for a moment */
  get light() { return this.mode === "ready" || this.mode === "work" || this.mode === "push" ? 1 : this.mode === "gone" && this.left < 1.8 ? 2 : 0; }

  /** `t`: seconds since the car stopped, when it stands here. */
  step(dt: number, t: number | null) {
    this.clock += dt;
    if (this.mode === "work") this.t = t ?? this.t + dt;
    else if (this.mode === "gone" || this.mode === "push") { this.t += dt; this.left += dt; }
    for (const m of this.people) this.walk(m, dt);
    if (this.mode === "gone" && this.idle) { this.mode = "home"; this.expect(false); }
  }

  private walk(m: Member, dt: number) {
    const c = this.plan.corner[m.j], work = this.mode === "work", rolls = this.mode === "push", pushes = m.kind === OFF || m.kind === JACK_R, here = this.mode === "ready" || work || (rolls && pushes);
    if (rolls && pushes && m.post) { m.v = this.pace; m.far += dt * this.pace; m.go = Math.PI; }
    if (this.t >= 0 && this.mode !== "ready" && !this.shove) {
      if (m.kind === ON && this.t > c.q1) m.load = 0;
      if (m.kind === OFF && this.t > c.p0 && this.t < c.b1 + 1) m.load = 2;
    }
    // after the car has left everybody stays a moment
    const stay = here || (this.mode === "gone" && this.left < m.wait);
    let x = m.hx, z = m.hz;
    if (stay) {
      if ((m.kind === ON && !m.load && !work) || (m.kind === OFF && m.load === 2 && this.mode === "ready")) { x = AX[m.j] * 1.1; z = this.side * (this.door - 0.7); } else { this.act(m, this.t, P0); x = P0[X]; z = P0[Z]; }
    }
    const dx = x - m.x, dz = z - m.z, d = Math.hypot(dx, dz);
    if (m.b > 0) {
      // at its place: it goes where the work takes it, or sets off
      if (m.post === stay && (d < 0.02 || (stay && m.b === 1 && d < 1.6))) { if (m.kind >= TAKE && dt > 0) { m.far += d; m.v += (Math.min(2, d / dt) - m.v) * Math.min(1, dt * 12); if (d > 1e-3) m.go = Math.atan2(dz, dx); } else if (!rolls) m.v = 0; m.x = x; m.z = z; m.b = Math.min(1, m.b + dt / 0.35); if (m.b === 1) m.yaw = stay ? P0[YAW] : this.home(m, P0)[YAW]; return; }
      m.b = Math.max(0, m.b - dt / (m.post || !m.load ? 0.35 : 0.6));
      if (m.b > 0.3) return;
    }
    const most = work ? 4.6 : here ? (m.load ? 2.3 : 2.7) : m.load ? 1.5 : 1.8;
    m.v = Math.min(most, m.v + 7 * dt, Math.sqrt(2 * 5 * d) + 0.15);
    const fetch = stay && ((m.kind === ON && !m.load && !work) || (m.kind === OFF && m.load === 2 && this.mode === "ready")), last = fetch ? m.yaw : stay ? P0[YAW] : this.home(m, P0)[YAW];
    if (d > 0.02) m.go = Math.atan2(dz, dx);
    const go = Math.min(d, m.v * dt), to = d > (stay ? 1.1 : 0.1) && m.kind !== GIVE ? m.go : last, turn = Math.atan2(Math.sin(to - m.yaw), Math.cos(to - m.yaw));
    m.yaw += Math.max(-8 * dt, Math.min(8 * dt, turn));
    if (d > 1e-4) { m.x += (dx / d) * go; m.z += (dz / d) * go; }
    m.far += go;
    if (d - go < 0.02) {
      if (fetch) { m.load = m.kind === ON ? 1 : 0; return; }
      if (Math.abs(turn) > 0.3) return;
      if (!stay) m.load = m.kind === ON ? 1 : 0;
      m.post = stay;
      m.b = Math.max(m.b, 0.01);
    }
  }
  private arrive(m: Member) { this.act(m, this.t, P0); m.x = P0[X]; m.z = P0[Z]; m.yaw = P0[YAW]; m.b = 1; m.post = true; m.v = 0; }
  private home(m: Member, o: Pose) { stand(o, m.hx, m.hz, -this.side * Math.PI / 2 + Math.sin(m.seed) * 0.5, Math.sin(this.clock * 1.6 + m.seed) * 0.015); return o; }

  /** What somebody at its place does at the time t; before the car is here t is negative. */
  private act(m: Member, t: number, o: Pose) {
    const { plan, side } = this, k = m.kind, j = m.j, c = plan.corner[j], s = SIDE[j], ax = AX[j], f = j < 2 ? 1 : -1, breathe = Math.sin(this.clock * 1.6 + m.seed) * 0.015;
    if (this.shove && (k === OFF || k === JACK_R)) { this.roll(m, t, o); return; }
    if (this.shove && k === GUN && t > 0) { kneel(P1, ax, s * 1.80, (-s * Math.PI) / 2, s > 0 ? 1 : 0, 0.80); stand(P2, ax, s * 2.75, (-s * Math.PI) / 2, breathe); stride(o, P1, P2, (t - 0.05 * j) / 0.6); see(o, 0, 0.7, 0); return; }
    if (k === GUN) {
      const on = this.on(c, t), up = span(plan.end + 0.05, plan.end + 0.75, t);
      kneel(o, ax, s * (1.80 - 0.07 * on), (-s * Math.PI) / 2, s > 0 ? 1 : 0, 0.80 + 0.10 * on + breathe);
      if (up > 0) { stand(P1, ax, s * 1.95, (-s * Math.PI) / 2, breathe); P2.set(o); stride(o, P2, P1, up); }
      see(o, ax, t > plan.end ? 0.8 : 0.45, s * 0.8);
    } else if (k === OFF) {
      const g = -f, at = Math.atan2(-s * 0.62, -g * 0.72);
      crouch(P1, ax + g * 0.86, s * 1.74, at, 0.80, 0.62 + breathe);
      if (t < 0) { o.set(P1); rest(o); see(o, ax + 2.5 * f, 0.6, 0); return; }
      crouch(P2, ax + g * 0.70, s * 1.48, at, 0.66, 1.0);
      stride(o, P1, P2, span(0, c.a + 0.22, t));
      if (t > c.p0) { crouch(P1, ax + g * 1.29, s * 1.75, Math.atan2(-s * 0.3, -g * 0.55), 0.68, 1.0 + breathe); stride(o, P2, P1, (t - c.p0) / (c.p1 - c.p0 + 0.07)); }
      see(o, ax + g * 0.6 * span(c.p0, c.p1, t), 0.5, s * (0.9 + 0.5 * span(c.p0, c.p1, t)));
    } else if (k === ON) {
      const g = f, at = Math.atan2(-s * 0.50, -g * 0.85);
      // out of the way while the nose is off
      if (this.aside(j, t)) { crouch(o, ax + g * 1.34 + AWAY[0], s * (1.86 + AWAY[1]), at, 0.70, 0.88 + breathe); see(o, 2.8, 0.4, 0); return; }
      crouch(P1, ax + g * 1.34, s * 1.86, at, 0.70, 0.88 + breathe);
      if (t < c.q0) o.set(P1);
      else {
        crouch(P2, ax + g * 0.64, s * 1.42, at, 0.66, 1.0);
        stride(o, P1, P2, (t - c.q0) / (c.q1 - c.q0));
        if (t > c.q1) { stand(P1, ax + g * 1.22, s * 1.90, at, breathe); stride(o, P2, P1, (t - c.q1 - 0.1) / 0.6); }
      }
      see(o, t < 0 ? ax - 3 * g : ax, 0.5, t < 0 ? 0 : s * 0.8);
    } else if (k === JACK_F || k === JACK_R) {
      const front = k === JACK_F;
      bow(o, this.jack(front, t, S0), front, this.push2(front, t), breathe);
      see(o, front ? 2.2 : -2.0, 0.6, 0);
    } else if (k === HOLD) {
      const yaw = (-s * Math.PI) / 2, w = span(0, 0.42, t) * (1 - span(plan.end - 0.36, plan.end + 0.1, t)), away = t > plan.end - 0.5;
      stand(P1, 0.05, s * (away ? 1.78 : 1.92), yaw, breathe);
      crouch(P2, -0.17, s * 1.02, yaw, 0.86, 0.78 + breathe, 0.12);
      stride(o, P1, P2, w);
      see(o, -0.3, 0.9, 0);
      const h = ease((w - 0.3) / 0.7), mend = this.patch ? span(plan.from + 0.1, plan.from + 0.6, t) * (1 - span(plan.start - 0.5, plan.start, t)) : 0;
      // one hand on the halo, the other beside the headrest
      for (let n = 0; n < 2; n++) { const halo = n === (s > 0 ? 1 : 0); hand(o, n, halo ? 0.03 : -0.36, halo ? 0.90 : 0.80, s * 0.36, 0, halo ? -0.15 : -0.35, -s, 0, -1, halo ? -0.15 * s : -0.35 * s, h); }
      if (mend > 0) {
        // tape over what is torn along its side
        P7.set(o);
        crouch(P2, -0.25, s * 1.30, yaw, 0.62, 0.95 + breathe, 0.2);
        for (let n = 0; n < 2; n++) hand(P2, n, -0.25 + (n === (s > 0 ? 1 : 0) ? 0.2 : -0.2) + 0.13 * Math.sin(t * 5.5 + n * 2), 0.52 + 0.05 * Math.sin(t * 7.3 + n), s * 0.84, 0, 0.1, -s, 0, -0.2, -s);
        see(P2, -0.25, 0.5, s * 0.8);
        stride(o, P7, P2, mend);
      }
    } else if (k === LEAD) {
      if (this.swap) stand(o, 6.2, -side * 1.9, Math.atan2(side * 1.9, -5.6), breathe); else stand(o, 3.55, side * 2.35, Math.atan2(-side * 2.35, -3.2), breathe);
      see(o, 0, 0.9, 0);
      // an arm up means wait, and comes down when the car may go
      const h = span(-1, -0.2, t) * (1 - span(plan.end, plan.end + 0.35, t)), n = side > 0 ? 0 : 1;
      local(o, n, 0.42, 1.62, n ? 0.30 : -0.30, 0.1, 1, 0, 1, -0.05, 0, this.mode === "ready" ? 1 : h);
    } else if (k === SPARE) {
      stand(o, -3.4, side * 2.75, Math.atan2(-side, 0.7), breathe);
      see(o, 0, 0.7, 0);
    } else {
      const n = t < 0 ? -1 : t - plan.from;
      if (k === TAKE && n < 0.6) {
        stand(P1, BEAR[0] + 0.1, s * 2.25, (-s * Math.PI) / 2, breathe);
        this.bear(P2, m, 0);
        stride(o, P1, P2, (n - 0.05) / 0.55);
        see(o, 2.7, 0.3, 0);
      } else if (k === GIVE && n > DONE) { if (s === side) stand(o, 3.95, s * 2.7, Math.PI + s * 0.8, breathe); else stand(o, 4.5, s * 3.1, Math.PI + s * 0.8, breathe); }
      else this.bear(o, m, n);
    }
  }

  /** the people with the new front wheels stand back until the nose is on */
  private aside(j: number, t: number) { return this.swap && j < 2 && (t < 0 || t < this.plan.start - 1.05); }

  /** How far a nose is from its place on the car: the old one (0) or the new one (1), n seconds after the work on it began. */
  private carry(which: number, n: number, o: THREE.Vector3) {
    const s = this.side, home = this.door + 1.5;
    if (which) { const come = span(1.8, 2.9, n), on = span(2.85, SET, n); return o.set(1 - 0.35 * come - 0.65 * on, 0.58 - 0.36 * come - 0.22 * on, s * 3.3 * (1 - come)); }
    const pull = span(FREE, 1.45, n), away = span(1.15, 2.2, n), over = span(1.7, 3.1, n), in_ = Math.max(0, Math.min(1, ((n - 2.75) * 1.7) / (home - 3)));
    return o.set(0.65 * pull + 1.9 * away, 0.22 * pull + 0.36 * away, s * (3 * over + (home - 3) * in_));
  }
  /** One of the two at the ends of a front wing, facing each other. */
  private bear(o: Pose, m: Member, n: number) {
    const q = this.carry(m.kind === GIVE ? 1 : 0, n, V), s = SIDE[m.j], x = BEAR[0] + q.x, z = q.z + s * BEAR[1], yaw = (-s * Math.PI) / 2, high = q.y / 0.58;
    this.lug(o, m, x, z, yaw, high, q.x, q.y, q.z);
  }
  private lug(o: Pose, m: Member, x: number, z: number, yaw: number, high: number, dx: number, dy: number, dz: number) {
    const s = SIDE[m.j], w = Math.min(1, m.v / 0.5);
    crouch(P5, x, z, yaw, 0.7, 0.8, 0.2);
    if (w > 0) { const mx = m.x, mz = m.z, my = m.yaw; m.x = x; m.z = z; m.yaw = yaw; stroll(P6, m, true); m.x = mx; m.z = mz; m.yaw = my; mix(o, P5, P6, w); } else o.set(P5);
    o[Y] = 0.49 + 0.36 * high; o[HIP] = 0.72 - 0.55 * high; o[CHEST] = 1.24 - 0.88 * high;
    for (let k = 0; k < 2; k++) hand(o, k, 2.74 + dx + (k ? s : -s) * 0.17, 0.17 + dy, dz + s * 0.985, 0, -0.3, -s, 0, 1, 0);
    see(o, 2.7 + dx, 0.3 + dy, dz);
  }

  /** Those who roll a car into the garage, in the space of the car: hands on its tyres, one at the jack behind. */
  private roll(m: Member, t: number, o: Pose) {
    const s = SIDE[m.j], breathe = Math.sin(this.clock * 1.6 + m.seed) * 0.015, moves = Math.min(1, m.v / 0.5);
    if (m.kind === JACK_R) {
      const J = this.jack(false, t, S0), deep = this.push_(t);
      bow(P5, J, false, deep, breathe);
      if (moves > 0) { stroll(P6, m, true); for (let i = FOOT; i < HAND; i++) P5[i] = P5[i] + (P6[i] - P5[i]) * moves; }
      o.set(P5);
      see(o, -4 - 2 * moves, 0.6, 0);
      return;
    }
    const front = m.j < 2, x = front ? 2.30 : -1.22, z = s * 1.25, w = span(0.3 + 0.1 * m.j, 1.2 + 0.1 * m.j, t), g = front ? -1 : 1, ax = AX[m.j];
    crouch(P1, ax + g * 0.86, s * 1.74, Math.atan2(-s * 0.62, -g * 0.72), 0.80, 0.62 + breathe);
    crouch(P5, x, z, Math.PI + s * 0.25, 0.76, 0.98 + breathe, 0.13);
    if (moves > 0) { const mx = m.x, mz = m.z, my = m.yaw; m.x = x; m.z = z; m.yaw = Math.PI + s * 0.25; stroll(P6, m, true); m.x = mx; m.z = mz; m.yaw = my; for (let i = FOOT; i < HAND; i++) P5[i] = P5[i] + (P6[i] - P5[i]) * moves; }
    // both hands on the tyre, one ahead of the other
    for (let k = 0; k < 2; k++) hand(P5, k, ax + (front ? 0.22 : 0.18) + (k === (s > 0 ? 0 : 1) ? 0.02 : -0.16), 0.66 + (k === (s > 0 ? 0 : 1) ? 0 : 0.07), s * (OUT[m.j] + (k === (s > 0 ? 0 : 1) ? 0.07 : -0.05)), -1, -0.1, 0, -0.35, -1, 0);
    stride(o, P1, P5, w);
    see(o, front ? -1 : -4, 0.8, s * 1.2);
  }
  private push_(t: number) { return this.push2(false, t); }

  private on(c: Corner, t: number) { return t < 0 ? 0 : t < (c.loose + c.b0) / 2 ? span(c.a - 0.07, c.a, t) - span(c.loose, c.loose + 0.1, t) : span(c.b0 - 0.13, c.b0, t) - span(c.b1, c.b1 + 0.13, t); }
  private push2(front: boolean, t: number) { const [a, b] = this.plan.up[front ? 0 : 1], [c, d] = this.plan.down; return span(a, b, t) - span(c, d, t); }

  /** Where a jack stands, which way it points and how far its lever is down. */
  private jack(front: boolean, t: number, o: { x: number; z: number; yaw: number; angle: number }) {
    const { plan, side } = this, [px, py, long, tip] = front ? NOSE : TAIL, L = this.lift(LIFT), under = L[1] + ((L[0] - L[1]) * (px + 1.8)) / 3.6, [a] = plan.up[front ? 0 : 1], d = plan.down[1];
    const low = front ? -0.07 : -0.05, touching = Math.asin((py + under - AXLE) / long) - tip, w = t < 0 ? 0 : span(a - 0.05, a, t) * (1 - span(d, d + 0.08, t));
    o.angle = low + (touching - low) * w;
    const at = px + (front ? 1 : -1) * long * Math.cos(tip + 0.03);
    if (front) {
      // beside the car while its nose is off
      const from = this.swap || this.shove ? 1 : 0, come = t < 0 ? 0 : span(plan.start - 0.02 - 0.75 * from, a - 0.02, t), go = span(d + 0.03, plan.end + 0.34, t);
      o.x = at + (0.32 + 0.3 * from) * (1 - come) + 0.62 * go; o.z = side * (1.72 * go - 2.0 * from * (1 - come)); o.yaw = Math.PI + side * (0.75 * go - 0.45 * from * (1 - come));
    } else {
      const come = t < 0 ? 0 : span(0.02, a - 0.03, t), go = span(d + 0.03, plan.end + 0.45, t);
      o.x = at - 0.55 * (1 - come) - 0.5 * go; o.z = side * 1.55 * (1 - come); o.yaw = -side * 0.25 * (1 - come);
    }
    return o;
  }

  /** The tool or wheel somebody has in hand, at its place. False if there is none. */
  private tool(m: Member, t: number, o: Spot): boolean {
    const c = this.plan.corner[m.j], j = m.j, s = SIDE[j], ax = AX[j], f = j < 2 ? 1 : -1, L = this.lift(LIFT)[j < 2 ? 0 : 1];
    if (m.kind === GUN && this.shove && t > 0) { carried(o, m, GUN, ax, s * 2.75, (-s * Math.PI) / 2, false); return true; }
    if (m.kind === GUN) {
      const on = this.on(c, t), away = span(c.loose, c.loose + 0.16, t), low = span(this.plan.end + 0.05, this.plan.end + 0.75, t), shake = on > 0.95 ? Math.sin(t * 211) * 0.0022 : 0;
      o.p.set(ax + 0.02 * (1 - on), 0.52 + 0.10 * away, s * (1.25 + 0.19 * away));
      V.set(ax, HUB + L + shake, s * 0.957);
      o.p.lerp(V, on);
      point(o.q, 0, 0.12 * (1 - on) + 0.14 * away * (1 - on), -s);
      if (low > 0) o.mix(o, carried(TD, m, GUN, ax, s * 1.95, (-s * Math.PI) / 2, false), low);
      return true;
    }
    if (m.kind === OFF) {
      if (t < c.a) { o.p.set(ax, HUB, s * OUT[j]); o.q.identity(); return false; }
      const w = (t - c.p0) / (c.p1 - c.p0), pull = ease(w / 0.5), aside = ease((w - 0.26) / 0.74), g = -f;
      o.p.set(ax + g * 0.90 * aside, HUB + L * (1 - aside) + 0.05 * Math.sin(Math.PI * aside), s * (OUT[j] + 0.32 * pull + (1.56 - OUT[j] - 0.32) * aside));
      o.q.setFromAxisAngle(UP, g * s * 0.45 * aside);
      return w > 0;
    }
    if (m.kind === ON) {
      const w = (t - c.q0) / (c.q1 - c.q0), over = ease(w / 0.66), push = ease((w - 0.5) / 0.5), g = f;
      if (this.aside(j, t)) { o.p.set(ax + g * 0.80 + AWAY[0], HUB, s * (1.56 + AWAY[1])); o.q.setFromAxisAngle(UP, g * s * 0.35); return true; }
      o.p.set(ax + g * 0.80 * (1 - over), HUB + L * over + 0.05 * Math.sin(Math.PI * over), s * (1.56 + (OUT[j] + 0.36 - 1.56) * over - 0.36 * push));
      o.q.setFromAxisAngle(UP, g * s * 0.35 * (1 - over));
      return true;
    }
    if (m.kind === JACK_F || m.kind === JACK_R) {
      const J = this.jack(m.kind === JACK_F, t, S0);
      o.p.set(J.x, AXLE, J.z);
      o.q.setFromAxisAngle(UP, -J.yaw).multiply(Q.setFromAxisAngle(ACROSS, J.angle));
      return true;
    }
    return false;
  }

  /** where the two who carry a nose have it */
  private between(kind: number, o: THREE.Vector3) { o.set(-BEAR[0], 0, 0); for (const m of this.people) if (m.kind === kind) { o.x += m.x / 2; o.z += m.z / 2; } return o; }

  /** Everybody and everything of this crew. `old`, `next`: numbers of the compounds; `watch`: where the car is. */
  draw(art: CrewArt, stop: THREE.Matrix4, strip: Strip, ring: THREE.Color, old: number, next: number, watch: THREE.Vector3, fine: boolean, car = stop) {
    const t = this.t, gone = this.mode === "gone", rolls = this.mode === "push";
    for (const m of this.people) {
      const at = rolls && m.post && (m.kind === OFF || m.kind === JACK_R) ? car : stop;
      const home = !m.post, k = m.kind, o = PA, s = SIDE[m.j], b = ease(m.b);
      // the body
      if (m.b < 1) stroll(P3, m, k === JACK_F || k === JACK_R);
      const since = this.t - this.plan.from, waits = this.mode === "ready" || this.t < 0;
      if (m.b < 1 && ((k === GIVE && (waits || since < SET)) || (k === TAKE && !waits && since > FREE))) { const n = this.between(k, C2); this.lug(P3, m, m.x, m.z, m.yaw, 1, n.x, 0.58, n.z); }
      if (m.b > 0) { if (home) this.home(m, P4); else this.act(m, t, P4); if (gone && !home && this.left > 0.15) see(P4, watch.x, watch.y, watch.z); }
      if (m.b >= 1) o.set(P4); else if (m.b <= 0) o.set(P3); else mix(o, P3, P4, b);
      // what is in its hands
      const wheel = k === OFF || k === ON;
      let has = k === GUN || k === JACK_F || k === JACK_R || (wheel && m.load > 0);
      if (has || (k === OFF && this.mode === "work" && !this.shove)) {
        if (m.b < 1) carried(TB, m, k, m.x, m.z, m.yaw, false);
        if (m.b > 0) { if (home) carried(TA, m, k, m.hx, m.hz, P4[YAW], true); else if (!this.tool(m, t, TA) && k === OFF) has = false; }
        // lifted with bent knees once there is a hand on both sides of it
        const low = home && wheel, T = m.b <= 0 ? TB : m.b >= 1 ? TA : TC.mix(TB, TA, low ? ease(m.b / 0.55) : b), q = home ? 0 : b;
        if (low) { const dip = Math.sin(Math.PI * m.b); o[Y] -= 0.30 * dip; o[HIP] += 0.5 * dip; o[CHEST] += 0.9 * dip; }
        if (k === GUN) {
          const c = this.plan.corner[m.j], wave = home ? 1 : span(c.b1 + 0.1, c.b1 + 0.35, t);
          grip(o, 1, T, GUN_R, GUN_R, 1, 1);
          if (wave > 0 && !home && m.b > 0) local(o, 0, 0.30, 1.28 + 0.12 * wave, -0.34, 0.2, 1, 0, 1, 0, 0.1, m.b * (1 - span(this.plan.end + 0.2, this.plan.end + 0.7, t)));
          grip(o, 0, T, GUN_L, GUN_L, 1, (1 - wave) * b);
          art.gun(at, T.m(MT), strip);
          // its air line comes down from the gantry
          if (!home && Math.hypot(m.x - AX[m.j], m.z - s * 1.8) < 3.4) { V.set(0, -0.2, -0.29).applyMatrix4(MT); W.set(0, -1, -0.15).transformDirection(MT); art.hose(at, Math.sign(AX[m.j]) * FRAME[1], FRAME[0] - 0.1, s * FRAME[2], V, W); }
        } else if (wheel) {
          const c = this.plan.corner[m.j], g = (k === ON ? 1 : -1) * (m.j < 2 ? 1 : -1), side = g * s > 0 ? 1 : 0;
          // the old one is taken hold of while it is still on the car; the new one is let go of once it is
          const w = k === OFF ? (this.mode === "work" || gone ? span(c.a, c.p0, t) : 1) : 1 - span(c.q1, c.q1 + 0.16, this.mode === "ready" ? -1 : t), near = [g * 0.345, 0.1, s * 0.03, 0, -0.1, -s, -g, -0.25, 0], top = [g * 0.09, 0.345, s * 0.03, 0, 0, -s, g * 0.15, -1, 0];
          const hold = home ? ease((1 - m.b) / 0.45) : m.b < 1 ? Math.max(w, 1 - b) : w;
          grip(o, side, T, side ? CARRY_R : CARRY_L, near, q, hold);
          grip(o, 1 - side, T, side ? CARRY_L : CARRY_R, top, q, hold);
          if (has) { T.m(MT); if (s < 0) MT.multiply(HALF); art.wheel(m.j > 1, at, MT, ring, k === ON ? next : old, fine); }
        } else {
          const bar = k === JACK_F ? 0.6 : 0.66, x = k === JACK_F ? -0.74 : -0.72;
          for (let n = 0; n < 2; n++) { BAR[0] = x; BAR[1] = bar; BAR[2] = n ? 0.185 : -0.185; grip(o, n, T, BAR, BAR, 1, home ? 0 : 1); }
          art.jack(k === JACK_R, at, T.m(MT), strip);
        }
      }
      art.person(at, o, strip, fine);
    }
    if (this.swap && art.nose) for (const which of [0, 1]) {
      const n = t < 0 || this.mode === "ready" ? -1 : t - this.plan.from;
      if (which ? n >= SET : n < FREE) continue;
      const c = this.between(which ? GIVE : TAKE, C2), a = this.people.find((m) => m.kind === (which ? GIVE : TAKE))!;
      art.nose(MT.makeTranslation(c.x, a.post && a.b > 0.5 ? this.carry(which, n, V).y : 0.58, c.z).premultiply(stop), !!which);
    }
    const l = this.light;
    if (l) for (const [z, y] of [[-0.21, 0.09], [0, 0.09], [0.21, 0.09], [-0.21, -0.11], [0, -0.11], [0.21, -0.11]]) art.lamp(stop, LIGHT[0] - 0.09, LIGHT[1] + y, -this.side * LIGHT[2] + z, (l === 1) === y > 0 ? (l === 1 ? RED : GREEN) : DARK);
  }
}

// ------------------------------------------------------------------ stances

function body(o: Pose, x: number, z: number, yaw: number, y: number, hip: number, chest: number) { o[X] = x; o[Z] = z; o[YAW] = yaw; o[Y] = y; o[HIP] = hip; o[CHEST] = chest; o[TILT] = o[TWIST] = 0; o[SPLAY] = 0.12; }
/** a foot, metres ahead of the hips and to their right */
function foot(o: Pose, k: number, ahead: number, right: number, turn: number, heel = 0, up = 0) {
  const c = Math.cos(o[YAW]), s = Math.sin(o[YAW]), i = FOOT + k * 5;
  o[i] = o[X] + c * ahead - s * right; o[i + 1] = o[Z] + s * ahead + c * right; o[i + 2] = o[YAW] + turn; o[i + 3] = heel; o[i + 4] = up;
}
/** a hand, by places and directions in the space of the stop; `w`: how much of it */
function hand(o: Pose, k: number, x: number, y: number, z: number, fx: number, fy: number, fz: number, px: number, py: number, pz: number, w = 1) {
  const i = HAND + k * 9;
  NINE[0] = x; NINE[1] = y; NINE[2] = z; NINE[3] = fx; NINE[4] = fy; NINE[5] = fz; NINE[6] = px; NINE[7] = py; NINE[8] = pz;
  for (let n = 0; n < 9; n++) o[i + n] += (NINE[n] - o[i + n]) * w;
}
/** the same, seen from the body: ahead, up, to the right */
function local(o: Pose, k: number, a: number, y: number, r: number, fa: number, fy: number, fr: number, pa: number, py: number, pr: number, w = 1) {
  const c = Math.cos(o[YAW]), s = Math.sin(o[YAW]);
  hand(o, k, o[X] + c * a - s * r, y, o[Z] + s * a + c * r, c * fa - s * fr, fy, s * fa + c * fr, c * pa - s * pr, py, s * pa + c * pr, w);
}
function see(o: Pose, x: number, y: number, z: number) { o[LOOK] = x; o[LOOK + 1] = y; o[LOOK + 2] = z; }
/** hands on the thighs */
function rest(o: Pose) { for (let k = 0; k < 2; k++) local(o, k, 0.34, o[Y] - 0.02, k ? 0.2 : -0.2, 0.75, -0.6, 0, 0, -0.75, k ? -0.65 : 0.65); }
function hang(o: Pose) { for (let k = 0; k < 2; k++) local(o, k, 0.09, 0.80, k ? 0.27 : -0.27, 0.22, -1, 0, 0, 0, k ? -1 : 1); }

function stand(o: Pose, x: number, z: number, yaw: number, breathe: number) {
  body(o, x, z, yaw, 0.932, 0.05, 0.09 + breathe);
  foot(o, 0, -0.03, -0.13, -0.2); foot(o, 1, 0.04, 0.13, 0.2);
  hang(o);
  see(o, x + Math.cos(yaw) * 4, 1.2, z + Math.sin(yaw) * 4);
}
function crouch(o: Pose, x: number, z: number, yaw: number, y: number, chest: number, wide = 0.23) {
  body(o, x, z, yaw, y, chest * 0.6, chest);
  o[SPLAY] = 0.35;
  foot(o, 0, 0.17, -wide, -0.25); foot(o, 1, 0.02, wide, 0.3);
  rest(o);
}
/** bent over the handle of a jack; `deep`: how far it is pressed down */
function bow(o: Pose, J: { x: number; z: number; yaw: number; angle: number }, front: boolean, deep: number, breathe: number) {
  const bx = -0.74 * Math.cos(J.angle) - (front ? 0.6 : 0.66) * Math.sin(J.angle) + (front ? 0 : 0.02);
  crouch(o, J.x + Math.cos(J.yaw) * (bx - 0.40), J.z + Math.sin(J.yaw) * (bx - 0.40), J.yaw, 0.84 - 0.17 * deep, 0.62 + 0.36 * deep + breathe, 0.2);
}
/** on one knee, the left (0) or the right (1) */
function kneel(o: Pose, x: number, z: number, yaw: number, down: number, chest: number) {
  body(o, x, z, yaw, 0.47, chest * 0.5, chest);
  const s = down ? 1 : -1;
  foot(o, down, -0.38, 0.12 * s, 0.05 * s, 1.2); foot(o, 1 - down, 0.30, -0.19 * s, -0.12 * s);
  rest(o);
}
/** walking or running: feet stay where they are set down */
function stroll(o: Pose, m: Member, bent: boolean) {
  const v = m.v, C = 0.95 + 0.33 * v, turn = m.far / C, much = Math.min(1, v / 0.7), us = 0.6 - 0.06 * v, side = m.go - m.yaw, cs = Math.cos(side), sn = Math.sin(side);
  body(o, m.x, m.z, m.yaw, (bent ? 0.87 : 0.915) - 0.018 * v - (m.load ? 0.02 : 0) + 0.014 * Math.cos(turn * 12.566) * much, (bent ? 0.2 : 0.05) + 0.03 * v, (bent ? 0.42 : 0.1) + 0.045 * v);
  for (let k = 0; k < 2; k++) {
    const u = (turn + k * 0.5) % 1, on = u < us, w = on ? u / us : (u - us) / (1 - us), a = (on ? 0.42 - w : -0.58 + ease(w) * 0.6 + w * 0.4) * us * C * much;
    foot(o, k, a * cs, (k ? 0.095 : -0.095) + a * sn, k ? 0.1 : -0.1, 0.75 * much * (on ? span(0.5, 1, w) : 1 - ease(w * 1.4)), on ? 0 : (0.04 + 0.035 * v) * much * Math.sin(Math.PI * w));
    const c = Math.cos(u * 6.283) * much, high = 0.84 + 0.055 * v;
    local(o, k, 0.12 - 0.19 * c, high - 0.07 * c, k ? 0.25 : -0.25, 0.3 + 0.25 * v, -1 + 0.25 * v, 0, 0, 0, k ? -1 : 1);
  }
  o[TWIST] = 0.1 * Math.cos((turn % 1) * 6.283) * much;
  see(o, m.x + Math.cos(m.yaw) * 5, 1.1, m.z + Math.sin(m.yaw) * 5);
}
/** how tools and wheels are carried by somebody at (x, z) */
function carried(o: Spot, m: Member, kind: number, x: number, z: number, yaw: number, home: boolean) {
  const c = Math.cos(yaw), s = Math.sin(yaw), at = (a: number, y: number, r: number) => o.p.set(x + c * a - s * r, y, z + s * a + c * r);
  if (kind === GUN) { at(home ? 0.30 : 0.42, home ? 0.68 : 0.80, 0.27); point(o.q, c, home ? -1.6 : -0.75, s); }
  else if (kind === JACK_F || kind === JACK_R) { at(1.12, AXLE, 0); o.q.setFromAxisAngle(UP, -yaw).multiply(Q.setFromAxisAngle(ACROSS, kind === JACK_F ? -0.075 : -0.12)); }
  else { at(home ? 0.46 : m.j > 1 ? 0.40 : 0.36, home ? HUB : 0.97 + 0.008 * Math.sin(m.far * 7), 0); o.q.setFromAxisAngle(UP, Math.PI / 2 - yaw); }
  return o;
}
/** the tool's z axis along a direction, its y axis up */
function point(q: THREE.Quaternion, x: number, y: number, z: number) {
  V.set(x, y, z).normalize(); W.crossVectors(UP, V).normalize(); MT.makeBasis(W, U.crossVectors(V, W), V); q.setFromRotationMatrix(MT);
}
/** A hand goes to a tool: `a` when it is carried, `b` when it is used, f between them; w: how much it has hold of it. */
function grip(o: Pose, k: number, t: Spot, a: Grip, b: Grip, f: number, w: number) {
  if (w <= 0) return;
  for (let n = 0; n < 3; n++) { const i = n * 3; VS[n].set(a[i] + (b[i] - a[i]) * f, a[i + 1] + (b[i + 1] - a[i + 1]) * f, a[i + 2] + (b[i + 2] - a[i + 2]) * f).applyQuaternion(t.q); }
  VS[0].add(t.p);
  hand(o, k, VS[0].x, VS[0].y, VS[0].z, VS[1].x, VS[1].y, VS[1].z, VS[2].x, VS[2].y, VS[2].z, Math.min(1, w));
}

const GUN_R: Grip = [0, -0.105, -0.272, 0, -0.2, 1, 1, 0, 0], GUN_L: Grip = [-0.005, 0.104, -0.186, -1, -0.1, 0, 0, -1, 0];
const CARRY_R: Grip = [-0.352, 0.02, 0, 0, 0.25, 1, 1, 0, 0], CARRY_L: Grip = [0.352, 0.02, 0, 0, 0.25, 1, -1, 0, 0], BAR = [0, 0, 0, 1, -0.35, 0, -0.35, -1, 0];
/** where the new front wheels wait while the nose is off, from their usual place */
const AWAY = [-1.99, 1.19], C2 = new THREE.Vector3();
const RED = new THREE.Color(5, 0.06, 0.03), GREEN = new THREE.Color(0.05, 4, 0.5), DARK = new THREE.Color(0.02, 0.02, 0.02);
const P0 = pose(), P1 = pose(), P2 = pose(), P3 = pose(), P4 = pose(), P5 = pose(), P6 = pose(), P7 = pose(), PA = pose(), NINE = new Float64Array(9), LIFT: [number, number] = [0, 0], S0 = { x: 0, z: 0, yaw: 0, angle: 0 };
const ONE = new THREE.Vector3(1, 1, 1), UP = new THREE.Vector3(0, 1, 0), ACROSS = new THREE.Vector3(0, 0, 1), V = new THREE.Vector3(), W = new THREE.Vector3(), U = new THREE.Vector3(), VS = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], Q = new THREE.Quaternion(), MT = new THREE.Matrix4(), HALF = new THREE.Matrix4().makeRotationY(Math.PI);
const TA = new Spot(), TB = new Spot(), TC = new Spot(), TD = new Spot();
