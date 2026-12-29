/** Road that runs underneath buildings: lined walls, a ceiling with two rows of lamps, and a portal at each end. */
import type { CircuitModel } from "@/lib/replay/circuit";
import { FIN, frame, type P3, type Yard } from "./works";

/** Clear height over the road, m. The buildings above start here. */
export const CLEAR = 6;

/** Where the road crosses over itself: a deck with parapets above, walls either side of the road below. */
function buildBridges(c: CircuitModel, yard: Yard) {
  const p = c.centre, EDGE = 1.6;
  for (const o of c.crossings) {
    const w = yard.at(p.x[p.index(o.upper)], p.y[p.index(o.upper)]);
    const at = (k: number, lat: number, z: number): P3 => { const i = p.index(k), off = lat > 0 ? c.left[i] + lat : -c.right[i] + lat; return [p.x[i] - p.ty[i] * off, p.z[i] + z, -(p.y[i] + p.tx[i] * off)]; };
    w.use("#a19c92", FIN.concrete, 0.85);
    for (let k = o.from - 1; k <= o.to; k++) {
      // underside, edge beams and parapets, piece by piece along the bend
      w.face(at(k, -EDGE, -0.75), at(k, EDGE, -0.75), at(k + 1, EDGE, -0.75), at(k + 1, -EDGE, -0.75));
      for (const s of [1, -1]) {
        w.bar(at(k, s * (EDGE + 0.15), -0.35), at(k + 1, s * (EDGE + 0.15), -0.35), 0.34, 1.2);
        w.bar(at(k, s * (EDGE + 0.15), 0.62), at(k + 1, s * (EDGE + 0.15), 0.62), 0.26, 0.9);
      }
    }
    // walls that hold the banks back, from the lower road up to the deck and falling away on both sides of it
    const j0 = o.lower, reach = Math.round(26 / p.step), I = p.index(o.upper), J = p.index(j0);
    const sin = Math.max(0.4, Math.abs(p.tx[I] * p.ty[J] - p.ty[I] * p.tx[J])), wide = (Math.max(c.left[I], c.right[I]) + EDGE + o.half * 0.6) / sin;
    for (const s of [1, -1]) for (let k = -reach; k < reach; k++) {
      const q = (m: number) => { const i = p.index(j0 + m), off = s * o.half, x = p.x[i] - p.ty[i] * off, y = p.y[i] + p.tx[i] * off, d = Math.abs(m * p.step), top = p.z[I] - 0.75, bank = c.ground(x - p.ty[i] * s * 3.5, y + p.tx[i] * s * 3.5) + 0.25;
        return { x, y, low: p.z[i] - 0.5, high: d < wide ? top : Math.max(p.z[i] + 0.2, Math.min(top + 0.9, bank)) }; };
      const a = q(k), b = q(k + 1);
      w.slab([(a.x + b.x) / 2, (a.low + (a.high + b.high) / 2) / 2, -(a.y + b.y) / 2], [(b.x - a.x) / 2, 0, -(b.y - a.y) / 2], [0, ((a.high + b.high) / 2 - a.low) / 2, 0], [(-(b.y - a.y) / p.step) * 0.2, 0, (-(b.x - a.x) / p.step) * 0.2]);
    }
  }
}

export function buildTunnels(c: CircuitModel, yard: Yard) {
  buildBridges(c, yard);
  const p = c.centre;
  for (const [from, to] of c.file.tunnels ?? []) {
    const a = Math.round(from / p.step), n = Math.round((((to - from) % p.length) + p.length) % p.length / p.step);
    if (n < 4) continue;
    const at = (k: number, lat: number, h: number): P3 => {
      const i = p.index(a + k), side = lat > 0 ? 1 : -1, off = side * ((side > 0 ? c.left[i] : c.right[i]) + Math.abs(lat));
      return [p.x[i] - p.ty[i] * off, p.z[i] + h, -(p.y[i] + p.tx[i] * off)];
    };
    const OUT = 1.9, H = CLEAR - 0.35;
    for (let k = 0; k < n; k += 8) {
      const i = p.index(a + k), w = yard.at(p.x[i], p.y[i]), rows: P3[][] = [], end = Math.min(n, k + 8);
      for (let j = k; j <= end; j += 2) rows.push([at(Math.min(j, n), OUT, -0.3), at(Math.min(j, n), OUT, H - 0.9), at(Math.min(j, n), OUT - 1.1, H), at(Math.min(j, n), -(OUT - 1.1), H), at(Math.min(j, n), -OUT, H - 0.9), at(Math.min(j, n), -OUT, -0.3)]);
      for (let q = 0; q < 5; q++) w.use(q === 2 ? "#4c4a45" : q === 0 || q === 4 ? "#b9b2a2" : "#8f897c", FIN.room, 0.7, 0, n > 12 ? 0.34 : 0.12).sheet(rows.map((r) => [r[q], r[q + 1]]));
      if (n > 12) for (const s of [1, -1]) {
        const o = at(k + 2, s * 0.2, H - 0.16), e = at(k + 4, s * 0.2, H - 0.16);
        w.use("#ffd9a0", FIN.lamp, 0.5, 0, 9).bar(o, e, 0.34, 0.12);
      }
    }
    for (const [k, out] of [[0, -1], [n, 1]] as const) {
      const i = p.index(a + k), w = yard.at(p.x[i], p.y[i]), L = c.left[i], R = c.right[i], F = frame(p.x[i], p.y[i], p.z[i], [-p.ty[i], p.tx[i]], [p.tx[i] * out, p.ty[i] * out]);
      w.use("#a7a196", FIN.concrete, 0.85).box(F, (L - R) / 2, H + 0.75, 0, L + R + 2 * OUT + 2.4, 1.5, 0.9);
      for (const s of [1, -1]) w.box(F, s > 0 ? L + OUT + 0.6 : -(R + OUT + 0.6), H / 2, 0, 1.2, H + 1, 0.9);
    }
  }
}
