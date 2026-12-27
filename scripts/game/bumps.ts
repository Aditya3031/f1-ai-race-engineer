/** Looks for steps in the ground the wheels would feel: node server/build.mjs run scripts/game/bumps.ts <circuit> */
import "./node_fetch";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { touch, Track } from "@/lib/game/track";
const [key] = process.argv.slice(2);
const track = new Track(JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${key}.json.gz`)).arrayBuffer()))) as CircuitFile);
const c = track.c, p = c.centre;
for (const off of [0, 3, -3, 1e3, -1e3, 2e3, -2e3]) {
  const o = touch(), worst: [number, number, number][] = [];
  let z = 0, gx = 0, gy = 0, x0 = 0, y0 = 0, kind = 0, rough = 0, n = 0;
  for (let i = 0; i < track.n; i++) for (let q = 0; q < 8; q++) {
    const j = (i + 1) % track.n, f = q / 8, L = (k: number) => off === 1e3 ? track.line.lat[k] : off === -1e3 ? track.line.lat[k] - 1.7 * Math.sign(track.line.lat[k]) : off === 2e3 ? c.left[k] + 3.5 : off === -2e3 ? -c.right[k] - 3.5 : off;
    const x = (p.x[i] - p.ty[i] * L(i)) * (1 - f) + (p.x[j] - p.ty[j] * L(j)) * f, y = (p.y[i] + p.tx[i] * L(i)) * (1 - f) + (p.y[j] + p.tx[j] * L(j)) * f;
    track.probe(x, y, o);
    if (n) {
      const step = o.z - z - ((gx + o.gx) / 2) * (x - x0) - ((gy + o.gy) / 2) * (y - y0);
      rough += step * step;
      if (o.kind === kind && o.kind !== 1) worst.push([Math.abs(step), Math.round(o.s), o.lat]);
    }
    n++; z = o.z; gx = o.gx; gy = o.gy; x0 = x; y0 = y; kind = o.kind;
  }
  worst.sort((a, b) => b[0] - a[0]);
  console.log("offset", off, "rms mm", (Math.sqrt(rough / n) * 1000).toFixed(2), "worst mm@s", worst.slice(0, 6).map((w) => `${(w[0] * 1000).toFixed(0)}@${w[1]}(${w[2].toFixed(1)})`).join(" "));
}
