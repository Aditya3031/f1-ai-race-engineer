/**
 * The circuit as a tyre feels it: height, slope, surface and walls at any point.
 *
 * It is built from the same circuit model the scene is drawn from, so what a wheel
 * touches is what the screen shows. There is no drawing code here: the server runs
 * exactly this. Metres, x east, y north, z up; lateral positions are + to the left.
 */
import { CircuitModel, smoothLoop, type LinePoint } from "@/lib/replay/circuit";
import { cushionOf, markImpact, padsOf, ring, walkBarriers, type Cushion, type Pad } from "@/lib/replay/barriers";
import type { CircuitFile } from "@/lib/replay/types";
import { circuitFacts, type CircuitFacts } from "./circuits";
import { PIT_HALF, racingLine, type Line } from "./line";

export const ROAD = 0, KERB = 1, PAVED = 2, GRASS = 3, GRAVEL = 4;

/** What one wheel stands on. `i` and `p` are kept between calls, so each search starts where the last one ended. */
export interface Touch {
  i: number; s: number; lat: number;
  z: number;
  /** slope of the ground towards east and north */
  gx: number; gy: number;
  kind: number;
  /** metres beyond the white line, negative on the road */
  beyond: number;
  /** nearest pit lane station, or -1, and distance left of its middle */
  p: number; pitLat: number;
}
/** A place compared with the racing line: station, share of the way to the next, metres along the line and to its left, and the line's bend and direction there. */
export interface Spot { i: number; f: number; s: number; d: number; k: number; tx: number; ty: number }
export const spot = (): Spot => ({ i: -1, f: 0, s: 0, d: 0, k: 0, tx: 1, ty: 0 });
export const touch = (): Touch => ({ i: -1, s: 0, lat: 0, z: 0, gx: 0, gy: 0, kind: 0, beyond: 0, p: -1, pitLat: 0 });

/** Same section as the kerbs in track.ts of the 3D engine. */
export const KERB_W = 1.35;
/** The ground grid the game drives on, whatever detail the picture uses. */
export const DETAIL = 8;

export class Track {
  readonly c: CircuitModel;
  readonly facts: CircuitFacts;
  readonly n: number;
  readonly step: number;
  readonly length: number;
  readonly line: Line;
  readonly kerbL: Float32Array;
  readonly kerbR: Float32Array;
  /** walls as x1, y1, x2, y2 */
  readonly walls: Float32Array;
  /** tyre stacks or blocks in front of some of them; how far they have been pushed in is up to each session */
  readonly pads: Pad[];
  readonly cushion: Cushion;
  private soft = new Map<number, number[]>();
  /** side of the pit lane the garages are on, +1 left */
  readonly garageSide: 1 | -1;
  /** where the pit lane leaves and joins the road, metres round the lap */
  readonly pitIn: number;
  readonly pitOut: number;
  private cells = new Map<number, number[]>();
  private land: Uint8Array;
  private lw = 0;
  private lh = 0;
  private nearPit: Uint8Array;

  constructor(file: CircuitFile) {
    const c = (this.c = new CircuitModel(file, DETAIL));
    this.facts = circuitFacts(file.key);
    this.n = c.centre.n;
    this.step = c.centre.step;
    this.length = c.centre.length;
    const l = racingLine(c);
    this.line = l.line;
    this.kerbL = l.kerbL;
    this.kerbR = l.kerbR;
    this.land = this.paintLand();
    this.garageSide = this.findGarages();
    this.nearPit = new Uint8Array(this.n);
    const q: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
    let a = 0, b = 0;
    if (c.pit) {
      for (let i = 0; i < c.pit.n; i++) {
        // every stretch of road within reach: which one a car in the lane belongs to can change on the way
        const { x, y } = c.centre, u = c.pit.x[i], v = c.pit.y[i];
        for (let k = 0; k < this.n; k++) if (Math.abs(x[k] - u) < 62 && Math.abs(y[k] - v) < 62) this.nearPit[k] = 1;
      }
      c.centre.project(c.pit.x[0], c.pit.y[0], q);
      a = q.s;
      c.centre.project(c.pit.x[c.pit.n - 1], c.pit.y[c.pit.n - 1], q);
      b = q.s;
    }
    this.pitIn = a;
    this.pitOut = b;
    const runs = walkBarriers(c);
    markImpact(c, runs);
    this.cushion = cushionOf(file.key);
    this.pads = padsOf(c, runs);
    // a car's middle is at most 3.2 m from the corner that touches
    this.pads.forEach((p, i) => { const r = this.cushion.deep + 4; for (let u = Math.floor((p.x - r) / 8); u <= Math.floor((p.x + r) / 8); u++) for (let v = Math.floor((p.y - r) / 8); v <= Math.floor((p.y + r) / 8); v++) { const k = (u + 8000) * 20000 + v + 8000, l = this.soft.get(k); if (l) l.push(i); else this.soft.set(k, [i]); } });
    this.walls = this.buildWalls(runs);
  }

  /** metres from a to b going round the lap, -L/2 .. L/2 */
  gap(a: number, b: number) {
    const L = this.length, d = (((b - a) % L) + L) % L;
    return d > L / 2 ? d - L : d;
  }
  wrap(s: number) { const L = this.length; return ((s % L) + L) % L; }
  /** station at s metres */
  at(s: number) { return Math.floor(this.wrap(s) / this.step) % this.n; }

  /** Compare a point with the racing line, looking from station `o.i` on. */
  beside(x: number, y: number, o: Spot): Spot {
    const { line, n } = this, X = line.x, Y = line.y, TX = line.tx, TY = line.ty, past = (i: number) => (x - X[i]) * TX[i] + (y - Y[i]) * TY[i];
    let i = o.i, a = past(i), g = 0, f = 0, j = i;
    while (a < 0 && g++ < 300) { i = i ? i - 1 : n - 1; a = past(i); }
    while (g++ < 300) {
      j = i + 1 === n ? 0 : i + 1;
      const b = past(j);
      if (b < 0) { f = a / (a - b); break; }
      i = j;
      a = b;
    }
    const e = 1 - f, h = Math.hypot(TX[i] * e + TX[j] * f, TY[i] * e + TY[j] * f), tx = (TX[i] * e + TX[j] * f) / h, ty = (TY[i] * e + TY[j] * f) / h;
    o.i = i; o.f = f; o.tx = tx; o.ty = ty;
    o.s = line.far[i] + f * line.ds[i];
    o.d = -(x - X[i] * e - X[j] * f) * ty + (y - Y[i] * e - Y[j] * f) * tx;
    o.k = line.k[i] * e + line.k[j] * f;
    return o;
  }
  /** Station (with fraction) so many metres along the racing line, looking from station i on. */
  along(s: number, i: number) {
    const { line, n } = this, L = line.far[n], q = ((s % L) + L) % L;
    let g = 0;
    while (line.far[i] > q && g++ < n) i = i ? i - 1 : n - 1;
    while (line.far[i + 1] <= q && g++ < n) i = i + 1 === n ? 0 : i + 1;
    return i + (q - line.far[i]) / line.ds[i];
  }
  /** metres along the racing line from a to b, -L/2 .. L/2 */
  ahead(a: number, b: number) {
    const L = this.line.far[this.n], d = (((b - a) % L) + L) % L;
    return d > L / 2 ? d - L : d;
  }

  /** Everything about the ground under (x, y). */
  probe(x: number, y: number, o: Touch): Touch {
    const c = this.c, p = c.centre, n = this.n, X = p.x, Y = p.y;
    let i = o.i;
    if (i >= 0) {
      let d = (X[i] - x) ** 2 + (Y[i] - y) ** 2;
      for (let g = 0; g < 60; g++) {
        const a = i + 1 === n ? 0 : i + 1, da = (X[a] - x) ** 2 + (Y[a] - y) ** 2;
        if (da < d) { i = a; d = da; continue; }
        const b = i ? i - 1 : n - 1, db = (X[b] - x) ** 2 + (Y[b] - y) ** 2;
        if (db < d) { i = b; d = db; continue; }
        break;
      }
      if (d > 45 * 45) i = -1; // far away: another part of the lap may be closer
    }
    if (i < 0) i = Math.max(0, p.nearest(x, y, 140));
    o.i = i;
    const rx = x - X[i], ry = y - Y[i], tx = p.tx[i], ty = p.ty[i], h = this.step;
    const lat = -rx * ty + ry * tx, den = Math.max(0.35, 1 - lat * p.k[i]);
    const u = Math.max(-0.5, Math.min(0.5, (rx * tx + ry * ty) / den / h));
    const a = i ? i - 1 : n - 1, b = i + 1 === n ? 0 : i + 1, za = p.z[a], z0 = p.z[i], zb = p.z[b];
    // a smooth curve through the surveyed heights, so the road has no corners in it
    const zc = 0.5 * (0.5 - u) ** 2 * za + (0.75 - u * u) * z0 + 0.5 * (0.5 + u) ** 2 * zb;
    const slope = ((u - 0.5) * za - 2 * u * z0 + (0.5 + u) * zb) / h / den;
    o.s = (i + u) * h;
    if (o.s < 0) o.s += this.length;
    o.lat = lat;
    o.gx = slope * tx;
    o.gy = slope * ty;
    const j = u < 0 ? a : b, f = Math.abs(u), left = lat >= 0, W = left ? c.left : c.right;
    const half = W[i] + (W[j] - W[i]) * f, d = Math.abs(lat) - half;
    o.beyond = d;
    if (d <= 0) {
      o.z = zc + 0.02 + uneven(x, y);
      o.kind = ROAD;
      o.p = -1;
      return o;
    }
    const K = left ? this.kerbL : this.kerbR, k = K[i] + (K[j] - K[i]) * f;
    if (k > 0.25 && d < KERB_W * k) {
      const v = d / k;
      // the tyre and its springs swallow part of the painted ramp
      o.z = zc + 0.02 + uneven(x, y) + k * (0.034 * smooth(v / 0.7) - 0.074 * smooth((v - 1.15) / 0.2) + 0.0035 * Math.sin(o.s * 8.4) * smooth(v / 0.3));
      o.kind = KERB;
      o.p = -1;
      return o;
    }
    const near = zc - 0.015 - 0.05 * Math.min(1, d / 2), room = Math.max(3.5, Math.min(20, (left ? c.roomL : c.roomR)[i]));
    let z = near;
    const t = Math.max((d - 5) / 14, (d - 0.7 * room) / (0.3 * room));
    if (t > 0) {
      const g = c.ground(x, y), m = Math.min(1, t);
      z = near + (g - near) * m;
      o.gx += ((c.ground(x + 0.7, y) - g) / 0.7 - o.gx) * m;
      o.gy += ((c.ground(x, y + 0.7) - g) / 0.7 - o.gy) * m;
    }
    o.kind = this.cover(x, y);
    if (o.kind >= GRASS) z += (o.kind === GRAVEL ? 0.014 : 0.008) * (Math.sin(x * 3.1 + y * 1.7) + Math.sin(y * 4.3 - x * 2.2));
    // the pit lane and the apron in front of the garages
    o.p = -1;
    if (this.nearPit[i] && c.pit) {
      const q = c.pit, m = q.nearest(x, y, 24);
      if (m >= 0) {
        const ax = x - q.x[m], ay = y - q.y[m], al = -ax * q.ty[m] + ay * q.tx[m], along = ax * q.tx[m] + ay * q.ty[m];
        if (Math.abs(along) < q.step * 1.5 && al * this.garageSide < 16 && al * this.garageSide > -PIT_HALF - 4) {
          o.p = m;
          o.pitLat = al;
          // between two stations of the lane its height runs on evenly
          const e = along > 0 ? Math.min(q.n - 1, m + 1) : Math.max(0, m - 1), sl = e === m ? 0 : (q.z[e] - q.z[m]) / ((e - m) * q.step), out = al * this.garageSide,
            // at the edge of what is paved the ground takes over, without a ledge
            v = Math.min(1, Math.max(0, (d + 0.4) / 2.5)) * (1 - smooth(out > 0 ? (out - 9) / 7 : (-out - PIT_HALF - 0.4) / 3.6)), pz = q.z[m] + sl * along + 0.012;
          z = Math.abs(al) < PIT_HALF + 0.6 ? Math.max(z, z + (pz - z) * v) : z + (pz - z) * v;
          o.kind = PAVED;
          if (v > 0.9) { o.gx = sl * q.tx[m]; o.gy = sl * q.ty[m]; }
        }
      }
    }
    o.z = z;
    return o;
  }

  /** A wheel over the white line but with the car still touching the road is legal; this is the car's own measure. */
  edge(i: number, side: number) { return side > 0 ? this.c.left[i] : this.c.right[i]; }

  /** Position and direction of a point s metres round the lap, lat metres left of the middle. */
  place(s: number, lat: number) {
    const p = this.c.centre, f = this.wrap(s) / this.step, i = Math.floor(f) % this.n, j = (i + 1) % this.n, u = f - Math.floor(f);
    const tx = p.tx[i] + (p.tx[j] - p.tx[i]) * u, ty = p.ty[i] + (p.ty[j] - p.ty[i]) * u, l = Math.hypot(tx, ty) || 1;
    return { x: p.x[i] + (p.x[j] - p.x[i]) * u - (ty / l) * lat, y: p.y[i] + (p.y[j] - p.y[i]) * u + (tx / l) * lat, yaw: Math.atan2(ty, tx) };
  }

  /** Grid slot k (0 = pole): the middle of the car, whose nose stands at the line. */
  gridSlot(k: number) {
    return this.place(this.facts.gridS - k * 8 - 2.95, (k % 2 ? -1 : 1) * this.facts.poleSide * 3.2);
  }
  /** Metres along the pit lane where team k stops. */
  boxS(k: number) { return this.facts.box + this.facts.boxGap * k; }

  // ------------------------------------------------------------------ land

  /** Areas from the map as a 2 m raster, painted in the order the scene paints them. */
  private paintLand() {
    const { n, m, step, x0, y0 } = this.c.grid, S = 2, w = (this.lw = Math.ceil(((n - 1) * step) / S)), h = (this.lh = Math.ceil(((m - 1) * step) / S));
    const out = new Uint8Array(w * h).fill(GRASS);
    const fill = (p: number[], v: number) => {
      const N = p.length / 2;
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < N; i++) { lo = Math.min(lo, p[2 * i + 1]); hi = Math.max(hi, p[2 * i + 1]); }
      const from = Math.max(0, Math.floor((lo / 10 - y0) / S)), to = Math.min(h - 1, Math.ceil((hi / 10 - y0) / S)), xs: number[] = [];
      for (let r = from; r <= to; r++) {
        const y = y0 + (r + 0.5) * S;
        xs.length = 0;
        for (let i = 0, j = N - 1; i < N; j = i++) {
          const yi = p[2 * i + 1] / 10, yj = p[2 * j + 1] / 10;
          if (yi > y !== yj > y) xs.push(p[2 * i] / 10 + ((p[2 * j] - p[2 * i]) / 10) * ((y - yi) / (yj - yi)));
        }
        xs.sort((q, t) => q - t);
        for (let k = 0; k + 1 < xs.length; k += 2) out.fill(v, r * w + Math.max(0, Math.min(w, Math.round((xs[k] - x0) / S))), r * w + Math.max(0, Math.min(w, Math.round((xs[k + 1] - x0) / S))));
      }
    };
    for (const [k, v] of [["city", PAVED], ["wood", GRASS], ["scrub", GRASS], ["urban", PAVED], ["grass", GRASS], ["paved", PAVED], ["gravel", GRAVEL]] as const) for (const a of this.c.file.areas) if (a.k === k) fill(a.p, v);
    for (const a of this.c.file.areas) if (a.k === "lawn" || a.k === "tarmac") fill(a.p, a.k === "lawn" ? GRASS : PAVED);
    const width: Record<string, number> = { raceway: 10, kart: 7, major: 9, road: 6, minor: 4 };
    for (const l of this.c.file.lines) {
      const r = (l.k === "barrier" || l.k === "track" ? 0 : (l.w ?? width[l.k] ?? 0)) / 2;
      if (!r) continue;
      for (let i = 0; i + 3 < l.p.length; i += 2) {
        const ax = l.p[i] / 10, ay = l.p[i + 1] / 10, bx = l.p[i + 2] / 10, by = l.p[i + 3] / 10, L = Math.hypot(bx - ax, by - ay), q = Math.max(1, Math.ceil(L / S));
        for (let k = 0; k <= q; k++) {
          const cx = ax + ((bx - ax) * k) / q, cy = ay + ((by - ay) * k) / q;
          for (let v = Math.floor((cy - r - y0) / S); v <= (cy + r - y0) / S; v++) for (let u = Math.floor((cx - r - x0) / S); u <= (cx + r - x0) / S; u++) {
            if (u < 0 || v < 0 || u >= w || v >= h) continue;
            if (Math.hypot(x0 + (u + 0.5) * S - cx, y0 + (v + 0.5) * S - cy) < r) out[v * w + u] = PAVED;
          }
        }
      }
    }
    return out;
  }
  private cover(x: number, y: number) {
    const { x0, y0 } = this.c.grid, u = Math.floor((x - x0) / 2), v = Math.floor((y - y0) / 2);
    return u < 0 || v < 0 || u >= this.lw || v >= this.lh ? GRASS : this.land[v * this.lw + u];
  }

  // ------------------------------------------------------------------ walls

  private findGarages(): 1 | -1 {
    const pit = this.c.pit, q: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
    let vote = 0;
    if (pit) for (const b of this.c.file.buildings) if (b.k === "pit") for (let i = 0; i < b.p.length; i += 2) {
      pit.project(b.p[i] / 10, b.p[i + 1] / 10, q);
      if (q.dist < 40) vote += Math.sign(q.lat);
    }
    if (pit && !vote) vote = Math.sign(this.c.centre.project(pit.x[pit.n >> 1], pit.y[pit.n >> 1], q).lat);
    return vote >= 0 ? 1 : -1;
  }

  private buildWalls(runs: ReturnType<typeof walkBarriers>) {
    const c = this.c, seg: number[] = [], P: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
    /** a wall may never stand on the road or across the pit lane, whatever the map says */
    const clear = (x: number, y: number, off = 0.3) => {
      const k = c.centre.nearest(x, y, 48);
      if (k >= 0) { c.centre.project(x, y, P, k, 3); if (Math.abs(P.lat) < (P.lat > 0 ? c.left[P.i] : c.right[P.i]) + off && P.dist < 30) return false; }
      if (c.pit) { const q = c.pit.nearest(x, y, 24); if (q >= 0) { c.pit.project(x, y, P, q, 3); if (Math.abs(P.lat) < 4.5 && P.dist < 9) return false; } }
      return true;
    };
    const add = (ax: number, ay: number, bx: number, by: number, off?: number) => {
      const L = Math.hypot(bx - ax, by - ay);
      if (L < 0.05) return;
      const k = Math.max(1, Math.ceil(L / 6));
      for (let i = 0; i < k; i++) {
        const x1 = ax + ((bx - ax) * i) / k, y1 = ay + ((by - ay) * i) / k, x2 = ax + ((bx - ax) * (i + 1)) / k, y2 = ay + ((by - ay) * (i + 1)) / k;
        if (clear(x1, y1, off) && clear(x2, y2, off) && clear((x1 + x2) / 2, (y1 + y2) / 2, off)) seg.push(x1, y1, x2, y2);
      }
    };
    for (const run of runs) for (let i = 0; i + 1 < run.length; i++) add(run[i].x, run[i].y, run[i + 1].x, run[i + 1].y);
    // behind the walls of a street circuit no house can be touched, and one above the road not at all
    const off = (c.file.accuracy as { walls?: string } | undefined)?.walls ? 2 : undefined;
    for (const b of c.file.buildings) {
      if (b.o) continue;
      const r = ring(b.p);
      const [x, y] = r[0] ?? [1e9, 1e9];
      if (c.centre.nearest(x, y, 96) < 0) continue;
      r.forEach((a, i) => { const d = r[(i + 1) % r.length]; add(a[0], a[1], d[0], d[1], off); });
    }
    const pit = c.pit;
    if (pit) {
      // the wall between lane and road, as the scene builds it
      let px = 0, py = 0, on = false, side = 0;
      for (let i = Math.round(pit.n * 0.16); i < pit.n * 0.84; i++) {
        c.centre.project(pit.x[i], pit.y[i], P);
        const gap = Math.abs(P.lat) - (P.lat > 0 ? c.left[P.i] : c.right[P.i]) - PIT_HALF;
        if (gap < 1.4 || P.dist > 60) { on = false; continue; }
        const to = Math.sign((c.centre.x[P.i] - pit.x[i]) * -pit.ty[i] + (c.centre.y[P.i] - pit.y[i]) * pit.tx[i]), lat = to * (PIT_HALF + Math.min(gap * 0.5, 1.2));
        const x = pit.x[i] - pit.ty[i] * lat, y = pit.y[i] + pit.tx[i] * lat;
        // with a road on either side the nearer one changes: the wall ends there, it does not cross the lane
        if (to !== side) on = false;
        side = to;
        if (on) seg.push(px, py, x, y);
        px = x; py = y; on = true;
      }
    }
    seg.forEach((_, i) => {
      if (i % 4) return;
      const [ax, ay, bx, by] = seg.slice(i, i + 4), M = 4;
      for (let u = Math.floor((Math.min(ax, bx) - M) / 16); u <= Math.floor((Math.max(ax, bx) + M) / 16); u++)
        for (let v = Math.floor((Math.min(ay, by) - M) / 16); v <= Math.floor((Math.max(ay, by) + M) / 16); v++) {
          const k = (u + 4000) * 10000 + v + 4000, l = this.cells.get(k);
          if (l) l.push(i); else this.cells.set(k, [i]);
        }
    });
    return Float32Array.from(seg);
  }

  /** Walls that a car whose middle is at (x, y) could touch: offsets into `walls`. */
  wallsNear(x: number, y: number): number[] | undefined {
    return this.cells.get((Math.floor(x / 16) + 4000) * 10000 + Math.floor(y / 16) + 4000);
  }

  /** The same for what is soft: places in `pads`. */
  padsNear(x: number, y: number): number[] | undefined { return this.soft.get((Math.floor(x / 8) + 8000) * 20000 + Math.floor(y / 8) + 8000); }

  /** How far one can see from a to b before a wall is in the way, 0 .. 1. */
  sight(ax: number, ay: number, bx: number, by: number) {
    const W = this.walls, dx = bx - ax, dy = by - ay, n = Math.ceil(Math.hypot(dx, dy) / 8);
    let f = 1;
    for (let k = 0; k <= n; k++) for (const o of this.wallsNear(ax + (dx * k) / n, ay + (dy * k) / n) ?? []) {
      const ex = W[o + 2] - W[o], ey = W[o + 3] - W[o + 1], d = dx * ey - dy * ex;
      if (Math.abs(d) < 1e-9) continue;
      const qx = W[o] - ax, qy = W[o + 1] - ay, t = (qx * ey - qy * ex) / d, u = (qx * dy - qy * dx) / d;
      if (t > 0 && t < f && u >= 0 && u <= 1) f = t;
    }
    return f;
  }
}

const smooth = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
export { smooth, smoothLoop };
/** Laid tarmac is never quite level: a few millimetres over car lengths, less over shorter ones. Too fine to be surveyed, so it is made up, but the same for everybody. */
const uneven = (x: number, y: number) => 0.0022 * Math.sin(x * 0.61 + y * 0.37) * Math.sin(y * 0.53 - x * 0.29) + 0.0012 * Math.sin(x * 1.7 - y * 1.31) + 0.0008 * Math.sin(y * 2.9 + x * 2.3);
