/** What tyres and brakes go through beyond wear: flat spots, graining, blisters, brake balance and heat. */
import "../../scripts/game/node_fetch";
import assert from "node:assert/strict";
import { test } from "node:test";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { BIAS, biting, Car, CLICKS, idle, TICK, type Assists, type Controls } from "@/lib/game/car";
import { Driver, HELP } from "@/lib/game/driver";
import { Track } from "@/lib/game/track";

const track = new Track(JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch("/replay/circuits/63.json.gz")).arrayBuffer()))) as CircuitFile);
const f = track.facts, air = { air: f.air, track: f.track, grip: f.grip, abrasion: f.abrasion, water: () => 0 }, BARE: Assists = { ...HELP, abs: 0, stability: 0 };
const fresh = (v: number, warm = 92) => { const c = new Car(), g = track.gridSlot(0); c.put(track, g.x, g.y, g.yaw, v); c.fit("MEDIUM", warm); return c; };
const run = (c: Car, secs: number, k: Partial<Controls>, a = BARE, each?: () => void) => { for (let t = 0; t < secs - 1e-9; t += TICK) { c.tick({ ...idle(), ...k }, a, track, air); each?.(); } };

test("a locked wheel is ground flat, and then thumps once a turn", () => {
  const c = fresh(70), smooth = fresh(70);
  const stir = (q: Car) => { run(q, 0.6, { throttle: 0.25 }, HELP); let was = q.load[0], sum = 0; run(q, 1, { throttle: 0.25 }, HELP, () => { sum += Math.abs(q.load[0] - was); was = q.load[0]; }); return sum / 60; };
  run(c, 1, { brake: 1 });
  const spot = [...c.spot];
  smooth.load_(c.save()); smooth.spot.fill(0);
  const rough = stir(c), even = stir(smooth);
  console.log(`  one second locked from 252 km/h: flat ${spot.map((v) => (v * 100).toFixed(0))} %; load on the front left then jumps by ${rough.toFixed(0)} N from tick to tick, ${even.toFixed(0)} N with the same car on round tyres`);
  assert.ok(spot[0] > 0.12 && spot[0] < 0.9, "clearly there, not ruined");
  assert.ok(rough > even * 1.18, "felt");
  c.fit("HARD");
  assert.equal(Math.max(...c.spot), 0, "new tyres are round");
});

test("with ABS no wheel is ground flat", () => {
  const c = fresh(80); run(c, 2, { brake: 1 }, HELP);
  assert.ok(Math.max(...c.spot) < 0.01, `${[...c.spot]}`);
});

test("brake balance decides which axle locks first", () => {
  const first = (bal: number) => { const c = fresh(60); let who = "none"; for (let b = 0.2; b < 1 && who === "none"; b += 0.004) { c.tick({ ...idle(), brake: b, bal }, BARE, track, air); const f = Math.min(c.w[0], c.w[1]) * 0.36 < 0.3 * c.u, r = Math.min(c.w[2], c.w[3]) * 0.36 < 0.3 * c.u; if (f || r) who = f ? "front" : "rear"; } return { who, share: c.bias }; };
  const a = first(CLICKS), b = first(-CLICKS);
  console.log(`  ${(a.share * 100).toFixed(1)} % in front: ${a.who} locks first; ${(b.share * 100).toFixed(1)} %: ${b.who}`);
  assert.equal(a.who, "front"); assert.equal(b.who, "rear");
  assert.equal(first(0).share, BIAS);
});

test("brakes want heat, but not too much, and each disc has its own", () => {
  assert.ok(biting(60) < 0.85 && biting(500) === 1 && biting(1250) < 0.8);
  const c = fresh(80); run(c, 1.2, { brake: 1 }, HELP);
  console.log(`  discs after a stop from 288 km/h: ${[...c.disc].map((v) => v.toFixed(0))} degrees`);
  assert.ok(c.disc[0] > c.disc[2] + 40, "the front does more");
});

const lap = (warm: number, laps: number, tyre: "SOFT" | "HARD", each?: (c: Car) => void, share = 0.97) => {
  const c = new Car(), d = new Driver(track, { pace: share, error: 0, attack: 0 }, 5), g = track.gridSlot(0);
  c.put(track, g.x, g.y, g.yaw); c.fit(tyre, warm); c.fuel = 40; c.wingLevel = f.wing;
  let was = c.mid.s, n = -1;
  for (let t = 0; n < laps && t < 130 * (laps + 1); t += TICK) { c.tick(d.drive(c), HELP, track, air, true); if (was > track.length * 0.9 && c.mid.s < track.length * 0.1) n++; was = c.mid.s; each?.(c); }
  return c;
};
test("cold tyres pushed hard grain, and clean up again", () => {
  let worst = 0; const c = lap(45, 3, "HARD", (q) => { worst = Math.max(worst, q.rash[2]); });
  console.log(`  hard tyres put on at 45 degrees: graining up to ${(worst * 100).toFixed(0)} %, at the rear left, after three laps ${(c.rash[2] * 100).toFixed(0)} %; warm start ${(Math.max(...lap(95, 1, "SOFT").rash) * 100).toFixed(0)} %`);
  assert.ok(worst > 0.04); assert.ok(c.rash[2] < worst * 0.6);
});
test("tyres cooked for long blister, and stay so", () => {
  const c = fresh(40); c.core.fill(145); c.surf.fill(145);
  for (let k = 0; k < 60 * 30; k++) { c.core.fill(145); c.tick({ ...idle(), throttle: 0.2 }, HELP, track, air); }
  const s = c.scar[0]; c.core.fill(95); run(c, 2, {});
  console.log(`  half a minute at 145 degrees inside: blistered ${(s * 100).toFixed(0)} %`);
  assert.ok(s > 0.1 && c.scar[0] >= s);
});
