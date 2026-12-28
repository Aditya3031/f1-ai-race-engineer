/**
 * Things that fly, tumble, roll and come to rest: a car thrown off its wheels, and the
 * parts that break off cars. A body is its corners and its wheels; they push off the
 * ground and the walls with impulses, a few hundred times a second. Same frame as the
 * car: x forward, y left, z up, all measured from the centre of gravity.
 */
import { GIVES, yields } from "./collide";
import { GRASS, GRAVEL, touch, type Touch, type Track } from "./track";

const G = 9.81, RHO = 1.2;
export type Quat = [number, number, number, number];

export interface Disc { x: number; y: number; z: number; r: number; /** half its width */ w: number; /** turns on its own axle, so it only grips sideways */ free: boolean }
export interface Shape {
  m: number;
  /** about x, y and z, kg m2 */
  I: [number, number, number];
  /** x, y, z of every corner */
  points: number[];
  discs: Disc[];
  /** friction on tarmac */
  rub: number;
  bounce: number;
  /** drag area, m2, and how much of it lifts when the wind gets under it */
  air: number;
  sail: number;
  /** share of its spin and of its rebound that goes into bent metal when it lands hard */
  crumple?: number;
}

/** turns v by q */
export function spun(q: ArrayLike<number>, x: number, y: number, z: number, o: number[]): number[] {
  const [a, b, c, w] = [q[0], q[1], q[2], q[3]], tx = 2 * (b * z - c * y), ty = 2 * (c * x - a * z), tz = 2 * (a * y - b * x);
  o[0] = x + w * tx + b * tz - c * ty; o[1] = y + w * ty + c * tx - a * tz; o[2] = z + w * tz + a * ty - b * tx;
  return o;
}
/** and back */
export function unspun(q: ArrayLike<number>, x: number, y: number, z: number, o: number[]): number[] {
  BACK[0] = -q[0]; BACK[1] = -q[1]; BACK[2] = -q[2]; BACK[3] = q[3];
  return spun(BACK, x, y, z, o);
}
const BACK = [0, 0, 0, 1];

/** heading, nose up and left side up as one rotation */
export function quatOf(yaw: number, pitch: number, roll: number): Quat {
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(-pitch / 2), sp = Math.sin(-pitch / 2), cr = Math.cos(roll / 2), sr = Math.sin(roll / 2);
  return [sr * cp * cy - cr * sp * sy, cr * sp * cy + sr * cp * sy, cr * cp * sy - sr * sp * cy, cr * cp * cy + sr * sp * sy];
}

interface Contact { rx: number; ry: number; rz: number; nx: number; ny: number; nz: number; deep: number; mu: number; bounce: number; j: number; axle: number }

export class Rigid {
  x = 0; y = 0; z = 0;
  vx = 0; vy = 0; vz = 0;
  readonly q: Quat = [0, 0, 0, 1];
  /** turning, about the world's axes, rad/s */
  readonly o = [0, 0, 0];
  /** seconds it has hardly moved; at rest it costs nothing */
  still = 0;
  rest = false;
  /** hardest knock of the last step, m/s, and whether anything touches the ground */
  hit = 0;
  touching = false;
  /** where on the body that was */
  readonly where = [0, 0, 0];
  /** brakes on: wheels grip along as well */
  braked = 0;
  /** how far soft walls have been pushed in */
  dents: Map<number, number> | null = null;
  private at: Touch[];
  private readonly list: Contact[] = [];

  constructor(public shape: Shape) { this.at = Array.from({ length: shape.points.length / 3 + shape.discs.length }, touch); }

  get speed() { return Math.hypot(this.vx, this.vy, this.vz); }
  /** parts have come off it */
  reshape(s: Shape) { this.shape = s; this.at = Array.from({ length: s.points.length / 3 + s.discs.length }, touch); }

  /** a push J (N s) at a point given from the centre of gravity */
  push(rx: number, ry: number, rz: number, jx: number, jy: number, jz: number) {
    const { m } = this.shape;
    this.vx += jx / m; this.vy += jy / m; this.vz += jz / m;
    this.twist(ry * jz - rz * jy, rz * jx - rx * jz, rx * jy - ry * jx);
    this.rest = false;
    this.still = 0;
  }
  private twist(tx: number, ty: number, tz: number) {
    const { I } = this.shape, { q, o } = this;
    unspun(q, tx, ty, tz, A);
    spun(q, A[0] / I[0], A[1] / I[1], A[2] / I[2], A);
    o[0] += A[0]; o[1] += A[1]; o[2] += A[2];
  }
  /** how easily it gives way at r along n */
  private give(rx: number, ry: number, rz: number, nx: number, ny: number, nz: number) {
    const { I, m } = this.shape;
    unspun(this.q, ry * nz - rz * ny, rz * nx - rx * nz, rx * ny - ry * nx, B);
    return 1 / m + (B[0] * B[0]) / I[0] + (B[1] * B[1]) / I[1] + (B[2] * B[2]) / I[2];
  }

  step(h: number, track: Track) {
    if (this.rest) return;
    const { shape: s, q, o, list, at } = this, v = this.speed, x0 = this.x, y0 = this.y;
    // --- air: drag, and lift once the wind gets under the floor
    if (v > 2) {
      const k = (0.5 * RHO * s.air * v * h) / s.m;
      this.vx -= this.vx * k; this.vy -= this.vy * k; this.vz -= this.vz * k;
      if (s.sail) {
        spun(q, 0, 0, 1, A);
        const under = -(A[0] * this.vx + A[1] * this.vy + A[2] * this.vz) / v, f = (0.5 * RHO * s.sail * v * v * under * h) / s.m;
        this.vx += A[0] * f; this.vy += A[1] * f; this.vz += A[2] * f;
      }
    }
    this.vz -= G * h;
    // a body that turns about an awkward axis changes it by itself
    const { I } = s;
    unspun(q, o[0], o[1], o[2], A);
    const [a, b, c] = A, k = Math.min(1, 30 / (1e-6 + Math.hypot(a, b, c)));
    A[0] = (a + (h * (I[1] - I[2]) * b * c) / I[0]) * k; A[1] = (b + (h * (I[2] - I[0]) * c * a) / I[1]) * k; A[2] = (c + (h * (I[0] - I[1]) * a * b) / I[2]) * k;
    spun(q, A[0], A[1], A[2], o);
    this.x += this.vx * h; this.y += this.vy * h; this.z += this.vz * h;
    const [ox, oy, oz] = o, [qx, qy, qz, qw] = q, e = h / 2;
    q[0] += e * (ox * qw + oy * qz - oz * qy); q[1] += e * (oy * qw + oz * qx - ox * qz); q[2] += e * (oz * qw + ox * qy - oy * qx); q[3] -= e * (ox * qx + oy * qy + oz * qz);
    const l = 1 / Math.hypot(q[0], q[1], q[2], q[3]);
    for (let i = 0; i < 4; i++) q[i] *= l;

    // --- what touches the ground or a wall?
    list.length = 0;
    this.hit = 0;
    let sink = 0;
    const walls = track.wallsNear(this.x, this.y), W = track.walls, np = s.points.length / 3, soft = this.dents && track.padsNear(this.x, this.y);
    unspun(q, 0, 0, -1, D);
    for (let i = 0; i < np + s.discs.length; i++) {
      const d = i < np ? null : s.discs[i - np];
      if (d) support(d, D[0], D[1], D[2], C); else { C[0] = s.points[i * 3]; C[1] = s.points[i * 3 + 1]; C[2] = s.points[i * 3 + 2]; }
      spun(q, C[0], C[1], C[2], C);
      const px = this.x + C[0], py = this.y + C[1], pz = this.z + C[2], t = track.probe(px, py, at[i]);
      const deep = t.z - pz;
      if (deep > -0.004) {
        const n = 1 / Math.hypot(t.gx, t.gy, 1), digs = t.kind === GRAVEL ? 1.7 : t.kind === GRASS ? 1.15 : 1;
        sink = Math.max(sink, t.kind === GRAVEL ? 0.4 : t.kind === GRASS ? 0.14 : 0.05);
        list.push({ rx: C[0], ry: C[1], rz: C[2], nx: -t.gx * n, ny: -t.gy * n, nz: n, deep, mu: d?.free ? 1.05 : s.rub * digs, bounce: s.bounce / digs, j: 0, axle: d?.free ? 1 : 0 });
      }
      if (soft && pz - t.z < track.cushion.tall) for (const w of soft) {
        const p = track.pads[w], { deep } = track.cushion, dx = px - p.x, dy = py - p.y, on = dx * p.nx + dy * p.ny;
        if (on >= deep || on < -0.6 || Math.abs(dy * p.nx - dx * p.ny) > p.w / 2) continue;
        const was = this.dents!.get(w) ?? 0, now = Math.min(deep * GIVES, deep - on);
        if (now <= was + 1e-4) break;
        const vx = this.vx + o[1] * C[2] - o[2] * C[1], vy = this.vy + o[2] * C[0] - o[0] * C[2], vn = -(vx * p.nx + vy * p.ny);
        // a part bounces off them; a whole car goes into them
        if (s.m < 200) list.push({ rx: C[0], ry: C[1], rz: C[2], nx: p.nx, ny: p.ny, nz: 0, deep: Math.min(0.12, now - was), mu: 0.7, bounce: 0.28, j: 0, axle: 0 });
        else if (vn > 0) {
          const j = Math.min(yields(vn, now) * h, vn / this.give(C[0], C[1], C[2], p.nx, p.ny, 0)), vt = vx * -p.ny + vy * p.nx, f = Math.max(-0.5 * j, Math.min(0.5 * j, -vt * s.m * 0.4));
          this.dents!.set(w, now);
          this.shove(C[0], C[1], C[2], p.nx * j - p.ny * f, p.ny * j + p.nx * f, 0);
          if (vn * 0.6 > this.hit) { this.hit = vn * 0.6; unspun(q, C[0], C[1], C[2], this.where); }
        }
        break;
      }
      if (!walls || pz - t.z > 3.6) continue;
      for (const w of walls) {
        const ax = W[w], ay = W[w + 1], bx = W[w + 2], by = W[w + 3], L = Math.hypot(bx - ax, by - ay), ex = (bx - ax) / L, ey = (by - ay) / L;
        let nx = -ey, ny = ex;
        // the side it came from
        if ((x0 - ax) * nx + (y0 - ay) * ny < 0) { nx = -nx; ny = -ny; }
        let rx = C[0], ry = C[1], rz = C[2];
        if (d) { unspun(q, -nx, -ny, 0, E); support(d, E[0], E[1], E[2], E); spun(q, E[0], E[1], E[2], E); [rx, ry, rz] = E; }
        const X = this.x + rx, Y = this.y + ry, gap = (X - ax) * nx + (Y - ay) * ny, on = (X - ax) * ex + (Y - ay) * ey;
        if (gap >= 0 || on < 0 || on > L || gap < -3) continue;
        list.push({ rx, ry, rz, nx, ny, nz: 0, deep: -gap, mu: 0.4, bounce: 0.12, j: 0, axle: 0 });
      }
    }
    this.touching = list.length > 0;
    const down = this.vz;
    for (const k of list) {
      const vn = this.vx * k.nx + this.vy * k.ny + this.vz * k.nz + (o[1] * k.rz - o[2] * k.ry) * k.nx + (o[2] * k.rx - o[0] * k.rz) * k.ny + (o[0] * k.ry - o[1] * k.rx) * k.nz;
      if (-vn > this.hit) { this.hit = -vn; unspun(q, k.rx, k.ry, k.rz, this.where); }
      k.bounce = vn < -1.2 ? -vn * k.bounce : 0;
      // pushed out of what it has sunk into, but never thrown
      k.bounce = Math.max(k.bounce, Math.min(1.6, Math.max(0, k.deep - 0.01) * 12));
    }
    for (let r = 0; r < 4; r++) for (const k of list) {
      const { rx, ry, rz, nx, ny, nz } = k;
      let ux = this.vx + o[1] * rz - o[2] * ry, uy = this.vy + o[2] * rx - o[0] * rz, uz = this.vz + o[0] * ry - o[1] * rx;
      const vn = ux * nx + uy * ny + uz * nz, was = k.j;
      k.j = Math.max(0, was + (k.bounce - vn) / this.give(rx, ry, rz, nx, ny, nz));
      const j = k.j - was;
      if (j) this.shove(rx, ry, rz, nx * j, ny * j, nz * j);
      ux = this.vx + o[1] * rz - o[2] * ry; uy = this.vy + o[2] * rx - o[0] * rz; uz = this.vz + o[0] * ry - o[1] * rx;
      const un = ux * nx + uy * ny + uz * nz;
      let tx = ux - un * nx, ty = uy - un * ny, tz = uz - un * nz;
      if (k.axle && this.braked < 0.5) {
        // a wheel that can turn lets go along its own direction
        spun(q, 0, 1, 0, E);
        let fx = E[1] * nz - E[2] * ny, fy = E[2] * nx - E[0] * nz, fz = E[0] * ny - E[1] * nx;
        const fl = Math.hypot(fx, fy, fz);
        if (fl > 0.2) { fx /= fl; fy /= fl; fz /= fl; const along = (tx * fx + ty * fy + tz * fz) * 0.96; tx -= along * fx; ty -= along * fy; tz -= along * fz; }
      }
      const vt = Math.hypot(tx, ty, tz);
      if (vt < 1e-4) continue;
      tx /= vt; ty /= vt; tz /= vt;
      const f = Math.min(k.mu * k.j * 0.5, vt / this.give(rx, ry, rz, tx, ty, tz));
      this.shove(rx, ry, rz, -tx * f, -ty * f, -tz * f);
    }
    // what gives way takes the energy with it, so every bounce is much smaller than the last
    if (s.crumple && this.hit > 1.5) {
      const keep = 1 - s.crumple * Math.min(1, (this.hit - 1.5) / 5);
      for (let i = 0; i < 3; i++) o[i] *= keep;
      this.vz = Math.min(this.vz, Math.max(down, 1.1 + 0.55 * Math.max(0, -down)));
    }
    // a loose wheel is slowed by the ground it rolls on
    if (sink && !s.crumple && s.discs.length) {
      const keep = Math.max(0, 1 - (sink * G * s.m * s.discs[0].r * h) / (s.I[1] * (1e-3 + Math.hypot(o[0], o[1], o[2]))));
      for (let i = 0; i < 3; i++) o[i] *= keep;
    }
    // it settles
    const slow = this.touching && this.speed < 0.35 && Math.hypot(o[0], o[1], o[2]) < 0.5;
    if (slow) { this.vx *= 0.96; this.vy *= 0.96; for (let i = 0; i < 3; i++) o[i] *= 0.94; }
    this.still = slow ? this.still + h : 0;
    if (this.still > 0.7) { this.rest = true; this.vx = this.vy = this.vz = o[0] = o[1] = o[2] = 0; }
  }
  private shove(rx: number, ry: number, rz: number, jx: number, jy: number, jz: number) {
    const { m } = this.shape;
    this.vx += jx / m; this.vy += jy / m; this.vz += jz / m;
    this.twist(ry * jz - rz * jy, rz * jx - rx * jz, rx * jy - ry * jx);
  }
}
/** the point of a wheel that is furthest in one direction, all in the body's own frame */
function support(d: Disc, x: number, y: number, z: number, out: number[]) {
  const l = Math.hypot(x, z), k = l > 1e-4 ? d.r / l : 0;
  out[0] = d.x + x * k; out[1] = d.y + (Math.abs(y) < 0.02 ? 0 : Math.sign(y) * d.w); out[2] = d.z + z * k;
}
const A = [0, 0, 0], B = [0, 0, 0], C = [0, 0, 0], D = [0, 0, 0], E = [0, 0, 0];
