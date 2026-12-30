/**
 * Is the road itself free of steps? Follows five lanes round the lap and lists every place where the height changes
 * faster than a kerb or a crest can, the join at the finish line included.
 *   node server/build.mjs run scripts/game/seam.ts <circuit> [circuit...]
 */
import "./node_fetch";
import { loadTrack } from "@/lib/game/load";
import { touch } from "@/lib/game/track";

for (const key of process.argv.slice(2).map(Number)) {
  const t = await loadTrack(key), c = t.c, m = c.centre, q = touch(), out: string[] = [], D = 0.5;
  for (const f of [-0.75, -0.4, 0, 0.4, 0.75]) {
    const z: number[] = [], total = Math.round(t.length / D);
    for (let k = 0; k < total; k++) {
      const u = (k * D) / t.length * m.n, i = Math.floor(u) % m.n, j = (i + 1) % m.n, a = u - Math.floor(u), w = f * (f > 0 ? c.left[i] : c.right[i]);
      z.push(t.probe(m.x[i] + (m.x[j] - m.x[i]) * a - m.ty[i] * w, m.y[i] + (m.y[j] - m.y[i]) * a + m.tx[i] * w, q).z);
    }
    let was = -99;
    for (let k = 0; k < total; k++) { const g = (o: number) => z[(k + o + total) % total], jump = g(1) - g(0) - (g(-3) - g(-7) + g(8) - g(4)) / 8; if (Math.abs(jump) > 0.05 && k - was > 20) { was = k; out.push(`${(k * D).toFixed(0)} m lane ${f}: ${(jump * 100).toFixed(0)} cm`); } }
  }
  console.log(key, out.length ? out.slice(0, 12).join("; ") : "smooth");
}
