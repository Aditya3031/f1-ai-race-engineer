/**
 * Is the way through the pits free? Follows the path cars take, a car's width of it, and tells where a wall stands in it,
 * how sharp it bends, and where on the lap it leaves and joins the road.
 *   node server/build.mjs run scripts/game/pitway.ts <circuit> [circuit...]
 */
import "./node_fetch";
import { loadTrack } from "@/lib/game/load";
import { Session } from "@/lib/game/session";
import { DRY } from "@/lib/game/weather";

for (const key of process.argv.slice(2).map(Number)) {
  const track = await loadTrack(key), s = new Session(track, { circuit: key, mode: "race", laps: 5, minutes: 0, seats: [{ racer: 1, human: false }], weather: DRY, level: 1, damage: 1, wear: 1, burn: 1, seed: 1 }), l = s.lane!;
  const c = track.c.centre, P = { i: 0, s: 0, lat: 0, dist: 0 }, bad: string[] = [], sharp: string[] = [], v = l.speeds(0.9);
  const at = (m: number) => { const j = Math.min(l.n - 1, Math.round(m / 2)); c.project(l.x[j], l.y[j], P); return `${Math.round(P.s)}/${P.lat.toFixed(0)}`; };
  let was = -99, most = 0;
  for (let j = 0; j < l.n - 1; j++) {
    for (const o of [-1.1, 1.1]) if (track.sight(l.x[j] - l.ty[j] * o, l.y[j] + l.tx[j] * o, l.x[j + 1] - l.ty[j + 1] * o, l.y[j + 1] + l.tx[j + 1] * o) < 0.999) { if (j - was > 5) bad.push(`${j * 2} m (lap ${at(j * 2)}, ${o > 0 ? "left" : "right"})`); was = j; }
    most = Math.max(most, Math.abs(l.k[j]));
    if (Math.abs(l.k[j]) > 1 / 24 && !sharp.length) sharp.push(`${j * 2} m`);
  }
  console.log(`${key} way ${l.n * 2} m, lane ${l.start.toFixed(0)}..${l.end.toFixed(0)}, limit ${l.limit.map((q) => q.toFixed(0)).join("..")}, boxes ${l.boxes[0].toFixed(0)}..${l.boxes[3].toFixed(0)}; leaves at ${at(0)}, joins at ${at(l.end)} with ${(v[Math.min(l.n - 1, Math.round(l.end / 2))] * 3.6).toFixed(0)} km/h (road ${(s.ideal.v[track.at(track.pitOut)] * 3.6).toFixed(0)}); tightest r ${(1 / most).toFixed(0)}${sharp.length ? " at " + sharp : ""}; walls: ${bad.join(", ") || "none"}`);
}
