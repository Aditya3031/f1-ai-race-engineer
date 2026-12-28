/**
 * What a pit stop costs on each circuit and which tyre plans the computer reckons with.
 *   node server/build.mjs run scripts/game/strategy.ts [laps] [wear factor]
 * With LANE=1 it also drives one car through every pit lane and prints the way it took.
 */
import { loadTrack } from "@/lib/game/load";
import "./node_fetch";
import { TICK } from "@/lib/game/car";
import { plans } from "@/lib/game/pits";
import { Session, type Setup } from "@/lib/game/session";
import { RACERS } from "@/lib/game/teams";
import { DRY } from "@/lib/game/weather";

const laps = Number(process.argv[2] ?? 0), share = Number(process.argv[3] ?? 0);
for (const key of [63, 7, 14]) {
  const track = await loadTrack(key), full = track.facts.laps, n = laps || full, wear = share || Math.min(6, Math.max(1, full / n));
  const setup: Setup = { circuit: key, mode: "race", laps: n, minutes: 0, seats: [{ racer: RACERS[0].number, human: false }], weather: DRY, level: 1, damage: 1, wear, burn: wear, seed: 5 };
  const s = new Session(track, setup), c = s.conditions(n);
  console.log(`\n== ${track.facts.name}, ${n} laps, wear x${wear.toFixed(1)}: lap ${s.ideal.time.toFixed(1)} s, a stop costs ${s.lane!.loss.toFixed(1)} s, path ${(s.lane!.n * 2).toFixed(0)} m, door ${s.lane!.door.toFixed(1)} m, approach ${s.lane!.approach.toFixed(0)} m, into it at ${(s.lane!.speeds(0.9)[0] * 3.6).toFixed(0)} km/h, limit ${s.lane!.limit}, boxes ${s.lane!.boxes[0]}..${s.lane!.boxes[9]}`);
  for (const p of plans(c).slice(0, 5)) console.log(`   ${(p.time).toFixed(1)}  ${p.stints.map((q) => `${q.tyre} ${q.laps}`).join(", ")}`);
  if (!process.env.LANE) continue;
  // one car, one stop
  const e = s.entries[0];
  let start = 0, rows = 0, before = "";
  while (s.t < 400) {
    s.step();
    for (const q of s.notes.splice(0)) if (q.kind === "pit" || q.kind === "reset" || q.kind === "penalty") console.log(`   ${s.t.toFixed(2)} ${q.kind} ${"state" in q ? q.state : ""} at ${e.car.mid.s.toFixed(0)} m, ${(e.car.speed * 3.6).toFixed(0)} km/h, lane ${e.pilot ? `${e.pilot.m.toFixed(1)} m of box ${e.pilot.box.toFixed(1)}, ${(e.pilot.beside * track.garageSide).toFixed(2)} m towards the garages` : "-"}`);
    if (e.laps === 0 && !e.pitRequested && e.prog > 500) { e.pitRequested = true; e.nextTyre = "HARD"; }
    if (e.pilot && !start) { start = s.t; console.log(`   ${s.t.toFixed(2)} into the lane at ${(e.car.speed * 3.6).toFixed(0)} km/h, ${e.pilot.lat.toFixed(2)} m beside its middle`); }
    if (e.pilot && s.n % 45 === 0 && rows++ < 60) { const p = e.pilot, now = `${p.m.toFixed(0)}`; if (now !== before) console.log(`      ${p.m.toFixed(0).padStart(5)} m  ${(e.car.speed * 3.6).toFixed(0).padStart(4)} km/h  beside ${p.lat.toFixed(2).padStart(6)} wanted ${(p.phase === "in" || p.m < p.box + 40 ? s.lane!.aside(p.m, p.box) : 0).toFixed(2).padStart(6)}  steer ${p.out.steer.toFixed(2)} gas ${p.out.throttle.toFixed(2)} brake ${p.out.brake.toFixed(2)}`); before = now; }
    if (start && !e.pilot) { console.log(`   ${s.t.toFixed(2)} out again after ${(s.t - start).toFixed(1)} s at ${(e.car.speed * 3.6).toFixed(0)} km/h, road ${e.car.mid.s.toFixed(0)} m, ${e.car.mid.lat.toFixed(1)} m beside the middle, grip of the tyres ${e.car.gripNow().toFixed(2)}`); break; }
  }
  // and the next 8 s, to see that it joins the road calmly
  for (let k = 0; k < 8 / TICK; k++) { s.step(); if (k % 120 === 0) console.log(`      +${(k * TICK).toFixed(0)} s  ${(e.car.speed * 3.6).toFixed(0)} km/h at ${e.car.mid.s.toFixed(0)} m, beside the line ${(e.car.mid.lat - track.line.lat[e.car.mid.i]).toFixed(1)} m, beyond the edge ${e.car.mid.beyond.toFixed(1)}`); }
}
