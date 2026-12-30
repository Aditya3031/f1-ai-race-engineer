/**
 * Is there a step in the ground where a car may drive? Walks across the road, its verges and the pit lane a hand's width at a time.
 *   node server/build.mjs run scripts/game/ledges.ts <circuit> [circuit...]
 */
import "./node_fetch";
import { loadTrack } from "@/lib/game/load";
import { touch } from "@/lib/game/track";

const D = 0.25, HIGH = 0.09;
for (const key of process.argv.slice(2).map(Number)) {
  const t = await loadTrack(key), c = t.c, T = touch();
  const walk = (name: string, p: { n: number; x: ArrayLike<number>; y: ArrayLike<number>; tx: ArrayLike<number>; ty: ArrayLike<number>; step: number }, half: (i: number, side: number) => number) => {
    let count = 0, most = 0; const at: string[] = [];
    let last = -99;
    for (let i = 0; i < p.n; i++) {
      let was = NaN;
      T.i = -1;
      for (let o = -half(i, -1); o <= half(i, 1); o += D) {
        t.probe(p.x[i] - p.ty[i] * o, p.y[i] + p.tx[i] * o, T);
        const step = Math.abs(T.z - was);
        if (step > HIGH) { count++; most = Math.max(most, step); if ((i * p.step) - last > 25) { last = (i * p.step); at.push(`${(i * p.step).toFixed(0)}/${o.toFixed(0)}:${step.toFixed(2)}`); } }
        was = T.z;
      }
    }
    return `${name} ${count}${count ? ` (up to ${most.toFixed(2)} m) ${at.slice(0, 5).join(" ")}` : ""}`;
  };
  // and along the lane, where cars stop and go
  const drops: string[] = [];
  if (c.pit) for (const o of [-1.2, 1.2]) { let was = NaN; T.i = -1; for (let i = 0; i + 1 < c.pit.n; i++) for (let u = 0; u < c.pit.step; u += D) { const q = c.pit, f = u / q.step, at = (a: ArrayLike<number>) => a[i] + (a[i + 1] - a[i]) * f; t.probe(at(q.x) - q.ty[i] * o, at(q.y) + q.tx[i] * o, T); if (Math.abs(T.z - was) > 0.06) drops.push(`${(i * q.step).toFixed(0)}/${o}:${(T.z - was).toFixed(2)}`); was = T.z; } }
  console.log(key, walk("road", c.centre as never, (i, s) => (s > 0 ? c.left[i] + Math.min(12, c.roomL[i]) : c.right[i] + Math.min(12, c.roomR[i]))), "|", c.pit ? walk("lane", c.pit as never, () => 13) : "no lane", drops.length ? `| along the lane ${drops.slice(0, 6).join(" ")}` : "");
}
