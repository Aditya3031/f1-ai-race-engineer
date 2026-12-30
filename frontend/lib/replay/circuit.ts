/**
 * The circuit as geometry the scene and the logic share: measured racing line,
 * road edges, pit lane, and a height field that meets the road.
 *
 * Frames: circuit files use F1's metres (x east, y north, z up). Three.js is
 * y-up, so (x, y, z) is drawn at (x, z, -y).
 */
import { placeOf } from "./places";
import type { CircuitFile } from "./types";

export interface LinePoint { i: number; s: number; lat: number; dist: number }

/** A polyline in the ground plane with nearest-point lookup. */
export class Path {
  readonly n: number;
  readonly step: number;
  readonly length: number;
  /** unit tangent */
  readonly tx: Float32Array;
  readonly ty: Float32Array;
  /** signed curvature 1/m, + = left */
  readonly k: Float32Array;
  private cells = new Map<number, number[]>();
  private static CELL = 24;

  constructor(readonly x: Float32Array, readonly y: Float32Array, readonly z: Float32Array, readonly closed: boolean) {
    const n = (this.n = x.length);
    this.tx = new Float32Array(n);
    this.ty = new Float32Array(n);
    this.k = new Float32Array(n);
    let len = 0;
    const at = (i: number) => (closed ? (i + n) % n : Math.min(n - 1, Math.max(0, i)));
    for (let i = 0; i < n; i++) {
      const a = at(i - 1), b = at(i + 1);
      const dx = x[b] - x[a], dy = y[b] - y[a];
      const d = Math.hypot(dx, dy) || 1;
      this.tx[i] = dx / d;
      this.ty[i] = dy / d;
      if (closed || i + 1 < n) len += Math.hypot(x[at(i + 1)] - x[i], y[at(i + 1)] - y[i]);
    }
    this.length = len;
    this.step = len / (closed ? n : n - 1);
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = at(i - 2), b = at(i + 2);
      raw[i] = Math.atan2(this.tx[a] * this.ty[b] - this.ty[a] * this.tx[b], this.tx[a] * this.tx[b] + this.ty[a] * this.ty[b]) / (4 * this.step);
    }
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let j = -3; j <= 3; j++) sum += raw[at(i + j)];
      this.k[i] = sum / 7;
    }
    for (let i = 0; i < n; i++) {
      const key = this.key(x[i], y[i]);
      const list = this.cells.get(key);
      if (list) list.push(i);
      else this.cells.set(key, [i]);
    }
  }

  private key(x: number, y: number) {
    return (Math.floor(x / Path.CELL) + 5000) * 10000 + Math.floor(y / Path.CELL) + 5000;
  }

  index(i: number) {
    return this.closed ? ((i % this.n) + this.n) % this.n : Math.min(this.n - 1, Math.max(0, i));
  }

  /** Index of the closest vertex within ~reach metres, or -1. */
  nearest(px: number, py: number, reach = 48): number {
    const r = Math.max(1, Math.ceil(reach / Path.CELL));
    const cx = Math.floor(px / Path.CELL), cy = Math.floor(py / Path.CELL);
    let best = -1, bd = Infinity;
    for (let dx = -r; dx <= r; dx++)
      for (let dy = -r; dy <= r; dy++) {
        const list = this.cells.get((cx + dx + 5000) * 10000 + cy + dy + 5000);
        if (!list) continue;
        for (const i of list) {
          const d = (this.x[i] - px) ** 2 + (this.y[i] - py) ** 2;
          if (d < bd) { bd = d; best = i; }
        }
      }
    return best;
  }

  /** Project onto the path. `hint` keeps the search local, so parallel straights never swap. */
  project(px: number, py: number, out: LinePoint, hint = -1, window = 40): LinePoint {
    let best = -1, bd = Infinity;
    if (hint >= 0) {
      for (let j = -window; j <= window; j++) {
        const i = this.index(hint + j);
        const d = (this.x[i] - px) ** 2 + (this.y[i] - py) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      if (bd > 60 * 60) best = -1;
    }
    if (best < 0) best = this.nearest(px, py, 120);
    if (best < 0) { out.i = 0; out.s = 0; out.lat = 0; out.dist = Infinity; return out; }
    const rx = px - this.x[best], ry = py - this.y[best];
    const along = rx * this.tx[best] + ry * this.ty[best];
    out.i = best;
    out.s = best * this.step + along;
    if (this.closed) out.s = ((out.s % this.length) + this.length) % this.length;
    out.lat = -rx * this.ty[best] + ry * this.tx[best];
    out.dist = Math.hypot(rx, ry);
    return out;
  }

  lerp(arr: Float32Array, s: number): number {
    const f = this.closed ? (((s / this.step) % this.n) + this.n) % this.n : Math.min(this.n - 1, Math.max(0, s / this.step));
    const i = Math.floor(f);
    return arr[i] + (arr[this.index(i + 1)] - arr[i]) * (f - i);
  }
}

const pairs = (cm: number[], axis: 0 | 1) => Float32Array.from({ length: cm.length / 2 }, (_, i) => cm[i * 2 + axis] / 100);
const metres = (cm: number[]) => Float32Array.from(cm, (v) => v / 100);

/** Where the road runs over itself on a bridge: stations of the middle of the crossing, and the stretch of the upper road that is bridge. */
export interface Crossing { upper: number; lower: number; from: number; to: number; /** half width of the opening underneath, from the middle of the lower road */ half: number }

export type Biome = "temperate" | "tropical" | "desert" | "mediterranean";
const BIOMES: Record<number, Biome> = { 63: "desert", 149: "desert", 150: "desert", 70: "desert", 14: "tropical", 61: "tropical", 144: "desert" };

export class CircuitModel {
  readonly centre: Path;
  /** the line F1's position feed snaps every car to */
  readonly line: Path;
  readonly pit: Path | null;
  readonly left: Float32Array;
  readonly right: Float32Array;
  readonly biome: Biome;
  /** racing-line offset from the centreline at each centre station, + = left */
  readonly lineLat: Float32Array;
  /** free ground beside the road before another piece of road begins */
  readonly roomL: Float32Array;
  readonly roomR: Float32Array;

  readonly grid: { n: number; m: number; step: number; x0: number; y0: number; h: Float32Array };
  readonly crossings: Crossing[];
  /** 1 on the stations that are bridge */
  readonly deck: Uint8Array;
  private demN: number;
  private dem: Float32Array;
  private demX0: number;
  private demY0: number;
  private demStep: number;
  readonly demSize: number;

  constructor(readonly file: CircuitFile, detail: number) {
    this.centre = new Path(pairs(file.centre_cm, 0), pairs(file.centre_cm, 1), metres(file.z_cm), true);
    this.left = metres(file.left_cm);
    this.right = metres(file.right_cm);
    levelHairpins(this.centre, this.left, this.right);
    const lx = pairs(file.line_cm, 0), ly = pairs(file.line_cm, 1);
    const lz = new Float32Array(lx.length);
    for (let i = 0; i < lx.length; i++) lz[i] = this.centre.z[Math.max(0, this.centre.nearest(lx[i], ly[i], 72))];
    this.line = new Path(lx, ly, lz, true);
    this.pit = file.pit_cm && file.pit_z_cm ? new Path(pairs(file.pit_cm, 0), pairs(file.pit_cm, 1), metres(file.pit_z_cm), false) : null;
    this.biome = placeOf(file.key).biome ?? BIOMES[file.key] ?? (Math.abs(file.lat) < 24 ? "tropical" : Math.abs(file.lat) < 42 ? "mediterranean" : "temperate");

    const n = this.centre.n;
    this.lineLat = new Float32Array(n);
    const p: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
    for (let i = 0; i < this.line.n; i++) {
      this.centre.project(this.line.x[i], this.line.y[i], p);
      this.lineLat[p.i] = p.lat;
    }
    for (let i = 1; i < n; i++) if (this.lineLat[i] === 0) this.lineLat[i] = this.lineLat[i - 1];
    this.lineLat = smoothLoop(this.lineLat, 3);

    this.deck = new Uint8Array(n);
    this.crossings = this.findCrossings();
    this.roomL = this.measureRoom(1);
    this.roomR = this.measureRoom(-1);

    const t = file.terrain;
    this.demN = t.n;
    this.dem = Float32Array.from(t.z_dm, (v) => v / 10);
    this.demSize = t.size_m;
    this.demStep = t.size_m / (t.n - 1);
    this.demX0 = t.centre_m[0] - t.size_m / 2;
    this.demY0 = t.centre_m[1] - t.size_m / 2;
    this.grid = this.buildGrid(detail);
  }

  private findCrossings(): Crossing[] {
    const c = this.centre, n = c.n, out: Crossing[] = [];
    const near: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
    for (let i = 0; i < n; i++) {
      let best = -1, bd = 3;
      // another stretch of road within a couple of metres in plan, and well below
      for (let j = 0; j < n; j++) {
        if (Math.min(Math.abs(i - j), n - Math.abs(i - j)) * c.step < 60 || c.z[i] - c.z[j] < 3) continue;
        const d = Math.hypot(c.x[i] - c.x[j], c.y[i] - c.y[j]);
        if (d < bd) { bd = d; best = j; }
      }
      if (best < 0 || out.some((o) => Math.min(Math.abs(o.upper - i), n - Math.abs(o.upper - i)) * c.step < 40)) continue;
      const half = Math.max(this.left[best], this.right[best]) + 2.4;
      const over = (k: number) => {
        const q = c.index(k);
        for (const e of [this.left[q], 0, -this.right[q]]) {
          c.project(c.x[q] - c.ty[q] * e, c.y[q] + c.tx[q] * e, near, best, 30);
          if (Math.abs(near.lat) < half + 0.6) return true;
        }
        return false;
      };
      let from = i, to = i;
      while (over(from - 1) && i - from < 40) from--;
      while (over(to + 1) && to - i < 40) to++;
      for (let k = from; k <= to; k++) this.deck[c.index(k)] = 1;
      out.push({ upper: i, lower: best, from, to, half });
    }
    return out;
  }

  /** How far the verge may extend before it meets road again or folds over itself. */
  private measureRoom(side: 1 | -1): Float32Array {
    const c = this.centre, n = c.n;
    const w = side > 0 ? this.left : this.right;
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let room = 60;
      for (let d = 4; d < 60; d += 4) {
        const off = side * (w[i] + d);
        const x = c.x[i] - c.ty[i] * off, y = c.y[i] + c.tx[i] * off;
        const j = c.nearest(x, y, 24);
        if (j < 0) continue;
        const along = Math.min(Math.abs(j - i), n - Math.abs(j - i)) * c.step;
        const dj = Math.hypot(c.x[j] - x, c.y[j] - y);
        if (along > d + w[i] + 20 && dj < d + Math.max(this.left[j], this.right[j])) { room = d * 0.5; break; }
      }
      const inside = c.k[i] * side > 0.004 ? 1 / Math.abs(c.k[i]) - w[i] : 60;
      out[i] = Math.max(1.5, Math.min(room, inside * 0.7));
    }
    let r = out;
    for (let pass = 0; pass < 2; pass++) {
      const e = r.slice();
      for (let i = 0; i < n; i++) for (let j = -4; j <= 4; j++) e[i] = Math.min(e[i], r[(i + j + n) % n]);
      r = e;
    }
    return smoothLoop(r, 4);
  }

  /** Surveyed terrain height (already shifted to meet the track's datum). */
  demHeight(x: number, y: number): number {
    const fx = Math.min(this.demN - 1.001, Math.max(0, (x - this.demX0) / this.demStep));
    const fy = Math.min(this.demN - 1.001, Math.max(0, (y - this.demY0) / this.demStep));
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, N = this.demN, d = this.dem;
    return (d[j * N + i] * (1 - u) + d[j * N + i + 1] * u) * (1 - v) + (d[(j + 1) * N + i] * (1 - u) + d[(j + 1) * N + i + 1] * u) * v;
  }

  /**
   * Fine height grid around the circuit. Within a few metres of tarmac it is
   * the road's own height; it eases into the surveyed terrain over ~70 m.
   */
  private buildGrid(step: number) {
    const c = this.centre;
    const M = 260;
    const ext = (a: Float32Array) => [Math.min(...a) - M, Math.max(...a) + M];
    const [x0, x1] = ext(c.x), [y0, y1] = ext(c.y);
    const n = Math.ceil((x1 - x0) / step) + 1, m = Math.ceil((y1 - y0) / step) + 1;
    const near = new Float32Array(n * m).fill(1e9);
    const level = new Float32Array(n * m);
    const stamp = (p: Path, half: (i: number) => number) => {
      const R = 80;
      const r = Math.ceil(R / step);
      for (let i = 0; i < p.n; i += 2) {
        const ci = Math.round((p.x[i] - x0) / step), cj = Math.round((p.y[i] - y0) / step);
        const w = half(i);
        for (let a = Math.max(0, ci - r); a <= Math.min(n - 1, ci + r); a++)
          for (let b = Math.max(0, cj - r); b <= Math.min(m - 1, cj + r); b++) {
            const d = Math.hypot(x0 + a * step - p.x[i], y0 + b * step - p.y[i]) - w;
            const q = b * n + a;
            if (d < near[q]) { near[q] = d; level[q] = p.z[i]; }
          }
      }
    };
    stamp(c, (i) => Math.max(this.left[i], this.right[i]));
    if (this.pit) stamp(this.pit, () => 5);
    // under a bridge the land belongs to the lower road
    for (const o of this.crossings) for (let k = -Math.ceil(26 / c.step); k <= Math.ceil(26 / c.step); k++) {
      const i = c.index(o.lower + k), r = Math.ceil(o.half / step) + 1, ci = Math.round((c.x[i] - x0) / step), cj = Math.round((c.y[i] - y0) / step);
      for (let a = Math.max(0, ci - r); a <= Math.min(n - 1, ci + r); a++) for (let b = Math.max(0, cj - r); b <= Math.min(m - 1, cj + r); b++) {
        const d = Math.hypot(x0 + a * step - c.x[i], y0 + b * step - c.y[i]);
        if (d < o.half + step * 0.5) { near[b * n + a] = Math.min(near[b * n + a], 0); level[b * n + a] = c.z[i]; }
      }
    }
    const h = new Float32Array(n * m);
    for (let b = 0; b < m; b++)
      for (let a = 0; a < n; a++) {
        const q = b * n + a;
        const g = this.demHeight(x0 + a * step, y0 + b * step);
        const d = near[q];
        if (d > 1e8) { h[q] = g; continue; }
        const f = smoothstep(6, 75, d);
        // under the tarmac the ground drops away so it can never poke through
        const sink = d < step * 1.5 ? 0.55 : 0.12;
        h[q] = (level[q] - sink) * (1 - f) + g * f;
      }
    // garages open at lane level, so the land may not stand up inside the pit building
    if (this.pit) for (const item of this.file.buildings) {
      if (item.k !== "pit") continue;
      const p = item.p, k = p.length / 2;
      for (let b = 0; b < m; b++)
        for (let a = 0; a < n; a++) {
          const x = (x0 + a * step) * 10, y = (y0 + b * step) * 10;
          let inn = false;
          for (let i = 0, j = k - 1; i < k; j = i++) if (p[2 * i + 1] > y !== p[2 * j + 1] > y && x < ((p[2 * j] - p[2 * i]) * (y - p[2 * i + 1])) / (p[2 * j + 1] - p[2 * i + 1]) + p[2 * i]) inn = !inn;
          const q = inn ? this.pit.nearest(x / 10, y / 10, 72) : -1;
          if (q >= 0) h[b * n + a] = Math.min(h[b * n + a], this.pit.z[q] - 0.5);
        }
    }
    return { n, m, step, x0, y0, h };
  }

  /** Ground height anywhere: fine grid near the circuit, survey beyond it. */
  ground(x: number, y: number): number {
    const { n, m, step, x0, y0, h } = this.grid;
    const fx = (x - x0) / step, fy = (y - y0) / step;
    if (fx < 0 || fy < 0 || fx >= n - 1 || fy >= m - 1) return this.demHeight(x, y);
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
    return (h[j * n + i] * (1 - u) + h[j * n + i + 1] * u) * (1 - v) + (h[(j + 1) * n + i] * (1 - u) + h[(j + 1) * n + i + 1] * u) * v;
  }

  /** Point beside the road: s metres into the lap, `lat` metres left of centre. */
  beside(s: number, lat: number): [number, number] {
    const c = this.centre;
    const i = c.index(Math.round(s / c.step));
    return [c.x[i] - c.ty[i] * lat, c.y[i] + c.tx[i] * lat];
  }
}

/**
 * On the inside of a hairpin all cross-sections of the road meet within a few metres, and the
 * height the road loses along its middle would become a step there. Such places are held level
 * and the height is made up in the 40 m before and after: a few centimetres, and none beyond.
 */
function levelHairpins(p: Path, left: Float32Array, right: Float32Array) {
  const { n, z, k, step } = p, W = Math.round(40 / step);
  // how much road there is on the inside, a wheel's width beyond the edge, for each metre along the middle; at nothing the sections meet
  const inner = Float32Array.from(k, (c, i) => {
    const j = (i + 1) % n, at = (q: number) => (c > 0 ? left[q] + 1.2 : -right[q] - 1.2), a = at(i), b = at(j);
    return ((p.x[j] - p.ty[j] * b - p.x[i] + p.ty[i] * a) * p.tx[i] + (p.y[j] + p.tx[j] * b - p.y[i] - p.tx[i] * a) * p.ty[i]) / step;
  });
  const open = smoothLoop(Float32Array.from(inner, (_, i) => { let m = 1; for (let j = -3; j <= 3; j++) m = Math.min(m, inner[(i + j + n) % n]); return Math.min(1, Math.max(0, (m - 0.2) / 0.5)); }), 2);
  const rise = Float64Array.from(z, (h, i) => z[(i + 1) % n] - h), next = rise.map((d, i) => d * open[i]);
  for (let i = 0; i < n; i++) {
    const lost = rise[i] * (1 - open[i]); // from the survey, not from what has been shared out already: what goes missing is a step at the end
    if (Math.abs(lost) < 1e-6) continue;
    let sum = 0;
    for (let j = -W; j <= W; j++) sum += open[(i + j + n) % n] * (W + 1 - Math.abs(j));
    if (sum > 0) for (let j = -W; j <= W; j++) { const q = (i + j + n) % n; next[q] += (lost * open[q] * (W + 1 - Math.abs(j))) / sum; }
  }
  // start where nothing was moved, so that everywhere else keeps its surveyed height
  let from = 0;
  for (let i = 0, quiet = 0; i < 2 * n; i++) { quiet = Math.abs(next[i % n] - rise[i % n]) < 1e-9 ? quiet + 1 : 0; if (quiet > 4) { from = i % n; break; } }
  for (let j = 0, h = z[from]; j < n; j++) { const i = (from + j) % n; z[i] = h; h += next[i]; }
}

export function smoothstep(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function smoothLoop(a: Float32Array, r: number): Float32Array {
  const n = a.length, out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = -r; j <= r; j++) s += a[(i + j + n) % n];
    out[i] = s / (2 * r + 1);
  }
  return out;
}

/** Small deterministic random generator: the same race always looks the same. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
