/** Outlines from the map, and the barriers beside the road. No drawing here: the scene and the driving game share it. */
import type { CircuitModel, LinePoint } from "./circuit";
import { placeOf } from "./places";

export type Pt = [number, number];
export const ring = (p: number[]): Pt[] => {
  const out: Pt[] = [];
  for (let i = 0; i + 1 < p.length; i += 2) out.push([p[i] / 10, p[i + 1] / 10]);
  if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 0.2) out.pop();
  return out;
};
export function inside(r: Pt[], x: number, y: number) {
  let on = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) on = !on;
  }
  return on;
}

export interface Spot { x: number; y: number; z: number; nx: number; ny: number; run: number; near: number; lat: number; edge: number; hit: boolean; fence: boolean }

/** Walk every mapped barrier in 4 m steps, dropping what stands on the road or in the pit lane. */
export function walkBarriers(c: CircuitModel): Spot[][] {
  const out: Spot[][] = [], P: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
  for (const l of c.file.lines) {
    if (l.k !== "barrier") continue;
    const pts = ring(l.p);
    if (l.p.length >= 8 && Math.hypot(l.p[0] - l.p[l.p.length - 2], l.p[1] - l.p[l.p.length - 1]) < 2) pts.push(pts[0]);
    let run = 0, cur: Spot[] = [], gate = false;
    // where a barrier crosses the road it is a gate, open on race days: what leads up to it does not stay behind, pointing at the cars
    const stub = (s: Spot) => s.edge < 12 && Math.abs(s.nx * c.centre.tx[s.near] + s.ny * c.centre.ty[s.near]) > 0.6;
    const cutOff = (crosses = false) => {
      if (crosses) while (cur.length && stub(cur[cur.length - 1])) cur.pop();
      if (gate) while (cur.length && stub(cur[0])) cur.shift();
      if (cur.length > 1) out.push(cur);
      if (cur.length || crosses) gate = crosses;
      cur = [];
    };
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1], L = Math.hypot(bx - ax, by - ay);
      if (L < 0.01) continue;
      const steps = Math.max(1, Math.ceil(L / 4));
      for (let k = i ? 1 : 0; k <= steps; k++) {
        const x = ax + ((bx - ax) * k) / steps, y = ay + ((by - ay) * k) / steps;
        if (k) run += L / steps;
        const near = c.centre.nearest(x, y, 72);
        if (near < 0) { cutOff(); continue; }
        c.centre.project(x, y, P, near, 3);
        const lat = P.lat, edge = Math.abs(lat) - (lat > 0 ? c.left[near] : c.right[near]);
        const road = edge < 0.4; // a gate across the road, or a survey slip
        let ok = !road;
        if (c.pit) {
          const q = c.pit.nearest(x, y, 24);
          if (q >= 0) { c.pit.project(x, y, P, q, 3); if (Math.abs(P.lat) < 4.6 && P.dist < 8) ok = false; }
        }
        if (!ok) { cutOff(road); continue; }
        let nx = -(by - ay) / L, ny = (bx - ax) / L;
        if (nx * (c.centre.x[near] - x) + ny * (c.centre.y[near] - y) < 0) { nx = -nx; ny = -ny; }
        cur.push({ x, y, z: c.ground(x, y), nx, ny, run, near, lat, edge, hit: false, fence: false });
      }
    }
    cutOff();
  }
  return out;
}

/** Where would a car that runs straight on end up? There the barrier gets something soft in front of it. */
export function markImpact(c: CircuitModel, runs: Spot[][]) {
  const p = c.centre;
  for (const run of runs) {
    const hit = run.map((s) => {
      let votes = 0;
      for (let L = 40; L <= 200; L += 10) {
        const j = p.index(s.near - Math.round(L / p.step)), rx = s.x - p.x[j], ry = s.y - p.y[j];
        const along = rx * p.tx[j] + ry * p.ty[j], off = Math.abs(-rx * p.ty[j] + ry * p.tx[j]);
        if (along > 30 && along < 230 && off < 9 && Math.abs(s.nx * p.tx[j] + s.ny * p.ty[j]) > 0.34) votes++;
      }
      return votes >= 2 && s.edge > 6;
    });
    run.forEach((s, i) => { s.hit = hit[i] || ((hit[i - 1] || hit[i - 2]) && (hit[i + 1] || hit[i + 2])) || false; });
  }
}

/** What stands in front of the rail there: stacks of tyres or plastic blocks, how deep and how tall, and how long one of them is. */
export interface Cushion { kind: "tyres" | "blocks"; deep: number; tall: number; long: number }
export const cushionOf = (key: number): Cushion => (placeOf(key).tyres ? { kind: "tyres", deep: 1.5, tall: 1.16, long: 1.24 } : { kind: "blocks", deep: 1, tall: 1.2, long: 1.5 });
/** One of them: the middle of its back on the rail, the way to the road, its length, how far along the run it is, and the ones beside it (-1: none). */
export interface Pad { x: number; y: number; z: number; nx: number; ny: number; w: number; run: number; prev: number; next: number }
/** In the same order for the drawing and for the physics. */
export function padsOf(c: CircuitModel, runs: Spot[][]): Pad[] {
  const { deep, long } = cushionOf(c.file.key), out: Pad[] = [], P: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
  for (const run of runs) {
    let last = -1;
    for (let i = 0; i + 1 < run.length; i++) {
      const a = run[i], b = run[i + 1], L = Math.hypot(b.x - a.x, b.y - a.y);
      if (!a.hit || !b.hit || L < 0.2) { if (!a.hit || !b.hit) last = -1; continue; }
      const ex = (b.x - a.x) / L, ey = (b.y - a.y) / L, side = -ey * a.nx + ex * a.ny < 0 ? -1 : 1, nx = -ey * side, ny = ex * side, n = Math.max(1, Math.round(L / long));
      for (let k = 0; k < n; k++) {
        const f = (k + 0.5) / n, x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f;
        if (c.pit) {
          const q = c.pit.nearest(x, y, 24);
          if (q >= 0) { c.pit.project(x + nx * deep, y + ny * deep, P, q, 3); if (Math.abs(P.lat) < 4.6 && P.dist < 9) { last = -1; continue; } }
        }
        if (last >= 0) out[last].next = out.length;
        out.push({ x, y, z: c.ground(x + nx * deep * 0.5, y + ny * deep * 0.5), nx, ny, w: L / n, run: a.run + (b.run - a.run) * f, prev: last, next: -1 });
        last = out.length - 1;
      }
    }
  }
  return out;
}
