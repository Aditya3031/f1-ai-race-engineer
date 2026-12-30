/**
 * Grandstands. Footprints and names are mapped; rows, roofs and crowds are
 * modelled inside them.
 */
import { rng, type CircuitModel } from "@/lib/replay/circuit";
import type { Rows } from "./people";
import { ring, type Pt, type Scenery } from "./scenery";
import type { Signs } from "./signs";
import { FIN, frame, type P3, type Yard } from "./works";

/** Which stands are covered, and how. From memory of the venues, not from data. */
const ROOF: Record<number, (name: string) => "flat" | "tent" | null> = {
  7: (n) => (/F1|Endurance|Silver/.test(n) ? "flat" : null),
  14: (n) => (n === "M" ? "flat" : null),
  151: (n) => (/Start/.test(n) ? "flat" : null),
  63: (n) => (/Main|Batelco|Turn|Victory/.test(n) ? "tent" : null),
};
const SEATS: Record<number, string[]> = { 7: ["#23406f", "#c8322a", "#d9b53a"], 14: ["#1e6b3a", "#d8b62c", "#2c56a0"], 151: ["#0f7f8c", "#d9d9d6", "#0f7f8c"], 63: ["#a5242c", "#d9d4c8", "#8e8a80"] };

export function buildStands(c: CircuitModel, yard: Yard, rows: Rows, signs: Signs, boards: string[], blockers: Scenery["blockers"], crowd: boolean, night: boolean) {
  const tops: [number, number, number][] = []; // how high it stands, every few metres, for camera sightlines
  const rand = rng(c.file.key + 17);
  const seats = SEATS[c.file.key] ?? ["#23406f", "#c8322a", "#8d949b"];
  for (const item of c.file.buildings) {
    if (item.k !== "grandstand") continue;
    const r = ring(item.p);
    if (r.length < 3) continue;
    let cx = 0, cy = 0;
    for (const [x, y] of r) { cx += x / r.length; cy += y / r.length; }
    const q = c.centre.nearest(cx, cy, 260);
    if (q < 0) continue;
    // face along the footprint's own axes, whichever looks most at the road
    let len = 0, ax = 1, ay = 0;
    for (let i = 0; i < r.length; i++) {
      const d = r[(i + 1) % r.length], L = Math.hypot(d[0] - r[i][0], d[1] - r[i][1]);
      if (L > len) { len = L; ax = (d[0] - r[i][0]) / L; ay = (d[1] - r[i][1]) / L; }
    }
    let fx = -ay, fy = ax;
    if (fx * (c.centre.x[q] - cx) + fy * (c.centre.y[q] - cy) < 0) { fx = -fx; fy = -fy; }
    const F = frame(cx, cy, 0, [-fy, fx], [fx, fy]);
    const proj = r.map(([x, y]) => [-(x - cx) * fy + (y - cy) * fx, (x - cx) * fx + (y - cy) * fy] as Pt);
    const f0 = Math.min(...proj.map((p) => p[1])), f1 = Math.max(...proj.map((p) => p[1])), depth = f1 - f0;
    const spans = (v: number) => {
      const cuts: number[] = [];
      for (let i = 0; i < proj.length; i++) {
        const a = proj[i], b = proj[(i + 1) % proj.length];
        if (a[1] > v !== b[1] > v) cuts.push(a[0] + ((b[0] - a[0]) * (v - a[1])) / (b[1] - a[1]));
      }
      cuts.sort((a, b) => a - b);
      const out: Pt[] = [];
      for (let i = 0; i + 1 < cuts.length; i += 2) if (cuts[i + 1] - cuts[i] > 1) out.push([cuts[i], cuts[i + 1]]);
      return out;
    };
    const wide = (v: number): Pt => spans(Math.min(f1 - 0.05, Math.max(f0 + 0.05, v))).reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a), [0, 0]);
    const g0 = c.ground(cx + fx * f1, cy + fy * f1);
    const n = Math.min(48, Math.max(3, Math.floor(depth / 0.85))), rise = Math.min(0.48, 16 / n), step = depth / n;
    const z0 = g0 + 1.6, zTop = z0 + (n - 1) * rise;
    const roof = depth > 9 ? (ROOF[c.file.key] ?? (() => (depth > 14 ? "flat" : null)))(item.n ?? "") : null;
    blockers.push({ x: cx, y: cy, r: Math.hypot(depth, len) / 2, top: zTop + (roof ? 9 : 2) });
    for (let v = f0 - (roof ? 4 : 0); v <= f1 + (roof ? 6 : 0); v += 5) {
      const [a, b] = wide(v);
      for (let u = a; u <= b + 4.9; u += 5) tops.push([cx - fy * Math.min(u, b) + fx * v, cy + fx * Math.min(u, b) + fy * v, zTop + (roof ? 11 : 2)]);
    }
    const seat = seats[Math.floor(rand() * seats.length)], tint = seat.match(/\w\w/g)!.map((h) => (parseInt(h, 16) / 255) ** 2.2);
    const lean = [fx * 0.6, 0.8, -fy * 0.6];
    const w = yard.at(cx, cy);
    for (let k = 0; k < n; k++) {
      const v1 = f1 - k * step, v0 = v1 - step, z = z0 + k * rise;
      for (const [u0, u1] of spans((v0 + v1) / 2)) {
        w.use([0.4, 0.4, 0.39], FIN.terrace, 0.85);
        if (k) w.face(F(u0, z - rise, v1), F(u1, z - rise, v1), F(u1, z, v1), F(u0, z, v1), [u0, 0.9, u1, 1.2]);
        w.face(F(u0, z, v1), F(u1, z, v1), F(u1, z, v0), F(u0, z, v0), [u0, 0, u1, step]);
        if (crowd) {
          const back = v1 - step * 0.55;
          rows.add([F(u0, z + 0.1, back), F(u1, z + 0.1, back), F(u1, z + 1.35, back - 0.1), F(u0, z + 1.35, back - 0.1)], lean, u0, u1, rand(), tint);
        }
        if (!k) {
          // front wall, lettering and handrail
          w.use([0.42, 0.42, 0.41], FIN.concrete, 0.85).face(F(u0, g0 - 1, v1), F(u1, g0 - 1, v1), F(u1, z + 0.05, v1), F(u0, z + 0.05, v1), [u0, 0, u1, 2.65]);
          const s = signs.make(boards[Math.floor(rand() * boards.length)], "#10151f", "#f4f5f7", 8), sw = 8.6, m = Math.floor((u1 - u0) / (sw + 0.35));
          for (let i = 0; i < m; i++) signs.hang(F, s, (u0 + u1) / 2 + (i - m / 2) * (sw + 0.35) + 0.17, g0 + 0.38, v1 + 0.05, sw);
          w.use("#b9bec3", FIN.paint, 0.35, 0.8);
          for (const h of [0.6, 1.05]) w.bar(F(u0, z + h, v1 - 0.06), F(u1, z + h, v1 - 0.06), 0.05);
          for (let u = u0; u <= u1; u += 2.2) w.bar(F(u, z, v1 - 0.06), F(u, z + 1.05, v1 - 0.06), 0.05);
        }
        w.use("#8b9198", FIN.frame, 0.5, 0.5);
        w.face(F(u0, g0 - 1, v0), F(u0, g0 - 1, v1), F(u0, z, v1), F(u0, z, v0), [v0, 0, v1, z - g0 + 1]);
        w.face(F(u1, g0 - 1, v1), F(u1, g0 - 1, v0), F(u1, z, v0), F(u1, z, v1), [v1, 0, v0, z - g0 + 1]);
        w.use("#d4d8db", FIN.sheet, 0.5, 0.2);
        w.face(F(u0, z, v0), F(u0, z, v1), F(u0, z + 1.1, v1), F(u0, z + 1.1, v0));
        w.face(F(u1, z, v1), F(u1, z, v0), F(u1, z + 1.1, v0), F(u1, z + 1.1, v1));
        if (k === n - 1) {
          w.use("#8b9198", FIN.frame, 0.5, 0.5).face(F(u1, g0 - 1, v0), F(u0, g0 - 1, v0), F(u0, z - 1.6, v0), F(u1, z - 1.6, v0));
          w.use("#d4d8db", FIN.sheet, 0.5, 0.2).face(F(u1, z - 1.6, v0 - 0.05), F(u0, z - 1.6, v0 - 0.05), F(u0, z + 1.3, v0 - 0.05), F(u1, z + 1.3, v0 - 0.05));
        }
      }
    }
    if (!roof) {
      // masts with lamps and flags' lines keep an open stand from ending in a bare edge
      const [u0, u1] = wide(f0);
      w.use("#a9afb5", FIN.paint, 0.4, 0.7);
      for (let u = u0 + 3; u < u1; u += 14) w.bar(F(u, zTop, f0 + 0.2), F(u, zTop + 4.2, f0 + 0.2), 0.09);
      continue;
    }
    const front = f1 + 1.6, back = f0 - 0.4;
    const grid = (nu: number, nv: number, h: (u: number, v: number) => number): P3[][] => Array.from({ length: nv + 1 }, (_, i) => {
      const v = front + ((back - front) * i) / nv, [a, b] = wide(v);
      return Array.from({ length: nu + 1 }, (_, j) => { const u = a - 0.6 + ((b - a + 1.2) * j) / nu; return F(u, h(u, v), v); });
    });
    const slope = (v: number) => zTop + 3.4 + ((v - back) / (front - back)) * 2.2;
    const [ua, ub] = wide((f0 + f1) / 2), bays = Math.max(1, Math.round((ub - ua) / 8));
    if (roof === "flat") {
      // a curved stand's roof follows its curve: from the back edge to the front edge of the footprint at each place along it
      const [ra, rb] = proj.reduce(([a, b], p) => [Math.min(a, p[0]), Math.max(b, p[0])], [1e9, -1e9]);
      const tall = (at: number): Pt => {
        const u = Math.min(rb - 0.3, Math.max(ra + 0.3, at)), cuts: number[] = [];
        for (let i = 0; i < proj.length; i++) {
          const p = proj[i], q = proj[(i + 1) % proj.length];
          if (p[0] > u !== q[0] > u) cuts.push(p[1] + ((q[1] - p[1]) * (u - p[0])) / (q[0] - p[0]));
        }
        return cuts.length ? [Math.min(...cuts) - 0.4, Math.max(...cuts) + 1.6] : [back, front];
      };
      const ends = Array.from({ length: 9 }, (_, i) => tall(ra + ((rb - ra) * (i + 0.5)) / 9)), curved = ends.some(([b, f]) => f < front - 1.5 || b > back + 1.5);
      const [la, lb] = curved ? [ra, rb] : [ua, ub], nu = Math.max(2, Math.round((lb - la) / (curved ? 4 : 12)));
      const plate = (up: number): P3[][] => Array.from({ length: 7 }, (_, i) => Array.from({ length: nu + 1 }, (_, j) => {
        const u = la - 0.6 + ((lb - la + 1.2) * j) / nu, [b, f] = tall(u), v = f + ((b - f) * i) / 6;
        return F(u, slope(v) + up, v);
      }));
      const lid = (up: number) => (curved ? plate(up) : grid(nu, 6, (_, v) => slope(v) + up));
      w.use("#dfe2e4", FIN.sheet, 0.45, 0.25).sheet(lid(0.28));
      w.use("#9aa0a6", FIN.sheet, 0.6, 0.1).sheet(lid(0), true);
      // white fascia along the leading edge, with the circuit's name
      const [a, b] = wide(front);
      w.use("#eef0f1", FIN.paint, 0.4);
      if (curved) for (let j = 0; j < nu; j++) { const u = la + ((lb - la) * j) / nu, o = la + ((lb - la) * (j + 1)) / nu, f = tall(u)[1], g = tall(o)[1]; w.bar(F(u, slope(f) + 0.1, f), F(o, slope(g) + 0.1, g), 0.22, 1.15); }
      else w.box(F, (a + b) / 2, slope(front) + 0.1, front, b - a + 1.4, 1.15, 0.22);
      const s = signs.make(boards[0], "#eef0f1", "#1b2430", 8), m = curved ? 0 : Math.max(1, Math.floor((b - a) / 34));
      for (let i = 0; i < m; i++) signs.hang(F, s, a + ((i + 0.5) * (b - a)) / m - 3.4, slope(front) - 0.32, front + 0.13, 6.8);
      for (let i = 0; i <= bays; i++) {
        const u = curved ? la + 0.5 + ((lb - la - 1) * i) / bays : ua + ((ub - ua) * i) / bays, [back, front] = curved ? tall(u) : [f0 - 0.4, f1 + 1.6];
        w.use("#e6e8ea", FIN.paint, 0.45, 0.3);
        w.bar(F(u, g0 - 1, back + 0.4), F(u, slope(back) + 0.1, back + 0.4), 0.36);
        w.bar(F(u, slope(back) - 0.25, back + 0.4), F(u, slope(front) - 0.2, front - 0.4), 0.22, 0.5);
        w.bar(F(u, slope(back) - 3.0, back + 0.4), F(u, slope((front + back) / 2) - 0.4, (front + back) / 2), 0.16, 0.2);
        if (night && i < bays) w.use([1, 0.93, 0.82], FIN.lamp, 0.5, 0, 5).box(F, u + (ub - ua) / bays / 2, slope(front) - 0.1, front - 1.1, 1.5, 0.1, 0.22);
      }
    } else {
      // tensile canopy: a mast every 18 m pulls the fabric into a peak
      const masts = Math.max(1, Math.round((ub - ua) / 18)), vm = (front + back) / 2, at = (i: number) => ua + ((i + 0.5) * (ub - ua)) / masts;
      const hump = (u: number, v: number) => {
        let h = slope(v) - 0.8 - 0.5 * Math.cos(((u - ua) / (ub - ua)) * masts * Math.PI * 2 + Math.PI) * -0.8;
        for (let i = 0; i < masts; i++) h += 6.4 * Math.exp(-Math.hypot((u - at(i)) * 0.95, v - vm) / 3.6);
        return h;
      };
      const nu = Math.max(8, Math.round((ub - ua) / 1.8)), nv = Math.max(6, Math.round((front - back) / 1.8));
      w.use("#efe9dc", FIN.fabric, 0.75).sheet(grid(nu, nv, hump));
      for (let i = 0; i < masts; i++) {
        w.use("#f0f0ee", FIN.paint, 0.4, 0.2);
        w.tube(F(at(i), z0, vm), F(at(i), hump(at(i), vm) + 1.4, vm), 0.2, 8, 0.12);
        if (night) w.use([1, 0.9, 0.74], FIN.lamp, 0.5, 0, 5).box(F, at(i), slope(vm) - 0.9, vm, 0.9, 0.16, 0.9);
        for (const v of [front - 0.3, back + 0.3]) for (const s of [-1, 1]) {
          const u = Math.min(ub, Math.max(ua, at(i) + (s * (ub - ua)) / masts / 2));
          w.use("#f0f0ee", FIN.paint, 0.4, 0.2).tube(F(u, v > vm ? z0 : zTop, v), F(u, hump(u, v), v), 0.09, 6);
        }
      }
    }
  }
  return tops;
}
