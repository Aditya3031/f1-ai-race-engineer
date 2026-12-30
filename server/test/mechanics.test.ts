/** Everything that works on the car, one thing at a time: each has to do what it does on a real car. */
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

const road = (z: (x: number, y: number) => number) => ({ probe: (x: number, y: number, t: Touch) => Object.assign(t, { z: z(x, y), gx: 0, gy: 0, kind: ROAD, beyond: -5, lat: 0, i: 0, p: -1, s: 0 }) }) as unknown as Track;

test("the wheels move on their own: standing still the car weighs what it weighs, and over a bump the wheel jumps while the body hardly stirs", () => {
  const c = drive(made(0), {}, 3), sum = c.load.reduce((a, b) => a + b);
  assert.ok(Math.abs(sum / (c.mass * 9.81) - 1) < 0.01, `${sum / (c.mass * 9.81)}`);
  assert.ok(c.sag.every((q) => q > 0.002 && q < 0.008), "the tyres are pressed flat a few millimetres");
  const b = drive(made(50), { throttle: 0.3 }, 1), from = b.x + 6, bump = road((x) => (x > from && x < from + 1 ? 0.02 : 0)); let wheel = 0, body = 0, air = 0; const z0 = b.z;
  for (let i = 0; i < 60; i++) { b.tick({ ...idle(), throttle: 0.3 }, ASSISTS.easy, bump, calm); wheel = Math.max(wheel, Math.abs(b.hop[0])); body = Math.max(body, Math.abs(b.z - z0)); if (b.load[0] === 0) air++; }
  assert.ok(wheel > 0.3 && body < 0.02, `wheel ${wheel.toFixed(2)} m/s, body ${(body * 1000).toFixed(1)} mm`);
  assert.ok(air > 0 && air < 20, `the wheel leaves the road for ${air} ticks`);
});

test("shaken, the car settles within half a second", () => {
  const c = drive(made(70), { throttle: 0.5 }, 2), z = c.z; c.vz -= 0.4; let late = 0;
  for (let i = 0; i < 60; i++) { drive(c, { throttle: 0.5 }, 1 / 60); if (i > 30) late = Math.max(late, Math.abs(c.z - z)); }
  assert.ok(late < 0.0015, `${(late * 1000).toFixed(2)} mm`);
});

test("a tyre needs a stretch of road to build up its side force", () => {
  const force = (ticks: number) => { const c = made(5); for (let i = 0; i < ticks; i++) { c.vy = 0.1; c.tick(idle(), ASSISTS.hard, flat, calm); } return Math.abs(c.fy[0]) / c.load[0]; };
  assert.ok(force(1) > 0 && force(5) > force(1) * 1.3, `${force(1).toFixed(3)} ${force(5).toFixed(3)}`);
});

test("camber and cornering heat one shoulder more than the other, too much air the middle", () => {
  const c = drive(made(55), { steer: 0.7, throttle: 0.5 }, 6);
  assert.ok(Math.abs(c.skew[1] - c.skew[0]) > 1, `${[...c.skew].map((q) => q.toFixed(1))}`);
  const h = made(55); h.core.fill(130); drive(h, { steer: 0.7, throttle: 0.5 }, 2);
  assert.ok(h.crown[1] > 0.2, `${h.crown[1]}`);
});

test("grass leaves dirt on the tyres, and clean road takes it off again", () => {
  const c = made(40), grass = { probe: (x: number, y: number, t: Touch) => Object.assign(flat.probe(x, y, t) ?? t, { kind: 3 }) } as unknown as Track;
  for (let i = 0; i < 60; i++) c.tick({ ...idle(), throttle: 0.4 }, ASSISTS.easy, grass, calm);
  const dirty = c.dirt[0]; drive(c, { throttle: 0.6 }, 12);
  assert.ok(dirty > 0.7 && c.dirt[0] < 0.1, `${dirty.toFixed(2)} ${c.dirt[0].toFixed(2)}`);
});

test("the turbo needs a moment, and a glowing disc warms the tyre around it", () => {
  const c = drive(made(40), {}, 2), low = c.boost; drive(c, { throttle: 1 }, 1 / 60); const first = c.boost; drive(c, { throttle: 1 }, 1);
  assert.ok(low < 0.35 && first < 0.7 && c.boost > 0.97, `${low.toFixed(2)} ${first.toFixed(2)} ${c.boost.toFixed(2)}`);
  const core = (disc: number) => { const t = made(60); for (let i = 0; i < 5400; i++) { t.disc.fill(disc); drive(t, { throttle: 0.4 }, 1 / 60); } return t.core[0]; };
  assert.ok(core(900) > core(300) + 0.7, `${core(900).toFixed(1)} ${core(300).toFixed(1)}`);
});

test("the brakes build up pressure; the electric motor takes work off the rear discs until the battery is full", () => {
  const p = drive(made(80), { brake: 1 }, 1 / 60).pres; assert.ok(p > 0.05 && p < 0.7, `${p}`);
  const disc = (ers: number) => { const c = made(85); c.disc.fill(400); for (let i = 0; i < 90; i++) { c.ers = ers; drive(c, { brake: 1 }, 1 / 60); } return c; };
  const part = disc(1e6), full = disc(4e6);
  assert.ok(full.disc[2] > part.disc[2] + 15, `${full.disc[2].toFixed(0)} ${part.disc[2].toFixed(0)}`);
  assert.ok(Math.abs(full.x - part.x) < 1.5, "and the car stops as well either way");
});

test("a sound gearbox changes up without losing drive, a hurt one leaves a gap", () => {
  const least = (cogs: number) => { const c = drive(made(35), { throttle: 1 }, 0.3); c.cogs = cogs; let low = 99; for (let i = 0; i < 90; i++) { drive(c, { throttle: 1 }, 1 / 60); low = Math.min(low, c.accX); } return low; };
  assert.ok(least(1) > least(0.3) + 2, `${least(1).toFixed(1)} ${least(0.3).toFixed(1)} m/s2`);
});

test("front wing, floor and rear wing each do their own share", () => {
  const c = made(70), whole = c.lift, even = c.balance;
  c.wingL = c.wingR = 0.3; assert.ok(c.lift < whole && c.balance < even - 0.02, "no front wing: understeer"); c.wingL = c.wingR = 1;
  c.tail = 0.2; assert.ok(c.lift < whole && c.balance > even + 0.02, "no rear wing: oversteer"); c.tail = 1;
  c.body = 0.3; assert.ok(c.lift < whole * 0.9 && Math.abs(c.balance - even) < 0.03, "a torn floor: less everywhere"); c.body = 1;
  c.flap = 1; assert.ok(c.drag < made(70).drag * 0.85 && c.balance > even, "DRS");
});

test("thin mountain air: faster on the straight, less grip in the bends, hotter brakes", () => {
  const thin = 0.76, run = (t: number) => drive(made(80), { throttle: 1 }, 12, { ...calm, thin: t }), can = new Limits(), bend = (t: number) => { can.set(drive(made(60), { throttle: 0.6 }, 0.2, { ...calm, thin: t }), 1).at(1, 0); return Math.sqrt(can.corner(0.008, 0)) * 3.6; };
  assert.ok(run(thin).speed > run(1).speed + 3, `${(run(thin).speed * 3.6).toFixed(0)} ${(run(1).speed * 3.6).toFixed(0)}`);
  assert.ok(bend(thin) < bend(1) - 4, `${bend(thin).toFixed(0)} ${bend(1).toFixed(0)}`);
  const stop = (t: number) => { const c = made(80); c.disc.fill(900); return drive(c, { throttle: 0.5 }, 4, { ...calm, thin: t }).disc[0]; };
  assert.ok(stop(thin) > stop(1) + 10);
});
