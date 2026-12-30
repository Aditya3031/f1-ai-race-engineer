/**
 * Drives laps with a computer driver and compares them with the recorded race.
 *   node server/build.mjs run scripts/game/laps.ts <circuit> [laps] [facts.json] [pace]
 */
import "./node_fetch";
import { existsSync, readFileSync } from "node:fs";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { Car, SUB, TICK } from "@/lib/game/car";
import { Driver, HELP } from "@/lib/game/driver";
import { Track } from "@/lib/game/track";
import { thinAt } from "@/lib/game/weather";
import type { Compound } from "@/lib/game/tyres";

const [key, laps = "3", facts, pace = "0.96", tyre = "SOFT", fuel = "12"] = process.argv.slice(2);
const file = JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${key}.json.gz`)).arrayBuffer()))) as CircuitFile;
let t0 = performance.now();
const track = new Track(file);
console.log("built in", Math.round(performance.now() - t0), "ms, walls", track.walls.length / 4, "line", Math.min(...track.line.lat).toFixed(1), Math.max(...track.line.lat).toFixed(1), "kmax", Math.max(...track.line.k.map(Math.abs)).toFixed(3));
const car = new Car(), d = new Driver(track, { pace: Number(pace), error: 0, attack: 0 }, 5);
const g = track.gridSlot(0);
car.put(track, g.x, g.y, g.yaw);
car.fit(tyre as Compound, 90);
car.fuel = Number(fuel);
car.wingLevel = track.facts.wing;
const N = Math.round(track.length / 10), trace = Array(N).fill(0);
let lap = 0, was = car.mid.s, start = 0, top = 0, t = 0, off = 0, hits = 0, maxLat = 0, maxStop = 0, maxE = 0;
const climate = { thin: thinAt(file.altitude_m), air: track.facts.air, track: track.facts.track, grip: track.facts.grip, abrasion: track.facts.abrasion, water: () => 0 };
t0 = performance.now();
let zones: string[] = [];
while (lap <= Number(laps) && t < 1500) {
  car.tick(d.drive(car), HELP, track, climate, true);
  t += TICK;
  const s = car.mid.s;
  if (was > track.length * 0.9 && s < track.length * 0.1) {
    if (lap) console.log(`lap ${lap}: ${(t - start).toFixed(3)}  top ${(top * 3.6).toFixed(0)} km/h  off ${off}  hits ${hits}  side ${(maxLat / 9.81).toFixed(1)}g stop ${(maxStop / 9.81).toFixed(1)}g  path error ${maxE.toFixed(2)} m  surf ${[...car.surf].map((v) => v.toFixed(0))} core ${[...car.core].map((v) => v.toFixed(0))} wear ${[...car.wear].map((v) => (v * 100).toFixed(1))} disc ${[...car.disc].map((v) => v.toFixed(0))} fuel ${car.fuel.toFixed(1)} ers ${(car.ers / 1e6).toFixed(2)}`);
    if (zones.length) console.log("   ", zones.slice(0, 12).join(" "));
    lap++; start = t; top = off = hits = maxLat = maxStop = maxE = 0; zones = [];
    if (lap === 1) car.ers = 4e6;
  }
  was = s;
  top = Math.max(top, car.speed);
  maxLat = Math.max(maxLat, Math.abs(car.accY)); maxStop = Math.max(maxStop, -car.accX);
  const e = Math.abs(car.mid.lat - track.line.lat[car.mid.i] - d.off);
  if (e > maxE) maxE = e;
  if (car.on.every((w) => w.beyond > 0)) { if (!off) zones.push(`off@${Math.round(s)}`); off++; }
  if (car.hit > 1) { hits++; if (hits < 6) zones.push(`hit@${Math.round(s)}:${car.hit.toFixed(0)}`); }
  if (e > 1.5 && zones.length < 12 && Math.round(t * 60) % 20 === 0) zones.push(`e${e.toFixed(1)}@${Math.round(s)}v${Math.round(car.speed * 3.6)}`);
  if (lap === Number(laps)) trace[Math.min(N - 1, Math.floor((s / track.length) * N))] = car.speed * 3.6;
}
console.log("cost per car and second of driving:", ((performance.now() - t0) / t).toFixed(2), "ms");
if (facts && existsSync(facts)) {
  const f = JSON.parse(readFileSync(facts, "utf8")) as { speed: number[]; best: { t: number; code: string } };
  for (let k = 1; k < N; k++) if (!trace[k]) trace[k] = trace[k - 1];
  // corner by corner: the slowest point of each recorded corner against ours
  const rows: string[] = [];
  for (let k = 6; k < f.speed.length - 6; k++) {
    const w = f.speed.slice(k - 6, k + 7);
    if (f.speed[k] === Math.min(...w) && Math.max(...w) - f.speed[k] > 9 && f.speed[k] !== f.speed[k - 1]) rows.push(`${k * 10}m ${f.speed[k]}/${Math.round(Math.min(...trace.slice(Math.max(0, k - 6), k + 7)))}`);
  }
  console.log(`recorded race best ${f.best.t} ${f.best.code}; corners recorded/ours:`, rows.join("  "));
  console.log("recorded top", Math.max(...f.speed), "ours", Math.round(Math.max(...trace)));
  let line = "";
  for (let k = 0; k < N; k += Math.round(N / 60)) line += `${k * 10}:${f.speed[k]}/${Math.round(trace[k])} `;
  console.log(line);
}
void SUB;
