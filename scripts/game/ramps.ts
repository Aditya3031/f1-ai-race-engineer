/**
 * Is there a cliff on the inside of a tight corner? There the cross-sections of the road meet, and a step to the side
 * can lead to a piece of road many metres further on. Follows lanes near both edges and lists jumps in height.
 *   MIN=6 node server/build.mjs run scripts/game/ramps.ts <circuit> [circuit...]      (centimetres within 25 cm)
 */
import "./node_fetch";
import { loadTrack } from "@/lib/game/load";
import { touch } from "@/lib/game/track";

const min = Number(process.env.MIN ?? 6) / 100;
for (const key of process.argv.slice(2).map(Number)) {
  const t = await loadTrack(key), c = t.c, m = c.centre, out: string[] = [];
  for (const side of [1, -1]) for (const beyond of [-1.5, -0.6, 0.2, 0.9]) {
    const q = touch(); let lz = NaN, lx = 0, ly = 0, was = -99, most = 0;
    for (let i = 0; i < m.n; i++) {
      const w = (k: number) => side * ((side > 0 ? c.left : c.right)[k] + beyond), j = (i + 1) % m.n;
      const ax = m.x[i] - m.ty[i] * w(i), ay = m.y[i] + m.tx[i] * w(i), bx = m.x[j] - m.ty[j] * w(j), by = m.y[j] + m.tx[j] * w(j), far = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.2));
      if (m.k[i] * side < 0.02) { lz = NaN; q.i = -1; continue; }
      for (let f = 0; f < far; f++) {
        const x = ax + ((bx - ax) * f) / far, y = ay + ((by - ay) * f) / far, z = t.probe(x, y, q).z, d = Math.hypot(x - lx, y - ly);
        if (d < 0.12) continue;
        const h = Math.abs(z - lz) - 0.12 * d;
        if (h > min) { if (i - was > 12) { out.push(""); most = 0; } if (h > most) { most = h; out[out.length - 1] = `${(i * m.step).toFixed(0)} m ${side > 0 ? "left" : "right"} ${beyond}: ${(h * 100).toFixed(0)} cm`; } was = i; }
        lz = z; lx = x; ly = y;
      }
    }
  }
  if (out.length) console.log(key, out.join("; "));
}
