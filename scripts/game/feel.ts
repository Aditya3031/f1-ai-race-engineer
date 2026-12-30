/**
 * How does the car answer? Key down, key up, on an open flat road, and what the car does.
 *   node server/build.mjs run scripts/game/feel.ts [easy|medium|hard]
 * rise: seconds from the key until the car turns with 63 and 90 % of what it settles at; swing: how much
 * it turns beyond that; late: how long after letting go it still turns; tail: largest angle it slides at.
 */
import { ASSISTS, Car, idle, TICK, type Climate } from "@/lib/game/car";
import { Hands } from "@/lib/game/hands";
import { ROAD, type Touch, type Track } from "@/lib/game/track";

const flat = { probe: (_x: number, _y: number, t: Touch) => { Object.assign(t, { z: 0, gx: 0, gy: 0, kind: ROAD, beyond: -5, lat: 0, i: 0, p: -1, s: 0 }); return t; } } as unknown as Track;
const air: Climate = { air: 24, track: 38, grip: 1, abrasion: 1, water: () => 0 };
const level = (process.argv[2] ?? "easy") as "easy" | "medium" | "hard", help = { ...ASSISTS[level], auto: true, lean: 0, slow: 0 };

function made(v: number) {
  const c = new Car();
  c.fit("MEDIUM", 95);
  c.put(flat, 0, 0, 0, v);
  c.fuel = 30;
  return c;
}
/** keeps its speed on its own */
function run(c: Car, h: Hands, v: number, left: boolean, right: boolean, need = 0, gas = -1) {
  h.step(TICK, c.speed, { left, right, gas: false, brake: false }, false, need);
  const k = { ...idle(), steer: h.steer, throttle: gas >= 0 ? gas : Math.max(0, Math.min(1, 0.25 + (v - c.speed) * 0.5)) };
  c.tick(k, help, flat, air);
}
const f = (x: number, d = 2) => x.toFixed(d).padStart(5);
for (const kmh of [90, 150, 220, 290]) {
  const v = kmh / 3.6, c = made(v), h = new Hands(), yr: number[] = [], ay: number[] = [];
  for (let i = 0; i < 60; i++) run(c, h, v, false, false);
  for (let i = 0; i < 90; i++) { run(c, h, v, true, false); yr.push(c.yr); ay.push(c.accY); }
  const end = yr.slice(-20).reduce((a, b) => a + b) / 20, ae = ay.slice(-20).reduce((a, b) => a + b) / 20, t = (q: number) => (yr.findIndex((y) => y >= q * end) + 1) * TICK, ta = (ay.findIndex((y) => y >= 0.9 * ae) + 1) * TICK;
  const over = Math.max(...yr) / end - 1, was = c.yr;
  let late = 0, back = 0, tail = 0;
  for (let i = 0; i < 90; i++) { run(c, h, v, false, false); if (Math.abs(c.yr) > 0.1 * was) late = (i + 1) * TICK; back = Math.min(back, c.yr / was); tail = Math.max(tail, Math.abs(Math.atan2(c.v, c.u))); }
  // a tap: a tenth of a second on the key, and how far aside it has gone a second later
  const d = made(v), hd = new Hands();
  for (let i = 0; i < 60; i++) run(d, hd, v, false, false);
  const y0 = d.y;
  for (let i = 0; i < 6; i++) run(d, hd, v, true, false);
  for (let i = 0; i < 60; i++) run(d, hd, v, false, false);
  // one side to the other
  const e = made(v), he = new Hands();
  let turn = 0;
  for (let i = 0; i < 60; i++) run(e, he, v, false, false);
  for (let i = 0; i < 60; i++) run(e, he, v, true, false);
  for (let i = 0; i < 90 && !turn; i++) { run(e, he, v, false, true); if (e.accY < -0.8 * ae) turn = (i + 1) * TICK; }
  console.log(`${kmh} km/h: rise ${f(t(0.63))} ${f(t(0.9))} s, force ${f(ta)} s, ${f(ae / 9.81, 1)} g, swing ${f(over * 100, 0)} %; let go: late ${f(late)} s, swings back ${f(-back * 100, 0)} %, slides ${f((tail * 180) / Math.PI, 1)} deg; tap moves ${f(d.y - y0)} m and points ${f((d.yaw * 180) / Math.PI, 1)} deg; side to side ${f(turn)} s`);
}
// off the corner: full throttle with the wheel still turned, and hard on the brakes with it turned
for (const [name, gas, brake] of [["full throttle", 1, 0], ["full brakes", 0, 1]] as const) for (const kmh of [90, 180]) {
  const v = kmh / 3.6, c = made(v), h = new Hands();
  for (let i = 0; i < 60; i++) run(c, h, v, false, false);
  for (let i = 0; i < 50; i++) run(c, h, v, true, false);
  let tail = 0, front = 0;
  for (let i = 0; i < 60; i++) { h.step(TICK, c.speed, { left: true, right: false, gas: !!gas, brake: !!brake }); c.tick({ ...idle(), steer: h.steer, throttle: h.gas, brake: h.stop }, help, flat, air); if (c.speed > 8) { tail = Math.max(tail, Math.abs(Math.atan2(c.v, c.u))); front = Math.max(front, c.slip[1]); } }
  console.log(`${name} in the bend at ${kmh}: tail out ${f((tail * 180) / Math.PI, 1)} deg, front slip ${f(front)}, after a second ${f(c.speed * 3.6, 0)} km/h and ${f(c.yr)} rad/s`);
}
// straight line
{
  const c = made(0); let t = 0; const at: string[] = [];
  c.fit("MEDIUM", 95);
  for (const g of [100, 200, 300]) { while (c.speed * 3.6 < g && t < 40) { c.tick({ ...idle(), throttle: 1, ers: 2 }, help, flat, air); t += TICK; } at.push(`${g} in ${t.toFixed(1)} s`); }
  const x = c.x, t0 = t;
  while (c.speed > 1 && t < 60) { c.tick({ ...idle(), brake: 1 }, help, flat, air); t += TICK; }
  console.log(at.join(", ") + `; 300 to 0 in ${(t - t0).toFixed(1)} s and ${(c.x - x).toFixed(0)} m`);
}
