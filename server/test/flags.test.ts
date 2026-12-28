/** Blue flags: whoever is lapped lets the others by, and whoever does not is fined. */
import "../../scripts/game/node_fetch";
import assert from "node:assert/strict";
import { test } from "node:test";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { Session, type Setup } from "@/lib/game/session";
import { RACERS } from "@/lib/game/teams";
import { Track } from "@/lib/game/track";
import { DRY } from "@/lib/game/weather";

const track = new Track(JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch("/replay/circuits/14.json.gz")).arrayBuffer()))) as CircuitFile);
const setup = (human: boolean): Setup => ({ circuit: 14, mode: "race", laps: 9, minutes: 0, seats: [{ racer: RACERS[0].number, human: false }, { racer: RACERS[7].number, human }], weather: DRY, seed: 5, damage: 1, wear: 1, burn: 1, trouble: 0, level: 1 });

test("a slow car is lapped without a knock and without a fine", () => {
  const s = new Session(track, setup(false)), slow = s.entries[1];
  slow.ai.skill = { ...slow.ai.skill, pace: 0.6 };
  slow.penalty = 0;
  let shown = 0, hits = 0, by = false;
  while (s.phase !== "done" && s.t < 700 && !by) { s.step(); const o = s.lapping(slow); if (o) { shown += 1 / 60; if (process.env.SEE && s.n % 60 === 0) console.log(s.t.toFixed(0), track.gap(o.car.mid.s, slow.car.mid.s).toFixed(1), o.car.speed.toFixed(1), slow.car.speed.toFixed(1), o.ai.on.d.toFixed(1), slow.ai.on.d.toFixed(1), slow.car.mid.s.toFixed(0)); } hits += s.notes.filter((n) => n.kind === "contact").length; s.notes.length = 0; by = s.entries[0].prog - slow.prog > track.length + 60; }
  console.log(`  lapped after ${s.t.toFixed(0)} s, blue flags for ${shown.toFixed(1)} s, contacts ${hits}, fine ${slow.penalty} s`);
  assert.ok(by && shown > 0.5 && shown < 25); assert.equal(hits, 0); assert.equal(slow.penalty, 0);
});

test("staying in the way costs five seconds", () => {
  const s = new Session(track, setup(false)), [fast, slow] = s.entries;
  let fined = "";
  while (s.t < 60) s.step();
  s.notes.length = 0;
  // held a car's length behind, a lap ahead
  for (let k = 0; k < 60 * 20 && !fined; k++) {
    const p = track.place((slow.car.mid.s - 14 + track.length) % track.length, slow.car.mid.lat);
    fast.car.put(track, p.x, p.y, p.yaw, slow.car.speed); fast.prog = slow.prog + track.length - 14;
    s.step();
    for (const n of s.notes.splice(0)) if (n.kind === "penalty" && n.car === slow.id) fined = n.reason;
  }
  assert.equal(fined, "Ignoring blue flags"); assert.equal(slow.penalty, 5);
});
