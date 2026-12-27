/** Lap time a perfect driver would do on our racing line: node server/build.mjs run scripts/game/ideal.ts [circuits] */
import "./node_fetch";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { Car } from "@/lib/game/car";
import { profile } from "@/lib/game/driver";
import { Track } from "@/lib/game/track";
for (const key of (process.argv[2] ?? "63,7,14").split(",")) {
  const track = new Track(JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${key}.json.gz`)).arrayBuffer()))) as CircuitFile), car = new Car();
  car.fuel = 12; car.wingLevel = track.facts.wing;
  const p = profile(track, car, 1, 0.97 * track.facts.grip);
  console.log(key, "time", p.time.toFixed(2), "kmax", Math.max(...track.line.k.map(Math.abs)).toFixed(4), "length", track.line.ds.reduce((a, b) => a + b).toFixed(0));
}
