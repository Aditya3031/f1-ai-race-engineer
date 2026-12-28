/** What different crashes do to a car: node server/build.mjs run scripts/game/crash.ts [circuit] */
import { ASSISTS, Car, idle, SUB, TICK, type Climate } from "@/lib/game/car";
import { fault, HANGS, NOSE, REAR, WHEEL, WING_L, WING_R } from "@/lib/game/damage";
import { pair } from "@/lib/game/collide";
import "./node_fetch";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { Track } from "@/lib/game/track";

const track = new Track(JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${process.argv[2] ?? 63}.json.gz`)).arrayBuffer()))) as CircuitFile), W = track.walls;
const air: Climate = { air: 25, track: 35, grip: 1, abrasion: 1, water: () => 0 };
export const partsOf = (l: number) => [[WING_L, "left wing"], [WING_R, "right wing"], [NOSE, "nose"], [REAR, "rear wing"], ...["FL", "FR", "RL", "RR"].map((n, i) => [WHEEL << i, `wheel ${n}${l & (HANGS << i) ? " (hanging)" : ""}`] as [number, string])].filter(([b]) => l & (b as number)).map(([, n]) => n).join(", ") || "-";
const say = (c: Car) => `lost: ${partsOf(c.lost)}; wing ${c.wingL.toFixed(2)}/${c.wingR.toFixed(2)} nose ${c.nose.toFixed(2)} tail ${c.tail.toFixed(2)} body ${c.body.toFixed(2)} engine ${c.power.toFixed(2)} bent ${[...c.bend].map((b) => b.toFixed(2)).join(" ")} -> ${fault(c) ?? "drives on"}`;

// a long straight piece of wall beside tarmac, and which way the road is
const spots: { x: number; y: number; nx: number; ny: number }[] = [];
for (let i = 0; i + 12 < W.length && spots.length < 400; i += 4) {
  const ex = W[i + 2] - W[i], ey = W[i + 3] - W[i + 1], l = Math.hypot(ex, ey), fx = W[i + 6] - W[i + 4], fy = W[i + 7] - W[i + 5], m = Math.hypot(fx, fy);
  if (l < 4 || m < 4 || Math.hypot(W[i + 2] - W[i + 4], W[i + 3] - W[i + 5]) > 0.1 || (ex * fx + ey * fy) / l / m < 0.9998) continue;
  const mx = W[i + 2], my = W[i + 3], k = track.c.centre.nearest(mx, my, 60);
  if (k < 0) continue;
  let nx = -ey / l, ny = ex / l;
  if ((track.c.centre.x[k] - mx) * nx + (track.c.centre.y[k] - my) * ny < 0) { nx = -nx; ny = -ny; }
  if (Math.hypot(track.c.centre.x[k] - mx, track.c.centre.y[k] - my) < 22) spots.push({ x: mx, y: my, nx, ny });
}
const at = spots[Math.floor(spots.length * 0.4)];
console.log(`${track.facts.name}: ${spots.length} places, using one at ${at.x.toFixed(0)}, ${at.y.toFixed(0)}`);

/** speed km/h, angle between the car's path and the wall, slide: how far the nose points away from the path, degrees */
function hit(kmh: number, angle: number, slide = 0) {
  const c = new Car(), v = kmh / 3.6, a = (angle * Math.PI) / 180, wall = Math.atan2(-at.nx, at.ny), dir = wall + (Math.cos(wall - a) * at.nx + Math.sin(wall - a) * at.ny < 0 ? -a : a), yaw = dir + (slide * Math.PI) / 180, ctl = { ...idle(), brake: 0.4 };
  c.fuel = 40;
  c.fit("MEDIUM", 90);
  const back = 9;
  c.put(track, at.x - Math.cos(dir) * back + at.nx * 1.2, at.y - Math.sin(dir) * back + at.ny * 1.2, yaw, 0.01);
  c.vx = Math.cos(dir) * v; c.vy = Math.sin(dir) * v;
  let hard = 0, high = 0, thrown = 0, turns = 0, first = 0, t = 0, worst = 1;
  for (; t < 9; t += TICK) {
    c.tick(ctl, ASSISTS.hard, track, air, true);
    if (!first && c.hit > 1) first = t;
    hard = Math.max(hard, c.hit);
    if (c.thrown) { thrown += TICK; high = Math.max(high, c.thrown.z - c.mid.z - 0.3); worst = Math.min(worst, c.upright); }
    turns += Math.abs(c.yr) * TICK;
    if (!Number.isFinite(c.x)) { console.log("NOT A NUMBER"); break; }
    if (c.speed < 0.2 && t > 2) break;
  }
  console.log(`${String(kmh).padStart(3)} km/h at ${String(angle).padStart(2)} deg${slide ? `, sideways ${slide}` : ""}: into it at ${(hard * 3.6).toFixed(0)} km/h; in the air ${thrown.toFixed(1)} s, up to ${high.toFixed(1)} m, ${worst < 0 ? "rolled over" : worst < 0.7 ? "on its side" : "upright"}, ends ${c.upright > 0.8 ? "on its wheels" : c.upright < -0.5 ? "on its back" : "on its side"} after ${t.toFixed(1)} s\n      ${say(c)}`);
}
for (const [v, a, s] of [[60, 8], [120, 8], [220, 6], [290, 8], [90, 25], [160, 25], [230, 25], [60, 90], [110, 90], [180, 90], [200, 30, 90], [240, 20, 180], [260, 35, 45]]) hit(v, a, s);

console.log("\ntwo cars: the one behind is faster");
for (const [dv, beside] of [[10, 0], [25, 0], [50, 0], [20, 1.75], [45, 1.75], [70, 1.8], [100, 1.7]]) {
  const [a, b] = [new Car(), new Car()], p = track.place(track.wrap(-300), 0), v = 60;
  a.put(track, p.x, p.y, p.yaw, v + dv / 3.6);
  b.put(track, p.x + Math.cos(p.yaw) * 7 - Math.sin(p.yaw) * beside, p.y + Math.sin(p.yaw) * 7 + Math.cos(p.yaw) * beside, p.yaw, v);
  let hard = 0, high = 0, over = 1;
  for (let t = 0; t < 5; t += TICK) { for (const c of [a, b]) c.tick({ ...idle(), brake: t > 0.8 ? 0.4 : 0, throttle: 0 }, ASSISTS.hard, track, air, true); hard = Math.max(hard, pair(a, b)); for (const c of [a, b]) if (c.thrown) { high = Math.max(high, c.thrown.z - c.mid.z - 0.3); over = Math.min(over, c.upright); } }
  console.log(`${dv} km/h faster, ${beside} m beside: touch ${(hard * 3.6).toFixed(0)} km/h, up to ${high.toFixed(1)} m, ${over < 0 ? "rolled over" : over < 0.7 ? "on its side" : "upright"}\n      behind ${say(a)}\n      ahead  ${say(b)}`);
}
void SUB;
