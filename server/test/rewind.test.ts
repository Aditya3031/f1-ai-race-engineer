/** Turning back the clock: what has been put back has to go on exactly as it did the first time. */
import "../../scripts/game/node_fetch";
import assert from "node:assert/strict";
import { test } from "node:test";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { lose, WHEEL } from "@/lib/game/damage";
import { Rewind } from "@/lib/game/rewind";
import { Session, type Setup } from "@/lib/game/session";
import { Tape } from "@/lib/game/tape";
import { RACERS } from "@/lib/game/teams";
import { Track } from "@/lib/game/track";

const load = async (key: number) => new Track(JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${key}.json.gz`)).arrayBuffer()))) as CircuitFile);
const setup = (circuit: number, cars: number, seed: number, more: Partial<Setup> = {}): Setup => ({ circuit, mode: "race", laps: 4, minutes: 0, seats: RACERS.slice(0, cars).map((r) => ({ racer: r.number, human: false })), weather: { sky: "overcast", showers: [{ t: 20, rain: 0.4 }], wet: 0.05 }, level: 0.95, damage: 1, wear: 5, burn: 5, seed, trouble: 3.5, ...more });
/** everything that matters of a session, as text */
const state = (s: Session) => JSON.stringify([s.t, s.phase, s.control.flag, s.control.yellows, s.weather.wet, s.weather.track, s.order.map((e) => e.id), s.loose.map((l) => [l.id, l.part, l.body.x, l.body.y, l.body.z, ...l.body.q]), s.control.safety?.car.save(), s.entries.map((e) => [...e.car.save(), e.prog, e.laps, e.lapT, e.pos, e.penalty, e.pitStops, e.car.tyre, e.pilot?.m, e.pilot?.left, e.out, e.dead, e.best?.time, e.log.length, e.owes.size, ...e.trace])]);

for (const [name, key, cars, seed, at] of [["a race with everything that can go wrong", 63, 14, 5, [30, 95, 170]], ["the start and the first laps", 14, 20, 9, [4, 20, 120]]] as const) test(name, async () => {
  const s = new Session(await load(key), setup(key, cars, seed)), tape = new Tape(s), r = new Rewind(s, Infinity, tape), step = () => { s.step(); s.notes.length = 0; tape.take(); r.take(); };
  let took = 0, worst = 0;
  for (const t of at) {
    while (s.t < t) step();
    // something to undo: a car loses a wheel, another one its engine
    const hurt = () => { lose(s.entries[3].car, WHEEL); s.entries[5].car.power = 0; };
    const from = s.t, first: string[] = [], run = (keep: boolean) => { for (let k = 0; k < 900; k++) { if (k === 120) hurt(); step(); if (k % 180 === 0 || k === 899) { if (keep) first.push(state(s)); else assert.equal(state(s), first.shift(), `${name}: not the same ${((k + 1) / 60).toFixed(1)} s after ${t} s`); } } };
    // to a tick at which a note is taken
    while (s.n % 12) step();
    const start = s.t, was = state(s);
    run(true);
    const t0 = performance.now();
    r.begin();
    let n = 0;
    while (s.t > start + 1e-6 && r.back()) n++;
    took += performance.now() - t0; worst = Math.max(worst, (performance.now() - t0) / n);
    assert.ok(Math.abs(s.t - start) < 1e-6, `turned back to ${s.t} instead of ${start}`);
    assert.equal(state(s), was, `${name}: not what it was at ${t} s`);
    run(false);
    void from;
  }
  const t0 = performance.now();
  for (let k = 0; k < 40; k++) (r as unknown as { note(): void }).note();
  console.log(`  ${name}: ${((performance.now() - t0) / 40).toFixed(2)} ms for a note, ${worst.toFixed(2)} ms to put one back`);
});
