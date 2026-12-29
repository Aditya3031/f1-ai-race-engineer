/** Road that runs underneath buildings: lined walls, a ceiling with two rows of lamps, and a portal at each end. */
import type { CircuitModel } from "@/lib/replay/circuit";
import { FIN, frame, type P3, type Yard } from "./works";

/** Clear height over the road, m. The buildings above start here. */
export const CLEAR = 6;

export function buildTunnels(c: CircuitModel, yard: Yard) {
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
