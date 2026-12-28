/** The computer's lap as a ghost: how long it takes to work out, how small it is, and whether what is read back is what was driven.   node server/build.mjs run scripts/game/ghost.ts */
import "./node_fetch";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { ghostAt, ghostTime, pack, pacer, unpack } from "@/lib/game/ghost";
import { setupOf, START } from "@/lib/game/options";
import { Track } from "@/lib/game/track";

for (const key of [63, 7, 14]) {
  const track = new Track(JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${key}.json.gz`)).arrayBuffer()))) as CircuitFile);
  const { setup } = setupOf({ ...START, circuit: key, strength: 100 }, 5), t0 = performance.now(), l = await pacer(track, setup, START.driver, async () => {}), ms = performance.now() - t0;
  if (!l) { console.log(key, "no lap"); continue; }
  const text = JSON.stringify(pack(l)), back = unpack(JSON.parse(text), track), a = new Float64Array(7), b = new Float64Array(7);
  let off = 0, jump = 0, before: number[] | null = null, top = 0;
  for (let k = 1; k < l.n; k++) top = Math.max(top, Math.hypot(l.rows[k * 7] - l.rows[k * 7 - 7], l.rows[k * 7 + 1] - l.rows[k * 7 - 6]) * 15);
  for (let t = 0; t < l.time; t += 0.013) { ghostAt(l, t, a); ghostAt(back, t, b); off = Math.max(off, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])); if (before) jump = Math.max(jump, Math.hypot(a[0] - before[0], a[1] - before[1]) / 0.013); before = [a[0], a[1]]; }
  const m = l.far[l.n - 1] / 2, at = ghostTime(l, m)!;
  ghostAt(l, at, a);
  console.log(key, `lap ${l.time.toFixed(3)} in ${ms.toFixed(0)} ms, ${l.n} places, ${(text.length / 1024).toFixed(0)} KB, read back within ${(off * 100).toFixed(1)} cm, fastest ${(top * 3.6).toFixed(0)} km/h (drawn ${(jump * 3.6).toFixed(0)}), ${l.far[l.n - 1].toFixed(0)} of ${track.length.toFixed(0)} m, half way after ${at.toFixed(2)} s`);
}
