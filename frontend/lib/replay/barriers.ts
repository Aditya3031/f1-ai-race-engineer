/** Outlines from the map, and the barriers beside the road. No drawing here: the scene and the driving game share it. */
import type { CircuitModel, LinePoint } from "./circuit";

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
    let run = 0, cur: Spot[] = [];
    const cutOff = () => { if (cur.length > 1) out.push(cur); cur = []; };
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
        let ok = edge >= 0.4; // otherwise a gate across the road, or a survey slip
        if (c.pit) {
          const q = c.pit.nearest(x, y, 24);
          if (q >= 0) { c.pit.project(x, y, P, q, 3); if (Math.abs(P.lat) < 4.6 && P.dist < 8) ok = false; }
        }
        if (!ok) { cutOff(); continue; }
        let nx = -(by - ay) / L, ny = (bx - ax) / L;
        if (nx * (c.centre.x[near] - x) + ny * (c.centre.y[near] - y) < 0) { nx = -nx; ny = -ny; }
        cur.push({ x, y, z: c.ground(x, y), nx, ny, run, near, lat, edge, hit: false, fence: false });
      }
    }
    cutOff();
  }
  return out;
}
