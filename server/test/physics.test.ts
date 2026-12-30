/** The car against the figures of a real one. */
import "../../scripts/game/node_fetch";
import assert from "node:assert/strict";
import { test } from "node:test";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { Car, idle, TICK, type Assists } from "@/lib/game/car";
import { Driver, HELP } from "@/lib/game/driver";
import { Ticker } from "@/lib/game/loop";
import { thinAt } from "@/lib/game/weather";
import { Track } from "@/lib/game/track";
import type { Compound } from "@/lib/game/tyres";

const made = new Map<number, Promise<Track>>();
const load = (key: number) => {
  let t = made.get(key);
  if (!t) made.set(key, (t = (async () => new Track(JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${key}.json.gz`)).arrayBuffer()))) as CircuitFile))()));
  return t;
};
const calm = (t: Track, water = 0) => ({ thin: thinAt(t.c.file.altitude_m), air: t.facts.air, track: t.facts.track, grip: t.facts.grip, abrasion: t.facts.abrasion, water: () => water });

function drive(track: Track, laps: number, o: { tyre?: Compound; fuel?: number; pace?: number; water?: number; wear?: number } = {}) {
  const car = new Car(), d = new Driver(track, { pace: o.pace ?? 0.97, error: 0, attack: 0 }, 5), g = track.gridSlot(0), air = calm(track, o.water);
  car.put(track, g.x, g.y, g.yaw);
  car.fit(o.tyre ?? "SOFT", 90);
  car.fuel = o.fuel ?? 12;
  car.wingLevel = track.facts.wing;
  car.pace = o.wear ?? 1;
  const times: number[] = [];
  let was = car.mid.s, start = 0, off = 0, hits = 0, top = 0;
  for (let t = 0; times.length < laps + 1 && t < 200 * (laps + 1); t += TICK) {
    car.tick(d.drive(car), HELP, track, air, true);
    if (was > track.length * 0.9 && car.mid.s < track.length * 0.1) { times.push(t - start); start = t; }
    was = car.mid.s;
    top = Math.max(top, car.speed * 3.6);
    if (car.on.every((w) => w.beyond > 0)) off++;
    if (car.hit > 1) hits++;
  }
  return { car, times: times.slice(1), off, hits, top };
}

test("a driven lap takes about as long as a real qualifying lap without DRS", async () => {
  // poles: Sakhir 89.8 s (2025), Spa 100.6 s (2025), Interlagos 69.5 s (2025), all with DRS
  for (const [key, lo, hi] of [[63, 89.5, 92.5], [7, 101, 106], [14, 69, 72]]) {
    const r = drive(await load(key), 1);
    console.log(`  ${key}: ${r.times[0].toFixed(2)} s, top ${r.top.toFixed(0)} km/h, off the road ${r.off} ticks, walls ${r.hits}`);
    assert.ok(r.times[0] > lo && r.times[0] < hi, `lap ${r.times[0]}`);
    assert.equal(r.off, 0);
    assert.equal(r.hits, 0);
  }
});

test("standing start and braking", async () => {
  const track = await load(63), car = new Car(), g = track.gridSlot(0), help: Assists = { ...HELP }, c = idle();
  car.put(track, g.x, g.y, g.yaw); car.fit("SOFT", 95); car.fuel = 20; car.wingLevel = 0.6;
  c.throttle = 1;
  let t = 0, t100 = 0, t200 = 0;
  while (car.speed * 3.6 < 200 && t < 20) { car.tick(c, help, track, calm(track)); t += TICK; if (!t100 && car.speed * 3.6 >= 100) t100 = t; }
  t200 = t;
  c.throttle = 0; c.brake = 1;
  const x = car.x, y = car.y;
  let peak = 0;
  while (car.speed > 0.3 && t < 40) { car.tick(c, help, track, calm(track)); t += TICK; peak = Math.max(peak, -car.accX); }
  const d = Math.hypot(car.x - x, car.y - y);
  console.log(`  0-100 ${t100.toFixed(2)} s, 0-200 ${t200.toFixed(2)} s, 200-0 in ${d.toFixed(1)} m, peak ${(peak / 9.81).toFixed(1)} g`);
  assert.ok(t100 > 2 && t100 < 3.1);
  assert.ok(t200 > 4.2 && t200 < 5.9);
  assert.ok(d > 45 && d < 80);
});

test("tyres: soft is quicker, hard lasts longer, fuel costs time", async () => {
  const track = await load(63), soft = drive(track, 3), hard = drive(track, 3, { tyre: "HARD" }), full = drive(track, 2, { fuel: 100 });
  console.log(`  soft ${soft.times.map((t) => t.toFixed(2))} wear ${(soft.car.wear[2] * 100).toFixed(1)}%  hard ${hard.times.map((t) => t.toFixed(2))} wear ${(hard.car.wear[2] * 100).toFixed(1)}%  full tank ${full.times.map((t) => t.toFixed(2))}`);
  assert.ok(Math.min(...soft.times) < Math.min(...hard.times));
  assert.ok(soft.car.wear[2] > hard.car.wear[2] * 1.5);
  const per10 = (Math.min(...full.times) - Math.min(...soft.times)) / 8.8;
  console.log(`  10 kg of fuel cost ${per10.toFixed(2)} s a lap`);
  assert.ok(per10 > 0.15 && per10 < 0.45);
});

test("rain: slicks lose to intermediates, intermediates to full wets when it pours", async () => {
  const track = await load(14), out: Record<string, number> = {};
  for (const [name, tyre, water] of [["slick damp", "SOFT", 0.2], ["inter damp", "INTERMEDIATE", 0.2], ["inter flood", "INTERMEDIATE", 0.8], ["wet flood", "WET", 0.8], ["inter dry", "INTERMEDIATE", 0]] as const) out[name] = drive(track, 1, { tyre, water, pace: 0.94 }).times[0] ?? 999;
  console.log("  " + Object.entries(out).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(", "));
  assert.ok(out["inter damp"] < out["slick damp"]);
  assert.ok(out["wet flood"] < out["inter flood"]);
  assert.ok(out["inter dry"] > 73);
});

test("saving and loading the car gives the same drive", async () => {
  const track = await load(7), air = calm(track), a = new Car(), b = new Car(), g = track.gridSlot(0), d = new Driver(track, { pace: 0.95, error: 0, attack: 0 }, 5);
  for (const c of [a, b]) { c.put(track, g.x, g.y, g.yaw); c.fit("MEDIUM", 90); c.wingLevel = track.facts.wing; }
  for (let i = 0; i < 900; i++) a.tick(d.drive(a), HELP, track, air);
  b.load_(a.save());
  for (let i = 0; i < 4; i++) { b.on[i].i = b.mid.i = -1; }
  for (let i = 0; i < 300; i++) { const c = d.drive(a); a.tick(c, HELP, track, air); b.tick(c, HELP, track, air); }
  const gap = Math.hypot(a.x - b.x, a.y - b.y);
  console.log(`  after 5 s: ${(gap * 1000).toFixed(3)} mm apart at ${(a.speed * 3.6).toFixed(0)} km/h`);
  assert.ok(gap < 0.05);
});

test("the same drive at any frame rate", async () => {
  const track = await load(63), air = calm(track), out: number[][] = [];
  for (const fps of [20, 37, 60, 144, 240]) {
    const car = new Car(), d = new Driver(track, { pace: 0.95, error: 0, attack: 0 }, 5), g = track.gridSlot(0);
    car.put(track, g.x, g.y, g.yaw); car.fit("MEDIUM", 90);
    const loop = new Ticker(() => { if (loop.n <= 1200) car.tick(d.drive(car), HELP, track, air); });
    while (loop.n < 1200) loop.run((1 / fps) * (0.7 + 0.6 * Math.abs(Math.sin(loop.n)))); // uneven frames
    out.push([car.x, car.y, car.speed]);
  }
  for (const o of out) assert.deepEqual(o, out[0]);
  console.log(`  after 20 s at 20, 37, 60, 144 and 240 frames a second: identical, ${(out[0][2] * 3.6).toFixed(0)} km/h`);
});
