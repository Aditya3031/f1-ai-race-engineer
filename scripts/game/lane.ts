/**
 * One car that must always leave a car's width free on one side: does it keep to its path?
 *   node server/build.mjs run scripts/game/lane.ts <circuit> [room left] [room right] [goal]
 */
import "./node_fetch";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { Car, TICK } from "@/lib/game/car";
import { Driver, HELP } from "@/lib/game/driver";
import { Track } from "@/lib/game/track";
import { DRY, Weather } from "@/lib/game/weather";

const [key = 7, left = 0, right = 0, goal = 0] = process.argv.slice(2).map(Number);
const file = JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${key}.json.gz`)).arrayBuffer()))) as CircuitFile;
const track = new Track(file), weather = new Weather(DRY, track.facts, track.line.lat), car = new Car(), ai = new Driver(track, { pace: 0.95, error: 0.2, attack: 0.5 }, 5), { line } = track;
car.wingLevel = track.facts.wing;
car.fit("MEDIUM", 88);
car.fuel = 40;
let back = 60;
while (back < 1500 && Math.abs(line.k[track.at(track.wrap(-back))]) < 1 / 260) back += track.step;
back = Math.max(60, back - 14);
const s0 = track.length - back, p = track.place(s0, line.lat[track.at(s0)]);
car.put(track, p.x, p.y, p.yaw, 50);
ai.sit(car);
ai.goal = goal;
let t = 0, sum = 0, n = 0, prog = -back, last = car.mid.s, off = 0;
const bad: string[] = [], rows: string[] = [];
let worst = 0, where = 0;
while (prog < track.length && t < 200) {
  ai.leaveL = left; ai.leaveR = right; ai.goal = goal; ai.pressed = left + right > 0;
  const c = ai.drive(car);
  car.tick(c, HELP, track, weather);
  t += TICK;
  prog += track.gap(last, car.mid.s);
  last = car.mid.s;
  const e = ai.off - ai.where(car).d;
  if (prog > 0) { sum += e * e; n++; if (Math.abs(e) > worst) { worst = Math.abs(e); where = car.mid.s; } if (Math.abs(e) > 0.6) bad.push(car.mid.s.toFixed(0)); if (car.mid.beyond > 0.2) off++; }
  const span = process.env.SPAN?.split("-").map(Number);
  if (span && prog > span[0] && prog < span[1] && Math.round(t / TICK) % (Number(process.env.EVERY) || 6) === 0) rows.push(`${prog.toFixed(0).padStart(5)} v ${car.speed.toFixed(1)} plan ${ai.plan[1].toFixed(1)} | d ${ai.on.d.toFixed(2)} path ${ai.off.toFixed(2)} rate ${ai.rate.toFixed(1)} | steer ${c.steer.toFixed(2)} thr ${c.throttle.toFixed(2)} brk ${c.brake.toFixed(2)} | R line ${(1 / ai.on.k).toFixed(0)} | edge ${Math.min(line.left[ai.on.i] - ai.on.d, line.right[ai.on.i] + ai.on.d).toFixed(2)} acc ${car.accX.toFixed(1)} lat ${car.accY.toFixed(1)}`);
}
console.log(`${key} room ${left}/${right} goal ${goal}: ${t.toFixed(1)} s with run-up, off its path ${Math.sqrt(sum / n).toFixed(2)} m on average, ${worst.toFixed(2)} at most (at ${where.toFixed(0)} m), over the white line ${(off * TICK).toFixed(1)} s, over 0.6 m at ${[...new Set(bad.map((b) => Math.round(+b / 20) * 20))].slice(0, 24).join(" ")}`);
if (rows.length) console.log(rows.join("\n"));
