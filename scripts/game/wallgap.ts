/**
 * How close does the line the computer drivers follow come to a wall? The gap between the side of the car and the wall,
 * wherever it is under the given number of metres.
 *   MIN=0.6 node server/build.mjs run scripts/game/wallgap.ts <circuit> [circuit...]
 */
import "./node_fetch";
import { loadTrack } from "@/lib/game/load";

const min = Number(process.env.MIN ?? 0.6);
for (const key of process.argv.slice(2).map(Number)) {
  const t = await loadTrack(key), l = t.line, P = { i: 0, s: 0, lat: 0, dist: 0 }, out: string[] = [];
  let was = -99, n = 0;
  for (let i = 0; i < t.n; i++) for (const o of [-1, 1]) {
    const f = t.sight(l.x[i], l.y[i], l.x[i] - l.ty[i] * o * 6, l.y[i] + l.tx[i] * o * 6) * 6 - 1.0;
    if (f > min) continue;
    n++;
    if (i - was > 12) { t.c.centre.project(l.x[i], l.y[i], P); out.push(`${Math.round(P.s)} m ${f.toFixed(2)} (middle ${P.lat.toFixed(1)} of ${(P.lat > 0 ? t.c.left : t.c.right)[P.i].toFixed(1)})`); }
    was = i;
  }
  if (out.length) console.log(key, `${n * 2} m`, out.slice(0, 14).join("; "));
}
