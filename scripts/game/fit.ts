/** Sideways grip the real cars used in each corner, from recorded speeds and our line: node server/build.mjs run scripts/game/fit.ts <circuit> <facts.json> */
import "./node_fetch";
import { readFileSync } from "node:fs";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { Track } from "@/lib/game/track";
const [key, facts] = process.argv.slice(2);
const track = new Track(JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${key}.json.gz`)).arrayBuffer()))) as CircuitFile);
const f = JSON.parse(readFileSync(facts, "utf8")) as { speed: number[] };
const { k, dip } = track.line, n = track.n, st = track.step, N = f.speed.length;
// path curvature averaged over the length of a car's reaction
const avg = (i: number, m: number, a: Float32Array) => { let s = 0; const w = Math.round(m / st / 2); for (let j = -w; j <= w; j++) s += a[(i + j + n) % n]; return s / (2 * w + 1); };
for (let q = 6; q < N - 6; q++) {
  const w = f.speed.slice(q - 6, q + 7);
  if (f.speed[q] !== Math.min(...w) || Math.max(...w) - f.speed[q] < 9 || f.speed[q] === f.speed[q - 1]) continue;
  let best = 0, at = 0;
  for (let d = -40; d <= 40; d += 2) { const i = track.at(q * 10 + d), a = Math.abs(avg(i, 14, k)); if (a > best) { best = a; at = i; } }
  const v = f.speed[q] / 3.6, raw = Math.max(...Array.from({ length: 41 }, (_, d) => Math.abs(k[track.at(q * 10 - 40 + d * 2)])));
  console.log(`${String(q * 10).padStart(5)} v ${String(f.speed[q]).padStart(3)}  k ${best.toFixed(4)} (peak ${raw.toFixed(4)}) R ${(1 / best).toFixed(0).padStart(4)}  g ${((v * v * best) / 9.81).toFixed(2)}  dip g ${((avg(at, 14, dip) * v * v) / 9.81).toFixed(2)}  width ${(track.c.left[at] + track.c.right[at]).toFixed(1)}`);
}
