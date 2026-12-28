/**
 * How warm tyres and brakes run over a stint, and what that does to them.
 *   node server/build.mjs run scripts/game/heat.ts <circuit> <laps> <tyre> [start temperature] [share of grip] [wear] [fuel]
 */
import "./node_fetch";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { Car, TICK } from "@/lib/game/car";
import { Driver, HELP } from "@/lib/game/driver";
import { Track } from "@/lib/game/track";
import type { Compound } from "@/lib/game/tyres";

const [key = "63", laps = "5", tyre = "MEDIUM", warm = "74", pace = "0.97", wear = "1", fuel = "60"] = process.argv.slice(2);
const track = new Track(JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${key}.json.gz`)).arrayBuffer()))) as CircuitFile), f = track.facts, air = { air: f.air, track: f.track, grip: f.grip, abrasion: f.abrasion, water: () => 0 };
const c = new Car(), d = new Driver(track, { pace: Number(pace), error: 0, attack: 0 }, 5), g = track.gridSlot(0), pc = (a: ArrayLike<number>) => Array.from(a, (v) => (v * 100).toFixed(0)).join("/"), deg = (a: ArrayLike<number>) => Array.from(a, (v) => v.toFixed(0)).join("/");
c.put(track, g.x, g.y, g.yaw); c.fit(tyre as Compound, Number(warm)); c.fuel = Number(fuel); c.wingLevel = f.wing; c.pace = Number(wear);
let was = c.mid.s, n = 0, start = 0, lo = 1e9, hi = 0, top = 0;
for (let t = 0; n <= Number(laps) && t < 6000; t += TICK) {
  c.tick(d.drive(c), HELP, track, air, true);
  lo = Math.min(lo, c.disc[0]); hi = Math.max(hi, c.disc[0]); top = Math.max(top, c.surf[0], c.surf[2]);
  if (was > track.length * 0.9 && c.mid.s < track.length * 0.1) { if (n) console.log(`${key} ${tyre} lap ${n}: ${(t - start).toFixed(2)} s, inside ${deg(c.core)}, surface ${deg(c.surf)} (most ${top.toFixed(0)}), wear ${pc(c.wear)}, graining ${pc(c.rash)}, blisters ${pc(c.scar)}, flat ${pc(c.spot)}, front disc ${lo.toFixed(0)} to ${hi.toFixed(0)}`); n++; start = t; lo = 1e9; hi = top = 0; }
  was = c.mid.s;
}
