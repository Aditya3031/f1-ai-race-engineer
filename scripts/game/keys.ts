/**
 * How hard is the car to drive with four keys? A stand-in for a person: it sees the road a
 * moment late, looks where the car will be in a while, and can only press or release.
 *   node server/build.mjs run scripts/game/keys.ts <circuit> [lean] [slow] [old]
 */
import "./node_fetch";
import { ASSISTS, Car, TICK } from "@/lib/game/car";
import { bend, Hands } from "@/lib/game/hands";
import { loadTrack } from "@/lib/game/load";
import { Session } from "@/lib/game/session";
import { DRY } from "@/lib/game/weather";
import { curve } from "@/lib/game/tyres";
import type { LinePoint } from "@/lib/replay/circuit";

const [key = "63", lean = "0", slow = "0", old = ""] = process.argv.slice(2);
const track = await loadTrack(Number(key)), c = track.c.centre, LATE = 11;

function lap(pace: number, T: number) {
  const s = new Session(track, { circuit: Number(key), mode: "trial", laps: 1, minutes: 0, seats: [{ racer: 1, human: true, assists: { ...ASSISTS[(process.env.LEVEL ?? "easy") as "easy"], lean: Number(lean), slow: Number(slow), ...JSON.parse(process.env.A ?? "{}") } }], weather: process.env.WIND ? { ...DRY, wind: { to: 0.7, v: Number(process.env.WIND) } } : DRY, level: 1, damage: 1, wear: 1, burn: 1, seed: 1 });
  const e = s.entries[0], car = e.car, hands = Object.assign(new Hands(), { quick: Number(process.env.QUICK ?? 1) }), seen: number[][] = [], P: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
  const where: string[] = [];
  const hist: string[] = [];
  let shown = false;
  let was = false, left = false, right = false, gas = true, brake = false, presses = 0, sq = 0, n = 0, wide = 0, worst = 0, since = 9, resets = 0, hits = 0, time = 0, so = 0, t = 0;
  while (t < 220 && !e.last) {
    t += TICK;
    since += TICK;
    seen.push([car.px, car.py, Math.atan2(car.vy, car.vx), car.yr, car.speed]);
    if (seen.length > LATE) {
      const [x, y, dir, yr, v] = seen.shift()!, tt = T + LATE * TICK, a = dir + yr * tt * 0.5, X = x + Math.cos(a) * v * tt, Y = y + Math.sin(a) * v * tt;
      c.project(X, Y, P, car.mid.i, 160);
      const err = track.line.lat[P.i] - P.lat, th = 0.45 + 0.004 * v;
      if (since > 0.075) {
        const l = left ? err > th * 0.35 : err > th, r = right ? err < -th * 0.35 : err < -th;
        if (l !== left || r !== right) { if ((l && !left) || (r && !right)) presses++; left = l; right = r; since = 0; }
      }
      const want = s.ideal.v[track.at(car.mid.s + v * 0.2)] * pace, soon = s.ideal.v[track.at(car.mid.s + v * 0.42)] * pace;
      brake = v > want * (brake ? 0.99 : 1.02) || v > soon * 1.09;
      gas = !brake && v < want;
    }
    if (old) {
      const calm = Math.min(1, car.speed / 80), w = (left ? 1 : 0) - (right ? 1 : 0), by = (w !== 0 && w * so >= 0 ? 4.6 - 2.1 * calm : 8.5 - 2 * calm) * TICK;
      so = so < w ? Math.min(w, so + by) : Math.max(w, so - by);
      e.ctl.steer = Math.sign(so) * Math.min(1, curve(Math.abs(so)));
      hands.step(TICK, car.speed, { left: false, right: false, gas, brake });
    } else { hands.step(TICK, car.speed, { left, right, gas, brake }, false, process.env.PLAIN ? 0 : bend(track, car)); e.ctl.steer = hands.steer; }
    e.ctl.throttle = hands.gas;
    e.ctl.brake = hands.stop;
    s.step();
    for (const k of s.notes.splice(0)) if (k.kind === "reset") resets++;
    if (car.hit > 2) hits++;
    if (Math.abs(Math.cos(car.yaw) * c.tx[car.mid.i] + Math.sin(car.yaw) * c.ty[car.mid.i]) < 0.3 && car.speed < 4) { s.rescue(e); resets++; }
    const off = car.mid.lat - track.line.lat[car.mid.i];
    sq += off * off; n++;
    worst = Math.max(worst, Math.abs(off));
    const out = car.on.every((w) => w.beyond > 0);
    if (out) wide += TICK;
    if (out && !was) where.push(`${Math.round(car.mid.s)}m@${Math.round(car.speed * 3.6)}(ideal ${Math.round(s.ideal.v[track.at(car.mid.s)] * 3.6)})${off > 0 ? "L" : "R"}`);
    was = out;
    if (process.env.TRACE) { hist.push(`${t.toFixed(2)} s${car.mid.s.toFixed(0)} v${(car.speed * 3.6).toFixed(0)}/${(s.ideal.v[track.at(car.mid.s)] * 3.6).toFixed(0)} off ${off.toFixed(1)} key ${left ? "L" : right ? "R" : "-"}${gas ? "g" : ""}${brake ? "b" : ""} hand ${hands.steer.toFixed(2)} fed ${e.fed.steer.toFixed(2)} need ${bend(track, car).toFixed(2)} wheel ${car.steer.toFixed(3)} slipF ${car.slip[0].toFixed(2)} slipR ${car.slip[2].toFixed(2)} yr ${car.yr.toFixed(2)} ay ${car.accY.toFixed(0)} beta ${Math.atan2(car.v, car.u).toFixed(3)}`); if (out && !shown && t > 14) { shown = true; console.log(hist.slice(-240).filter((_, i) => i % 8 === 0).join("\n")); } }
  }
  time = e.last?.time ?? NaN;
  if (process.env.TYRES) console.log(`  flat ${[...car.spot].map((v) => (v * 100).toFixed(0))} %, graining ${[...car.rash].map((v) => (v * 100).toFixed(0))} %, wear ${[...car.wear].map((v) => (v * 100).toFixed(0))} %, discs ${[...car.disc].map((v) => v.toFixed(0))}`);
  return { T, time, rms: Math.sqrt(sq / n), worst, wide, resets, hits, rate: presses / t, where };
}
for (const pace of (process.env.PACE ?? "0.8,0.88,0.95").split(",").map(Number)) {
  // a person settles on whatever distance to look ahead suits the car best
  const all = (process.env.T ?? "0.35,0.5,0.65").split(",").map(Number).map((T) => lap(pace, T)), score = (r: (typeof all)[number]) => r.wide * 3 + r.rms + r.resets * 10 + (Number.isFinite(r.time) ? 0 : 50), b = all.sort((p, q) => score(p) - score(q))[0];
  console.log(`${key} pace ${pace}: lap ${b.time.toFixed(1)}  off the line ${b.rms.toFixed(2)} m (most ${b.worst.toFixed(1)})  beyond the white line ${b.wide.toFixed(1)} s  put back ${b.resets}  walls ${b.hits}  presses a second ${b.rate.toFixed(1)}  looks ${b.T} s ahead${process.env.WHERE ? "\n    " + b.where.join("  ") : ""}`);
}
void Car;
