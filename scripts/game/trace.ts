/** Prints what the car and its driver do through one stretch: node server/build.mjs run scripts/game/trace.ts <circuit> <from> <to> [lap] [pace] */
import "./node_fetch";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { Car, TICK } from "@/lib/game/car";
import { walls } from "@/lib/game/collide";
import { Driver, HELP } from "@/lib/game/driver";
import { Track } from "@/lib/game/track";
const [key, a, b, lapWanted = "1", pace = "0.96", every = "6"] = process.argv.slice(2);
const track = new Track(JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${key}.json.gz`)).arrayBuffer()))) as CircuitFile);
const car = new Car(), d = new Driver(track, { pace: Number(pace), error: 0, attack: 0 }, 5), g = track.gridSlot(0);
car.put(track, g.x, g.y, g.yaw); car.fit("SOFT", 90); car.fuel = 12; car.wingLevel = track.facts.wing;
let lap = 0, was = 1e9, n = 0;
for (let t = 0; t < 400; t += TICK) {
  const c = d.drive(car);
  car.tick(c, HELP, track, { air: 25, track: 35, grip: track.facts.grip, abrasion: 1, water: () => 0 });
  walls(car, track);
  const s = car.mid.s, f = (v: number, k = 2) => v.toFixed(k).padStart(6);
  if (was > track.length * 0.9 && s < track.length * 0.1) lap++;
  was = s;
  if (lap === Number(lapWanted) && s > Number(a) && s < Number(b) && n++ % Number(every) === 0)
    console.log(`${s.toFixed(0).padStart(5)} v${f(car.speed * 3.6, 0)} plan${f(d.plan[0] * 3.6, 0)} e${f(track.line.lat[car.mid.i] + d.off - car.mid.lat)} lat${f(car.mid.lat)} thr${f(c.throttle)} brk${f(c.brake)} st${f(c.steer)} d${f(car.steer, 3)} yr${f(car.yr)} vk${f(car.speed * track.line.k[car.mid.i])} ay${f(car.accY, 1)} ax${f(car.accX, 1)} g${car.gear} slip ${[...car.slip].map((v) => v.toFixed(1)).join(" ")} kx ${[...car.slipX].map((v) => v.toFixed(1)).join(" ")} F ${[...car.load].map((v) => (v / 1000).toFixed(1)).join(" ")} kind ${car.on.map((o) => o.kind).join("")}`);
  if (lap > Number(lapWanted)) break;
}
