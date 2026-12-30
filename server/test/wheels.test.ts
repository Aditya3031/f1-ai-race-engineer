/** What the wheels on the screen do: turn, steer, lock, spin, hang and ride over kerbs as the car's own physics say. */
import "../../scripts/game/node_fetch";
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { Car, idle, R, TICK, type Assists, type Controls } from "@/lib/game/car";
import { Driver, HELP } from "@/lib/game/driver";
import { blank, Rig } from "@/lib/game/pose";
import { Track } from "@/lib/game/track";

let track: Track;
before(async () => { track = new Track(JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch("/replay/circuits/63.json.gz")).arrayBuffer()))) as CircuitFile); });
const RAW: Assists = { tc: 0, abs: 0, auto: true, stability: 0.5, steering: 1, lean: 0, slow: 0 };

/** A car on the grid straight, or `v` m/s fast there, and the picture of it. */
function stand(v = 0, lat = 0) {
  const car = new Car(), g = track.gridSlot(0), rig = new Rig(blank(1, null)), air = { air: 25, track: 35, grip: 1, abrasion: 1, water: () => 0 };
  const i = track.at(track.length - 150), q = track.place(track.length - 150, track.line.lat[i] + lat);
  if (v) car.put(track, q.x, q.y, q.yaw, v); else car.put(track, g.x, g.y, g.yaw);
  car.fit("MEDIUM", 92);
  rig.jump(car);
  const run = (secs: number, c: Partial<Controls>, a = HELP, each?: () => void) => {
    const k = { ...idle(), ...c };
    for (let t = 0; t < secs; t += TICK) { car.tick(k, a, track, air); rig.take(car); rig.draw(car, 1); each?.(); }
  };
  return { car, rig, run, s: rig.state };
}
/** Radians a wheel turned on the screen from one picture to the next, unwrapped. */
const step = (now: number, was: number) => Math.atan2(Math.sin(now - was), Math.cos(now - was));

test("1 standing still: no wheel turns", () => {
  const { run, s } = stand();
  run(1, { brake: 1 });
  const was = [...s.turn!];
  run(1, { brake: 1 });
  s.turn!.forEach((q, i) => assert.ok(Math.abs(q - was[i]) < 1e-3));
});

test("2, 3 pulling away and braking: the wheels turn as fast as the road passes", () => {
  const { car, run, s } = stand();
  let last = 0;
  for (let k = 0; k < 6; k++) { run(0.8, { throttle: 1 }); const w = s.whirl![0]; assert.ok(w > last, "faster and faster"); assert.ok(Math.abs(w * R - car.u) < 0.02 * car.u + 0.2, `${w * R} against ${car.u}`); last = w; }
  for (let k = 0; k < 4; k++) { run(0.25, { brake: 0.4 }); assert.ok(s.whirl![0] < last); last = s.whirl![0]; }
});

test("4 a locked wheel stands still while the car slides, and rolls again after", () => {
  const { car, run, s } = stand(60);
  run(0.5, { brake: 1 }, RAW);
  console.log(`  car ${(car.speed * 3.6).toFixed(0)} km/h, front wheels ${(s.whirl![0] * R * 3.6).toFixed(0)} km/h`);
  assert.ok(car.speed > 20 && Math.abs(s.whirl![0]) * R < 0.2 * car.speed);
  run(0.5, {}, RAW);
  assert.ok(Math.abs(s.whirl![0] * R - car.u) < 0.05 * car.u);
});

test("5 reversing: the wheels turn backwards", () => {
  const { car, run, s } = stand();
  run(2, { throttle: 0.8, reverse: true });
  assert.ok(car.u < -1);
  const was = s.turn![0];
  run(TICK / 2, { throttle: 0.8, reverse: true });
  assert.ok(step(s.turn![0], was) < 0 && s.whirl!.every((w) => w < 0));
});

test("6 cornering: the front wheels steer smoothly, come back, and the outer tyres carry the load", () => {
  const { run, s } = stand(40);
  let most = 0, was = 0;
  const watch = () => { most = Math.max(most, Math.abs(s.steer - was)); was = s.steer; };
  run(0.6, { steer: 0.7, throttle: 0.3 }, HELP, watch);
  assert.ok(s.steer > 0.03, `steer ${s.steer}`);
  assert.ok(s.press![1] > s.press![0] * 1.3, "right front presses harder in a left turn");
  assert.ok(s.latAccel > 5 && s.roll > 0.002, "the body leans outwards: its left side comes up");
  run(1.2, { throttle: 0.3 }, HELP, watch);
  assert.ok(Math.abs(s.steer) < 0.02);
  assert.ok(most < 0.05, `at most ${most} rad from picture to picture`);
});

test("7 kerbs: the wheel on the kerb moves on its own, and the body follows softly", () => {
  const i = track.kerbR.findIndex((k) => k > 0.9), s0 = i * track.step, half = track.c.right[i], { car, rig, run, s } = stand(1), q = track.place(s0, -half + 0.35);
  car.put(track, q.x, q.y, q.yaw, 9); rig.jump(car);
  let lift = 0, kerb = 0, roll = 0;
  run(0.5, { throttle: 0.2 }, HELP, () => { if (s.under![1] !== 0) kerb++; lift = Math.max(lift, Math.max(...s.lift!) - Math.min(...s.lift!)); roll = Math.max(roll, Math.abs(s.roll)); });
  console.log(`  ${kerb} ticks on the kerb, wheels up to ${(lift * 1000).toFixed(0)} mm apart, body rolls ${(roll * 57.3).toFixed(2)} degrees`);
  // a kerb alone rolls the body by about a thousandth; it was more here while the hairpin had a step in the road
  assert.ok(kerb > 3 && lift > 0.008 && roll > 0.001);
});

test("8 wheelspin: the rear wheels run ahead of the road without traction control", () => {
  const { car, run, s } = stand();
  let most = 0;
  run(1.2, { throttle: 1 }, RAW, () => { most = Math.max(most, s.whirl![2] * R - car.u); });
  console.log(`  up to ${(most * 3.6).toFixed(0)} km/h faster than the car`);
  assert.ok(most > 4);
  assert.ok(Math.abs(s.whirl![0] * R - car.u) < 1.5, "the front wheels roll");
});

test("9 at full speed nothing jumps, and the springs work all the time", async () => {
  const car = new Car(), d = new Driver(track, { pace: 0.97, error: 0, attack: 0 }, 5), rig = new Rig(blank(1, null)), g = track.gridSlot(0), air = { air: 25, track: 35, grip: 1, abrasion: 1, water: () => 0 };
  car.put(track, g.x, g.y, g.yaw); car.fit("MEDIUM", 92); rig.jump(car);
  let jump = 0, top = 0, sum = 0, n = 0, bad = 0;
  const s = rig.state, was = { heave: 0, turn: 0 };
  for (let t = 0; t < 60; t += TICK) {
    car.tick(d.drive(car), HELP, track, air); rig.take(car); rig.draw(car, 1);
    if (t > 1) {
      jump = Math.max(jump, Math.abs(s.heave - was.heave));
      const rolled = s.whirl![0] * TICK;
      if (Math.abs(step(s.turn![0], was.turn + rolled)) > 1e-3) bad++;
      if (car.speed > 70) { sum += Math.abs(s.heave - was.heave); n++; }
    }
    top = Math.max(top, car.speed * 3.6); was.heave = s.heave; was.turn = s.turn![0];
  }
  console.log(`  top ${top.toFixed(0)} km/h, body at most ${(jump * 1000).toFixed(1)} mm from picture to picture, ${((sum / n) * 1000).toFixed(2)} mm on average above 250 km/h`);
  assert.ok(jump < 0.012 && bad === 0 && sum / n > 5e-5);
});

test("10 pictures between two ticks lie between them", () => {
  const { car, rig, run, s } = stand(50);
  run(0.5, { throttle: 1 });
  rig.draw(car, 0); const a = [...s.turn!], x = s.px;
  rig.draw(car, 1); const b = [...s.turn!], y = s.px;
  rig.draw(car, 0.5);
  s.turn!.forEach((q, i) => assert.ok(Math.abs(step(q, a[i]) - step(b[i], a[i]) / 2) < 1e-3 || Math.abs(step(b[i], a[i])) > 1.5));
  assert.ok(Math.abs(s.px - (x + y) / 2) < 1e-6);
});

test("a wheel without load hangs from the car", () => {
  const { car, rig, s } = stand();
  car.z += 0.1; rig.take(car); rig.draw(car, 1);
  assert.ok(s.lift!.every((l) => l > 0.05) && s.press!.every((p) => p === 0));
});
