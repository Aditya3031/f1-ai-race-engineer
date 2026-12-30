/** Wind, tyre pressure, camber, brake wear, the gearbox and rubber on the road: each has to do what it does on a real car. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ASSISTS, Car, idle, Limits, type Climate, type Controls } from "@/lib/game/car";
import { ROAD, type Touch, type Track } from "@/lib/game/track";
import { DRY, Weather } from "@/lib/game/weather";

const flat = { probe: (_x: number, _y: number, t: Touch) => Object.assign(t, { z: 0, gx: 0, gy: 0, kind: ROAD, beyond: -5, lat: 0, i: 0, p: -1, s: 0 }) } as unknown as Track;
const calm: Climate = { air: 24, track: 38, grip: 1, abrasion: 1, water: () => 0 };
const made = (v: number) => { const c = new Car(); c.fit("MEDIUM", 96); c.put(flat, 0, 0, 0, v); return c; };
const drive = (c: Car, o: Partial<Controls>, s: number, air = calm, help = ASSISTS.easy) => { for (let i = 0; i < s * 60; i++) c.tick({ ...idle(), ...o }, help, flat, air); return c; };

test("a headwind slows the car and presses it down, a tailwind does the opposite", () => {
  const [head, none, tail] = [-6, 0, 6].map((windX) => drive(made(80), { throttle: 1, drs: false }, 6, { ...calm, windX, windY: 0 }).speed * 3.6);
  assert.ok(head < none - 4 && tail > none + 4, `${head.toFixed(0)} ${none.toFixed(0)} ${tail.toFixed(0)}`);
  const can = new Limits(), c = made(70), hold = (wx: number) => { c.wx = wx; can.set(c, 1).at(1, 0); return can.hold(4900, 0); };
  assert.ok(hold(-6) > hold(0) * 1.04 && hold(6) < hold(0) * 0.96, "drivers who plan ahead count on it");
});

test("a crosswind pushes the car aside", () => {
  const off = (windY: number) => drive(made(80), { throttle: 0.6 }, 1.5, { ...calm, windX: 0, windY }).y;
  assert.ok(Math.abs(off(0)) < 0.02);
  assert.ok(off(5) * off(-5) < 0 && Math.abs(off(5)) > 0.05, `${off(5).toFixed(2)} ${off(-5).toFixed(2)} m`);
});

test("tyres swell as they warm up and hold most in between", () => {
  const c = made(0), at = (t: number) => { c.core.fill(t); return c.psi(0); };
  assert.ok(at(70) < at(96) && at(96) < at(120));
  assert.ok(at(96) > 24 && at(96) < 26);
  c.flat[0] = 1;
  assert.equal(c.psi(0), 0);
});

test("brakes wear by work, and worn-out brakes stop the car later", () => {
  const stop = (worn: number) => { const c = made(85); c.pad.fill(worn); c.disc.fill(600); drive(c, { brake: 1 }, 2.5); return c; };
  const fresh = stop(0), old = stop(1);
  assert.ok(fresh.pad[0] > 0 && fresh.pad[0] < 0.01, `${fresh.pad[0]}`);
  assert.ok(old.x > fresh.x + 8, `${fresh.x.toFixed(0)} against ${old.x.toFixed(0)} m`);
});

test("a hurt gearbox changes gear slowly; changing down too early hurts it, the automatic never does", () => {
  const time = (cogs: number) => { const c = made(30); c.cogs = cogs; let n = 0; for (let i = 0; i < 240; i++) { drive(c, { throttle: 1 }, 1 / 60); if (c.shift > 0) n++; } return n; };
  assert.ok(time(0.2) > time(1) * 2);
  const c = made(60); let down = 0;
  for (let i = 0; i < 120; i++) { down++; drive(c, { down: down & 255, brake: 0.3 }, 1 / 60, calm, ASSISTS.hard); }
  assert.ok(c.cogs < 1, "by hand");
  const a = drive(made(80), { brake: 1 }, 2);
  assert.equal(a.cogs, 1);
});

test("cars lay rubber on a dry line, rain washes it off, and it is no help in the wet", () => {
  const facts = { air: 24, track: 38, grip: 1, abrasion: 1 } as ConstructorParameters<typeof Weather>[1], w = new Weather(DRY, facts, new Float32Array(4));
  for (let i = 0; i < 1200; i++) w.step(1, 8);
  assert.ok(w.rubber > 0.9 && w.dust(0, 0, 0) > 1.01 && w.dust(0, 5, 0) < 0.96 && w.dust(0, 0, 0.3) < 1);
  const r = new Weather({ sky: "overcast", wet: 0.5, showers: [{ t: 0, rain: 0.9 }] }, facts, new Float32Array(4));
  r.rubber = 0.9;
  for (let i = 0; i < 600; i++) r.step(1, 8);
  assert.ok(r.rubber < 0.1);
});
