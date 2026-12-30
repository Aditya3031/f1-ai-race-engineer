/**
 * Buildings close enough to the road to be looked at: floors, terraces, columns,
 * recessed windows, roof plant and people.
 *
 * Outlines are mapped. Nobody published what these buildings look like, so their
 * architecture is modelled from size, shape and which way they face.
 */
import { rng, type CircuitModel } from "@/lib/replay/circuit";
import type { Figures } from "./people";
import { inside, ring, townHeight, type Pt } from "./scenery";
import { TOWNS } from "@/lib/replay/places";
import type { Signs } from "./signs";
import { FIN, frame, type Frame, type P3, type Works, type Yard } from "./works";

type Kind = "gallery" | "hall" | "block";
interface Edge { a: Pt; b: Pt; e: Pt; n: Pt; L: number; run: number; facing: boolean }
interface House { /** its roof on the aerial photograph */ c?: number; id: number; r: Pt[]; edges: Edge[]; area: number; kind: Kind; seed: number; z0: number; top: number; at: Pt }

/** Walls, trims and accents that suit each place. Judged by eye. */
const TONE: Record<number, { wall: string[]; accent: string[]; hall: string[] }> = {
  7: { wall: ["#cfcac0", "#8f5b47", "#b9b1a4", "#dcdad4"], accent: ["#c8281e", "#1d2f52", "#e0b52a"], hall: ["#8b9399", "#5f6b73", "#b9bdbf"] },
  14: { wall: ["#d9d3c6", "#c9a77e", "#b98a72", "#d8c27a", "#9fb3b8"], accent: ["#1e6b3a", "#d8b62c", "#1c4fa3"], hall: ["#a3a9ab", "#7c868b", "#c3c0b6"] },
  63: { wall: ["#e6dfd0", "#d8cbb2", "#efeae0"], accent: ["#a5242c", "#8a6a3a", "#23406f"], hall: ["#c9c2b4", "#a9a598", "#dcd6c8"] },
  0: { wall: ["#cfcac0", "#b9b1a4", "#dcdad4"], accent: ["#c8281e", "#1d2f52", "#2c6b4a"], hall: ["#8b9399", "#b9bdbf"] },
};
const NEAR = 135;

/** Choose the buildings worth modelling and decide what each one is. */
export function pickHouses(c: CircuitModel): Map<number, House> {
  const out: House[] = [], p = c.centre, usual = townHeight(c), town = !!usual;
  c.file.buildings.forEach((item, id) => {
    if (item.k === "grandstand" || item.k === "pit" || item.o) return;
    const r = ring(item.p);
    if (r.length < 3) return;
    let A = r.reduce((s, a, i) => { const b = r[(i + 1) % r.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;
    if (A < 0) { r.reverse(); A = -A; }
    if (A < 130) return;
    let d = Infinity, cx = 0, cy = 0, run = 0, looks = 0;
    const edges: Edge[] = r.map((a, i) => {
      const b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-3, e: Pt = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n: Pt = [e[1], -e[0]];
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, q = p.nearest(mx, my, NEAR + 25);
      let facing = false;
      if (q >= 0) {
        const vx = p.x[q] - mx, vy = p.y[q] - my, D = Math.hypot(vx, vy);
        d = Math.min(d, D);
        facing = D < NEAR && (vx * n[0] + vy * n[1]) / (D || 1) > 0.55;
      }
      cx += a[0] / r.length;
      cy += a[1] / r.length;
      const o = { a, b, e, n, L, run, facing };
      run += L;
      if (facing) looks += L;
      return o;
    });
    if (d > NEAR) return;
    const seed = rng(c.file.key * 977 + id)(), kind: Kind = town ? "block" : A > 850 && looks > 40 && d < 85 ? "gallery" : A > 480 && seed < 0.62 ? "hall" : "block";
    const ground = (kind === "gallery" ? edges.filter((k) => k.facing) : edges).flatMap((k) => [c.ground(...k.a), c.ground((k.a[0] + k.b[0]) / 2, (k.a[1] + k.b[1]) / 2)]).sort((x, y) => x - y);
    const z0 = ground[Math.floor(ground.length * (kind === "gallery" ? 0.4 : 0.7))] + 0.12;
    const floors = kind === "gallery" ? (A > 2500 ? 3 : 2) : kind === "hall" ? 1 : Math.max(1, Math.round((item.h ?? (usual ? usual(item.p, A, seed) : 3.4 + 5 * seed)) / 3.3));
    const h = kind === "gallery" ? 4.3 + (floors - 1) * 3.6 : kind === "hall" ? Math.max(6.4, item.h ?? 6.4 + seed * 4) : floors * 3.3 + 0.7;
    out.push({ c: c.file.buildings[id].c, id, r, edges, area: A, kind, seed, z0, top: z0 + h, at: [cx, cy] });
  });
  return new Map(out.sort((a, b) => b.area - a.area).slice(0, 70).map((h) => [h.id, h]));
}

/** Outline moved outwards by a distance per edge, with proper mitres at the corners. */
function offset(edges: Edge[], d: (e: Edge) => number): Pt[] {
  return edges.map((k, i) => {
    const j = edges[(i + edges.length - 1) % edges.length], a = d(j), b = d(k), c = j.n[0] * k.n[0] + j.n[1] * k.n[1], s = 1 - c * c;
    if (s < 0.03 || c < -0.6) return [k.a[0] + ((j.n[0] + k.n[0]) * (a + b)) / 4, k.a[1] + ((j.n[1] + k.n[1]) * (a + b)) / 4];
    const u = (a - c * b) / s, v = (b - c * a) / s;
    return [k.a[0] + j.n[0] * u + k.n[0] * v, k.a[1] + j.n[1] * u + k.n[1] * v];
  });
}
const P = (q: Pt, z: number): P3 => [q[0], z, -q[1]];

/** A slab that follows the outline: from `inn` to `out`, between two heights. */
function ledge(w: Works, inn: Pt[], out: Pt[], z0: number, z1: number, on: (i: number) => boolean) {
  const n = inn.length;
  for (let i = 0; i < n; i++) {
    if (!on(i)) continue;
    const j = (i + 1) % n;
    w.face(P(out[i], z0), P(out[j], z0), P(out[j], z1), P(out[i], z1));
    w.face(P(out[i], z1), P(out[j], z1), P(inn[j], z1), P(inn[i], z1));
    w.face(P(inn[i], z0), P(inn[j], z0), P(out[j], z0), P(out[i], z0));
    for (const [k, prev] of [[i, (i + n - 1) % n], [j, j]] as const) if (!on(prev)) w.face(P(inn[k], z0), P(out[k], z0), P(out[k], z1), P(inn[k], z1));
  }
}

/** Wall with windows set back into it. */
function wall(w: Works, F: Frame, L: number, z0: number, floors: number, H: number, o: { colour: string; finish: number; bay: number; wide: number; tall: number; sill: number; depth: number; seed: number; trim: string; door?: boolean }) {
  const n = Math.max(1, Math.round(L / o.bay)), bw = L / n, win = Math.min(o.wide, bw - 0.5);
  if (L < 1.6 || win < 0.5) { w.use(o.colour, o.finish, 0.8).face(F(0, z0, 0), F(L, z0, 0), F(L, z0 + floors * H, 0), F(0, z0 + floors * H, 0)); return; }
  for (let f = 0; f < floors; f++) {
    const b = z0 + f * H, lo = b + o.sill, hi = lo + o.tall;
    w.use(o.colour, o.finish, 0.8).face(F(0, b, 0), F(L, b, 0), F(L, lo, 0), F(0, lo, 0), [0, b - z0, L, lo - z0]);
    w.face(F(0, hi, 0), F(L, hi, 0), F(L, b + H, 0), F(0, b + H, 0), [0, hi - z0, L, b + H - z0]);
    for (let k = 0; k <= n; k++) {
      const u0 = k ? (k - 0.5) * bw + win / 2 : 0, u1 = k < n ? (k + 0.5) * bw - win / 2 : L;
      w.use(o.colour, o.finish, 0.8).face(F(u0, lo, 0), F(u1, lo, 0), F(u1, hi, 0), F(u0, hi, 0), [u0, lo - z0, u1, hi - z0]);
    }
    for (let k = 0; k < n; k++) {
      const u0 = (k + 0.5) * bw - win / 2, u1 = u0 + win, d = -o.depth, id = Math.floor((o.seed * 97 + k * 7 + f * 13) % 41);
      w.use(o.colour, o.finish, 0.85);
      w.face(F(u0, lo, 0), F(u0, lo, d), F(u0, hi, d), F(u0, hi, 0));
      w.face(F(u1, lo, d), F(u1, lo, 0), F(u1, hi, 0), F(u1, hi, d));
      w.face(F(u0, hi, d), F(u1, hi, d), F(u1, hi, 0), F(u0, hi, 0));
      w.use("#d6d9da", FIN.glass, 0.4).face(F(u0, lo, d), F(u1, lo, d), F(u1, hi, d), F(u0, hi, d), [id * 5.1, f * 3.4, id * 5.1 + (win > 2 ? 3.4 : 1.7), f * 3.4 + 3.4]);
      w.use(o.trim, FIN.paint, 0.6).box(F, (u0 + u1) / 2, lo - 0.04, 0.03, win + 0.24, 0.09, 0.2);
    }
  }
}

function roof(w: Works, h: House, c: CircuitModel, rand: () => number, drop: number) {
  const inn = offset(h.edges, () => -0.28), out = offset(h.edges, () => 0.07);
  w.use("#b9bbba", FIN.paint, 0.55, 0.2);
  ledge(w, inn, out, h.top, h.top + 0.1, () => true);
  w.use(h.c === undefined ? "#8d8e8c" : `#${h.c.toString(16).padStart(6, "0")}`, FIN.concrete, 0.9);
  for (let i = 0; i < h.edges.length; i++) { const j = (i + 1) % h.edges.length; w.face(P(inn[j], h.top - drop), P(inn[i], h.top - drop), P(inn[i], h.top), P(inn[j], h.top)); }
  // plant: air handling units, vents, a stair head and, in Brazil, water tanks
  const n = Math.min(14, Math.round(h.area / 130)), xs = h.r.map((q) => q[0]), ys = h.r.map((q) => q[1]);
  const lo: Pt = [Math.min(...xs), Math.min(...ys)], hi: Pt = [Math.max(...xs), Math.max(...ys)], main = h.edges.reduce((a, b) => (b.L > a.L ? b : a));
  for (let k = 0, tries = 0; k < n && tries < 90; tries++) {
    const x = lo[0] + rand() * (hi[0] - lo[0]), y = lo[1] + rand() * (hi[1] - lo[1]);
    if (![[2.4, 0], [-2.4, 0], [0, 2.4], [0, -2.4]].every(([a, b]) => inside(h.r, x + a, y + b))) continue;
    const F = frame(x, y, h.top - drop, main.e, main.n), pick = rand();
    k++;
    if (c.file.key === 14 && pick < 0.3) { w.use("#3f7fb0", FIN.paint, 0.45).tube(F(0, 0.4, 0), F(0, 1.7, 0), 0.85, 14, 0.98); w.tube(F(0, 1.7, 0), F(0, 1.95, 0), 1.02, 14, 0.4); w.use("#7d7f80", FIN.concrete, 0.9).box(F, 0, 0.2, 0, 1.9, 0.4, 1.9); }
    else if (pick < 0.7) {
      const a = 1.4 + rand() * 1.8, b = 1.1 + rand() * 0.7;
      w.use("#c3c7c9", FIN.paint, 0.45, 0.35).box(F, 0, b / 2 + 0.2, 0, a, b, 1.3);
      w.use("#3c4145", FIN.paint, 0.6).box(F, 0, b / 2 + 0.2, 0.66, a * 0.8, b * 0.6, 0.02);
      w.box(F, 0, 0.1, 0, a * 0.9, 0.2, 1.1);
    } else if (pick < 0.85) w.use("#a9adaf", FIN.sheet, 0.4, 0.7).box(F, 0, 0.75, 0, 0.55, 0.45, 4 + rand() * 5);
    else { w.use("#9c9d9b", FIN.concrete, 0.85).box(F, 0, 1.25, 0, 3.2, 2.5, 2.8); w.use("#5a6065", FIN.paint, 0.5).box(F, 0.4, 1.05, 1.42, 1, 2.05, 0.04); }
  }
}

export function buildHouses(c: CircuitModel, houses: Map<number, House>, yard: Yard, signs: Signs, figs: Figures, boards: string[], night: boolean, crowd: number) {
  const tone = { ...(TONE[c.file.key] ?? TONE[0]), ...(TOWNS[c.file.key] ? { wall: TOWNS[c.file.key].wall } : {}) };
  for (const h of houses.values()) {
    const rand = rng(c.file.key * 31 + h.id), w = yard.at(...h.at), pick = <T,>(a: T[], k: number) => a[Math.floor(h.seed * 971 * k) % a.length];
    const F = (k: Edge) => frame(k.a[0], k.a[1], h.z0, k.e, k.n), H = h.top - h.z0, accent = pick(tone.accent, 3);
    // footings down to the ground on every side
    for (const k of h.edges) {
      const g = Math.min(c.ground(...k.a), c.ground(...k.b)) - 1.2 - h.z0;
      if (g < 0) w.use("#8f8d88", FIN.concrete, 0.9).face(F(k)(0, g, 0), F(k)(k.L, g, 0), F(k)(k.L, 0, 0), F(k)(0, 0, 0), [k.run, g, k.run + k.L, 0]);
    }
    if (h.kind === "gallery") gallery(c, h, w, signs, figs, boards, accent, rand, night, crowd);
    else if (h.kind === "hall") {
      const skin = pick(tone.hall, 5);
      for (const k of h.edges) {
        const f = F(k), n = Math.floor((k.L - 3) / 13), wide = 5, tall = Math.min(4.6, H - 1.6);
        w.use("#9a9893", FIN.concrete, 0.9).face(f(0, 0, 0.06), f(k.L, 0, 0.06), f(k.L, 1.1, 0.06), f(0, 1.1, 0.06), [k.run, 0, k.run + k.L, 1.1]);
        // sheet cladding between the doors
        let u = 0;
        const sheet = (a: number, b: number, lo: number, hi: number) => { if (b - a > 0.05) w.use(skin, FIN.sheet, 0.5, 0.35).face(f(a, lo, 0), f(b, lo, 0), f(b, hi, 0), f(a, hi, 0), [k.run + a, lo, k.run + b, hi]); };
        for (let i = 0; i < n; i++) {
          const mid = ((i + 0.5) * k.L) / n, a = mid - wide / 2, b = mid + wide / 2;
          sheet(u, a, 0, H);
          sheet(a, b, tall, H);
          w.use("#6d7377", FIN.paint, 0.5, 0.3);
          w.face(f(a, 0, 0), f(a, 0, -0.4), f(a, tall, -0.4), f(a, tall, 0));
          w.face(f(b, 0, -0.4), f(b, 0, 0), f(b, tall, 0), f(b, tall, -0.4));
          w.face(f(a, tall, -0.4), f(b, tall, -0.4), f(b, tall, 0), f(a, tall, 0));
          w.use(i % 3 === 1 ? accent : "#cfd2d3", FIN.sheet, 0.5, 0.2).face(f(b, 0, -0.4), f(b, tall, -0.4), f(a, tall, -0.4), f(a, 0, -0.4), [0, 0, tall * 0.7, wide]);
          w.use("#e9c21c", FIN.paint, 0.6);
          for (const x of [a - 0.35, b + 0.35]) w.tube(f(x, 0, 0.7), f(x, 1.05, 0.7), 0.09, 6);
          u = b;
        }
        sheet(u, k.L, 0, H);
        // eaves: gutter, downpipes, corner trim, strip of roof lights
        w.use("#e3e5e5", FIN.paint, 0.4, 0.3).box(f, k.L / 2, H - 0.12, 0.16, k.L + 0.3, 0.24, 0.3);
        for (let x = 0.5; x < k.L; x += 13) w.tube(f(x, 0, 0.1), f(x, H - 0.2, 0.1), 0.06, 5);
        w.use(accent, FIN.paint, 0.45).box(f, k.L / 2, H - 0.75, 0.03, k.L, 0.5, 0.05);
        if (k.L > 9 && H > 6.5) {
          const m = Math.floor(k.L / 6);
          for (let i = 0; i < m; i++) { const x = ((i + 0.5) * k.L) / m; w.use("#d6d9da", FIN.glass, 0.4).face(f(x - 2.1, H - 1.9, 0.03), f(x + 2.1, H - 1.9, 0.03), f(x + 2.1, H - 1.15, 0.03), f(x - 2.1, H - 1.15, 0.03), [i * 5.1, 0, i * 5.1 + 5.1, 3.4]); }
        }
      }
      roof(w, h, c, rand, 0.35);
    } else {
      const floors = Math.max(1, Math.round((H - 0.7) / 3.3)), style = Math.floor(rand() * 3), colour = pick(tone.wall, 7), trim = style === 1 ? "#f0efeb" : "#a9a7a1";
      for (const k of h.edges) {
        wall(w, F(k), k.L, 0, floors, 3.3, { colour, finish: FIN.concrete, bay: [2.7, 3.6, 4.6][style], wide: [1.25, 2.2, 3.4][style], tall: [1.45, 1.5, 1.7][style], sill: [0.95, 0.9, 0.75][style], depth: 0.24, seed: h.seed + k.run, trim });
        const f = F(k);
        w.use(colour, FIN.concrete, 0.85).face(f(0, floors * 3.3, 0), f(k.L, floors * 3.3, 0), f(k.L, H, 0), f(0, H, 0), [k.run, 0, k.run + k.L, 0.7]);
        for (let i = 1; i <= floors; i++) w.use(trim, FIN.paint, 0.6).box(f, k.L / 2, i * 3.3 - 0.08, 0.04, k.L + 0.12, 0.16, 0.12);
        if (k.L > 5) { const u = k.L * (0.25 + 0.5 * rand()); w.use("#3b4146", FIN.paint, 0.5).box(f, u, 1.05, 0.02, 1.1, 2.1, 0.1); w.use(accent, FIN.paint, 0.5).box(f, u, 2.45, 0.6, 1.9, 0.08, 1.2); }
        if (style === 2 && k.L > 6) for (let u = 0.2; u < k.L; u += k.L / Math.max(1, Math.round(k.L / 4.6))) w.use("#d9d8d3", FIN.concrete, 0.8).box(f, u, floors * 1.65, 0.18, 0.28, floors * 3.3, 0.36);
      }
      roof(w, h, c, rand, 0.55);
    }
  }
}

/** Hospitality building: open terraces towards the road, glazed rooms behind them. */
function gallery(c: CircuitModel, h: House, w: Works, signs: Signs, figs: Figures, boards: string[], accent: string, rand: () => number, night: boolean, crowd: number) {
  const E = h.edges, n = E.length, FL = 3.6, G = 4.3, floors = Math.round((h.top - h.z0 - G) / FL) + 1, OUT = 2.7;
  const on = (i: number) => E[i].facing, line = E.map((e) => e.a);
  const deck = offset(E, (e) => (e.facing ? OUT : 0.05)), eave = offset(E, (e) => (e.facing ? OUT + 0.9 : 0.4)), rail = offset(E, (e) => (e.facing ? OUT - 0.12 : 0));
  const level = (f: number) => h.z0 + (f ? G + (f - 1) * FL : 0);
  const F = (k: Edge) => frame(k.a[0], k.a[1], h.z0, k.e, k.n);
  for (let f = 0; f < floors; f++) {
    const z = level(f), zt = f + 1 < floors ? level(f + 1) - 0.34 : h.top - 0.3;
    if (f) { w.use("#e9eae8", FIN.paint, 0.5); ledge(w, line, deck, z - 0.34, z, () => true); }
    for (let i = 0; i < n; i++) {
      const k = E[i], g = F(k), y0 = z - h.z0, y1 = zt - h.z0;
      if (!k.facing) {
        wall(w, frame(k.a[0], k.a[1], z, k.e, k.n), k.L, 0, 1, y1 - y0 + 0.02, { colour: "#d3d4d1", finish: FIN.concrete, bay: 4.2, wide: 2.8, tall: 1.6, sill: 0.95, depth: 0.22, seed: h.seed + k.run + f, trim: "#eceded" });
        continue;
      }
      if (f || k.L < 6) w.use("#d9dcde", FIN.glass, 0.5).face(g(0, y0, 0), g(k.L, y0, 0), g(k.L, y1, 0), g(0, y1, 0), [k.run, 0, k.run + k.L, 3.4]);
      else {
        // ground floor: stone wall, glazed entrances, planters
        const m = Math.max(1, Math.round(k.L / 9)), bw = k.L / m;
        for (let q = 0; q < m; q++) {
          const a = q * bw, b = a + bw * 0.42;
          w.use("#a59f94", FIN.concrete, 0.85).face(g(a, y0, 0), g(b, y0, 0), g(b, y1, 0), g(a, y1, 0), [k.run + a, 0, k.run + b, y1]);
          w.use("#d9dcde", FIN.glass, 0.5).face(g(b, y0, -0.3), g(a + bw, y0, -0.3), g(a + bw, y1, -0.3), g(b, y1, -0.3), [k.run + b, 0, k.run + a + bw, 3.4]);
          w.use("#5d5a54", FIN.concrete, 0.9).box(g, a + bw * 0.21, 0.28, 0.75, bw * 0.34, 0.56, 0.6);
          w.use("#2f4a24", FIN.concrete, 0.95).box(g, a + bw * 0.21, 0.72, 0.75, bw * 0.31, 0.4, 0.46);
        }
      }
      // light strips under the deck above
      if (k.L > 3) { const m = Math.max(1, Math.round(k.L / 3)); for (let q = 0; q < m; q++) w.use([1, 0.93, 0.82], FIN.lamp, 0.5, 0, night ? 3.4 : 1.1).box(g, ((q + 0.5) * k.L) / m, y1 - 0.02, 1.35, 1.1, 0.04, 0.12); }
    }
    if (!f) continue;
    // balustrade: a printed or plain panel below, rails above
    for (let i = 0; i < n; i++) {
      if (!on(i)) continue;
      const a = rail[i], b = rail[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 0.4) continue;
      const g = frame(a[0], a[1], z, [(b[0] - a[0]) / L, (b[1] - a[1]) / L], E[i].n);
      w.use(f === 1 ? accent : "#f1f1ef", FIN.paint, 0.45).box(g, L / 2, 0.42, 0, L, 0.62, 0.05);
      w.use("#c5cacd", FIN.paint, 0.3, 0.8);
      for (const y of [0.86, 1.0, 1.12]) w.box(g, L / 2, y, 0, L, y > 1.1 ? 0.06 : 0.022, y > 1.1 ? 0.07 : 0.022);
      const m = Math.max(1, Math.round(L / 1.9));
      for (let q = 0; q <= m; q++) w.box(g, (q * L) / m, 0.55, 0, 0.05, 1.1, 0.05);
      if (L > 8.5 && i % 2 === f % 2) { const s = signs.make(boards[(i + f) % boards.length], f === 1 ? accent : "#f1f1ef", f === 1 ? "#ffffff" : "#15181d", 9); const wide = Math.min(L * 0.8, 5.2); signs.hang(g, s, (L - wide) / 2, 0.14, 0.035, wide, 0.56); }
      // people along the rail and further in, more of them on the lower terrace
      const fans = Math.round(L * (f === 1 ? 0.62 : 0.5) * crowd);
      for (let q = 0; q < fans; q++) {
        const [x, y, zz] = g(0.3 + rand() * (L - 0.6), 0.02, -(0.28 + (rand() < 0.62 ? rand() * 0.25 : 0.4 + rand() * 1.5)));
        figs.add(x, -zz, y, rand(), null, 0.97);
      }
    }
  }
  // columns from the ground to the roof
  for (let i = 0; i < n; i++) {
    if (!on(i)) continue;
    const a = rail[i], b = rail[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]), m = Math.max(1, Math.round(L / 6.2)), e: Pt = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    for (let q = on((i + n - 1) % n) ? 1 : 0; q <= m; q++) {
      const x = a[0] + (e[0] * q * L) / m - E[i].n[0] * 0.22, y = a[1] + (e[1] * q * L) / m - E[i].n[1] * 0.22, lo = Math.min(c.ground(x, y) - 0.4, h.z0), g = frame(x, y, lo, e, E[i].n);
      w.use("#eef0f0", FIN.paint, 0.4, 0.2).box(g, 0, (h.top - lo) / 2, 0, 0.24, h.top - lo, 0.24);
      // raking struts carry the roof edge
      w.bar(g(0, h.top - lo - 1.5, 0.1), g(0, h.top - lo - 0.25, 1.05), 0.1);
    }
  }
  // roof plate with a coloured edge, name boards on the longest fronts, flagpoles
  w.use("#f2f3f2", FIN.paint, 0.45);
  ledge(w, line, eave, h.top - 0.3, h.top + 0.12, () => true);
  const lip = offset(E, (e) => (e.facing ? OUT + 0.93 : 0.43));
  w.use(accent, FIN.paint, 0.4);
  ledge(w, eave, lip, h.top - 0.02, h.top + 0.34, () => true);
  E.filter((e) => e.facing && e.L > 9).sort((a, b) => b.L - a.L).slice(0, 3).forEach((k, i) => {
    const g = frame(k.a[0], k.a[1], h.top, k.e, k.n), wide = Math.min(k.L * 0.8, 13);
    w.use("#12161d", FIN.paint, 0.5).box(g, k.L / 2, 1.15, 1.2, wide + 0.4, 1.5, 0.12);
    w.use("#8c9196", FIN.paint, 0.5, 0.6);
    for (const u of [0.15, 0.5, 0.85]) w.bar(g(k.L / 2 + (u - 0.5) * wide, 0.1, 0.4), g(k.L / 2 + (u - 0.5) * wide, 1.2, 1.12), 0.08);
    signs.hang(g, signs.make(boards[i % boards.length], "#12161d", "#ffffff", 10), k.L / 2 - wide / 2, 0.5, 1.27, wide, Math.min(1.3, wide / 10));
  });
  roof(w, h, c, rand, 0.05);
}
