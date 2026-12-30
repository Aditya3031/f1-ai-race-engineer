/**
 * Sets each circuit's grip so that a perfect lap here takes as long as the best lap of the recorded race.
 *   node server/build.mjs run scripts/game/grip.ts        writes scripts/circuits/grip.json, which scripts/circuit_table.py reads
 */
import "./node_fetch";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { Car } from "@/lib/game/car";
import { CIRCUITS } from "@/lib/game/circuits";
import { profile } from "@/lib/game/driver";
import { Track } from "@/lib/game/track";

const FILE = "scripts/circuits/grip.json", out: Record<string, number> = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {}, only = process.argv[2]?.split(",").map(Number);
for (const f of CIRCUITS) {
  const facts = `scripts/circuits/${f.key}.json`;
  if (!existsSync(facts) || (only && !only.includes(f.key))) continue;
  const best = (JSON.parse(readFileSync(facts, "utf8")) as { best?: number }).best;
  if (!best) continue;                                       // nobody recorded a lap there
  const track = new Track(JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${f.key}.json.gz`)).arrayBuffer()))) as CircuitFile), car = new Car();
  car.fuel = 12; car.wingLevel = f.wing;
  const lap = (g: number) => profile(track, car, 1, 0.97 * g).time;
  let a = 0.74, b = 1.08;
  for (let i = 0; i < 12; i++) { const m = (a + b) / 2; if (lap(m) > best) a = m; else b = m; }
  const g = Math.round(((a + b) / 2) * 1000) / 1000;
  out[f.key] = g;
  console.log(f.name, "recorded", best, "ours", lap(g).toFixed(2), "grip", g, g < 0.75 || g > 1.07 ? "AT THE LIMIT" : "");
}
writeFileSync(FILE, JSON.stringify(out));
