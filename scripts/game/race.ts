/**
 * Runs a whole session without a picture and prints what happened.
 *   node server/build.mjs run scripts/game/race.ts <circuit> <laps> [cars] [level] [seed] [rain]
 */
import "./node_fetch";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { TICK } from "@/lib/game/car";
import { Session, type Setup } from "@/lib/game/session";
import { RACERS } from "@/lib/game/teams";
import { Track } from "@/lib/game/track";
import { DRY } from "@/lib/game/weather";

const [key = 63, laps = 2, cars = 20, level = 1, seed = 3, rain = 0] = process.argv.slice(2).map(Number);
const file = JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${key}.json.gz`)).arrayBuffer()))) as CircuitFile;
const t0 = performance.now(), track = new Track(file), t1 = performance.now();
const setup: Setup = { circuit: key, mode: "race", laps, minutes: 0, seats: RACERS.slice(0, cars).map((r) => ({ racer: r.number, human: false })), weather: rain ? { sky: "overcast", showers: [{ t: 0, rain }], wet: rain * 0.6 } : DRY, level, damage: 1, wear: 1, burn: 1, seed };
const s = new Session(track, setup), t2 = performance.now();
const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, "0")}`, code = (i: number) => s.entries[i].racer.code;
let seen = 0, contacts = 0, resets = 0, last = "", swaps = 0, worst = 0;
const orderNow = () => s.order.map((e) => e.racer.code).join(" ");
while (s.phase !== "done" && s.t < laps * 130 + 80) {
  const a = performance.now();
  s.step();
  worst = Math.max(worst, performance.now() - a);
  for (const n of s.notes.splice(0)) {
    seen++;
    if (n.kind === "contact") { contacts++; if (contacts < 25) console.log(`  ${s.t.toFixed(1)} contact ${code(n.car)} ${code(n.other!)} ${n.v!.toFixed(1)} m/s at ${s.entries[n.car].car.mid.s.toFixed(0)} m`); }
    else if (n.kind === "reset") { resets++; console.log(`  ${s.t.toFixed(1)} back on track: ${code(n.car)} at ${s.entries[n.car].car.mid.s.toFixed(0)} m`); }
    else if (n.kind === "lap" && n.overall) console.log(`  ${s.t.toFixed(1)} fastest lap ${code(n.car)} ${fmt(n.lap.time)}`);
    else if (n.kind === "go" || n.kind === "flag" || n.kind === "end") console.log(`  ${s.t.toFixed(1)} ${n.kind}`);
  }
  if (s.n % 60 === 0) { const o = orderNow(); if (last && o !== last) swaps++; last = o; }
}
const t3 = performance.now();
console.log(`track ${(t1 - t0).toFixed(0)} ms, session ${(t2 - t1).toFixed(0)} ms, ${s.n} ticks in ${((t3 - t2) / 1000).toFixed(1)} s = ${((t3 - t2) / s.n).toFixed(2)} ms each (worst ${worst.toFixed(1)}), ${(s.n * TICK).toFixed(0)} s raced`);
console.log(`contacts ${contacts}, put back ${resets}, seconds with a change of order ${swaps}, phase ${s.phase}`);
for (const e of s.order) console.log(`${String(e.pos).padStart(3)} ${e.racer.code} grid ${String(e.id + 1).padStart(2)} laps ${e.laps} best ${e.best ? fmt(e.best.time) : "-"} gap ${e.gap.toFixed(1)} strikes ${e.strikes} wear ${(Math.max(...e.car.wear) * 100).toFixed(0)}% wing ${e.car.wing.toFixed(2)}`);
