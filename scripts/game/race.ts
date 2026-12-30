/**
 * Runs a whole session without a picture and prints what happened.
 *   node server/build.mjs run scripts/game/race.ts <circuit> <laps> [cars] [level] [seed] [rain]
 * LITTER=t:metres:beside:part lays a broken part next to the racing line. STOP=t:car stops an engine. DROP=t:car:metres:beside leaves a car standing there without a wheel. BEND=t:car:wheel:how much bends a suspension (1 breaks it off). WRECK=t:car,t:car breaks a wheel off a car at that time. SHORT=1: tyres and fuel go as in a race of full length. RAIN=t:strength,t:strength plans showers. PITS=1 prints every stop. TROUBLE=1 gives the drivers the breakdowns and mistakes of a real race, 3.5 many more.
 */
import "./node_fetch";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { TICK } from "@/lib/game/car";
import { lose, partShape, WHEEL } from "@/lib/game/damage";
import { Rigid } from "@/lib/game/rigid";
import { Session, type Setup } from "@/lib/game/session";
import { RACERS } from "@/lib/game/teams";
import { spot, touch, Track } from "@/lib/game/track";
import { DRY } from "@/lib/game/weather";

const [key = 63, laps = 2, cars = 20, level = 1, seed = 3, rain = 0] = process.argv.slice(2).map(Number);
const file = JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${key}.json.gz`)).arrayBuffer()))) as CircuitFile;
const t0 = performance.now(), track = new Track(file), t1 = performance.now();
const share = process.env.SHORT ? Math.min(6, Math.max(1, track.facts.laps / laps)) : 1;
const setup: Setup = { circuit: key, mode: "race", laps, minutes: 0, seats: (process.env.GRID === "reverse" ? RACERS.slice(0, cars).reverse() : RACERS.slice(0, cars)).map((r) => ({ racer: r.number, human: false })), weather: rain ? { sky: "overcast", showers: [{ t: 0, rain }], wet: rain * 0.6 } : DRY, level, damage: 1, wear: share, burn: share, seed, trouble: Number(process.env.TROUBLE ?? 0) };
if (process.env.RAIN) setup.weather = { sky: "overcast", wet: 0, showers: process.env.RAIN.split(",").map((q) => { const [t, r] = q.split(":").map(Number); return { t, rain: r }; }) };
const s = new Session(track, setup), t2 = performance.now();
const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, "0")}`, code = (i: number) => s.entries[i].racer.code;
// DEBUG=1 prints the last seconds before a knock for both cars, DEBUG=2 the next five knocks, and so on
const debug = Number(process.env.DEBUG ?? 0), told = new Set<number>(), f1 = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : "-").padStart(5);
interface Shot { t: number; s: number[]; v: number[]; a: number[]; off: number[]; path: number[]; goal: number[]; lo: number[]; hi: number[]; ll: number[]; lr: number[]; cap: number[]; plan: number[]; x: number[]; y: number[]; yaw: number[]; edge: number[] }
const tape: Shot[] = [], shoot = (): Shot => { const E = s.entries, g = (q: (e: (typeof E)[0]) => number) => E.map(q); return { t: s.t, s: g((e) => e.car.mid.s), v: g((e) => e.car.speed), a: g((e) => e.car.accX), off: g((e) => e.ai.where(e.car).d), path: g((e) => e.ai.off), goal: g((e) => e.ai.goal), lo: g((e) => e.ai.lo), hi: g((e) => e.ai.hi), ll: g((e) => e.ai.leaveL), lr: g((e) => e.ai.leaveR), cap: g((e) => e.ai.cap), plan: g((e) => e.ai.plan[1]), x: g((e) => e.car.x), y: g((e) => e.car.y), yaw: g((e) => e.car.yaw), edge: g((e) => Math.min(track.c.left[e.car.mid.i] - e.car.mid.lat, track.c.right[e.car.mid.i] + e.car.mid.lat)) }; };
const tell = (i: number, j: number) => {
  console.log(`--- ${code(i)} and ${code(j)}\n  time |     s     v    acc | beside path  goal    lo    hi  room L/R   cap  plan  edge || the other the same | ahead, left`);
  for (const q of [...tape, shoot()]) {
    const one = (k: number) => `${q.s[k].toFixed(0).padStart(5)} ${f1(q.v[k])} ${f1(q.a[k])} | ${f1(q.off[k])} ${f1(q.path[k])} ${f1(q.goal[k])} ${f1(q.lo[k])} ${f1(q.hi[k])} ${f1(q.ll[k])}/${q.lr[k].toFixed(1)} ${f1(q.cap[k])} ${f1(q.plan[k])} ${f1(q.edge[k])}`;
    const dx = q.x[j] - q.x[i], dy = q.y[j] - q.y[i], c = Math.cos(q.yaw[i]), n = Math.sin(q.yaw[i]);
    console.log(`${q.t.toFixed(2)} | ${one(i)} || ${one(j)} | ${f1(dx * c + dy * n)} ${f1(-dx * n + dy * c)}`);
  }
};
/** what the driver had in mind when it ran into something on the road */
const trail: string[][] = s.entries.map(() => []), hits = (i: number) => { for (const l of trail[i].splice(0)) console.log(l); };
const watch = () => { for (const e of s.entries) { const A = e.ai, near = s.loose.map((l) => ({ l, a: track.ahead(A.on.s, l.on.s) })).filter((q) => q.a > -8 && q.a < 190).sort((a, b) => a.a - b.a).slice(0, 2); trail[e.id].push(`      ${s.t.toFixed(2)} ${e.racer.code} v ${f1(e.car.speed)} d ${f1(A.on.d)} path ${f1(A.off)} goal ${f1(A.goal)} lo ${f1(A.lo)} hi ${f1(A.hi)} L/R ${f1(A.leaveL)}/${f1(A.leaveR)} | ${near.map((q) => `${q.l.part} ${q.a.toFixed(0)} m ahead, d ${q.l.on.d.toFixed(1)}, ${q.l.body.speed.toFixed(1)} m/s`).join(" ; ")}`); if (trail[e.id].length > 9) trail[e.id].shift(); } };
const inLane = new Map<number, number>(), lanes: number[] = [], waits: number[] = [];
if (process.env.PITS) for (const e of s.entries) console.log(`  ${e.racer.code}: ${e.plan.map((q) => `${q.tyre} ${q.laps}`).join(", ")}`);
let broke = 0, flats = 0, seen = 0, contacts = 0, resets = 0, last = "", swaps = 0, worst = 0;
const orderNow = () => s.order.map((e) => e.racer.code).join(" ");
const litter = (process.env.LITTER ?? "").split(",").filter(Boolean).map((q) => q.split(":").map(Number));
const stops = (process.env.STOP ?? "").split(",").filter(Boolean).map((q) => q.split(":").map(Number));
const wrecks = (process.env.WRECK ?? "").split(",").filter(Boolean).map((q) => q.split(":").map(Number));
const drops = (process.env.DROP ?? "").split(",").filter(Boolean).map((q) => q.split(":").map(Number));
const bends = (process.env.BEND ?? "").split(",").filter(Boolean).map((q) => q.split(":").map(Number));
// TRACE=LEC:432:437 prints where that car is and what its driver does, ten times a second
const course = (c: { vx: number; vy: number }) => Math.atan2(c.vy, c.vx);
const watched = process.env.TRACE?.split(":");
while (s.phase !== "done" && s.t < laps * 130 + 140) {
  for (const l of litter) if (l[0] > 0 && s.t > l[0]) {
    l[0] = 0;
    const i = Math.floor(track.along(l[1], 0)), b = new Rigid(partShape(l[3]).shape), { line } = track;
    b.x = line.x[i] - line.ty[i] * l[2]; b.y = line.y[i] + line.tx[i] * l[2]; b.z = track.probe(b.x, b.y, touch()).z + 0.4;
    s.loose.push({ id: 900 + s.loose.length, part: l[3], car: 0, body: b, on: { ...spot(), i }, t: s.t });
  }
  for (const w of stops) if (w[0] > 0 && s.t > w[0]) { w[0] = 0; s.entries[w[1]].car.power = 0; }
  for (const w of drops) if (w[0] > 0 && s.t > w[0]) { w[0] = 0; const c = s.entries[w[1]].car, p = track.place(w[2], w[3]); c.put(track, p.x, p.y, p.yaw + 0.9, 0); c.bend[0] = 1; lose(c, WHEEL); }
  for (const w of bends) if (w[0] > 0 && s.t > w[0]) { w[0] = 0; s.entries[w[1]].car.bend[w[2]] = w[3]; }
  for (const w of wrecks) if (w[0] > 0 && s.t > w[0]) { w[0] = 0; lose(s.entries[w[1]].car, WHEEL << (w[2] ?? 0)); }
  const a = performance.now();
  s.step();
  if (process.env.LIMITS) for (const n of s.notes) if (n.kind === "limits" && n.t === s.t) { const e = s.entries[n.car], A = e.ai; console.log(`limits ${e.racer.code} lap ${e.laps + 1} at ${e.car.mid.s.toFixed(0)} m, ${e.car.mid.beyond.toFixed(1)} m out, v ${(e.car.speed * 3.6).toFixed(0)} plan ${(A.speed(0) * 3.6).toFixed(0)} d ${A.on.d.toFixed(1)} path ${A.off.toFixed(1)} goal ${A.goal.toFixed(1)} lo ${A.lo.toFixed(1)} hi ${A.hi.toFixed(1)} leave ${A.leaveL.toFixed(1)} ${A.leaveR.toFixed(1)} down ${e.car.down.toFixed(2)} steer ${A.out.steer.toFixed(2)}`); }
  worst = Math.max(worst, performance.now() - a);
  if (watched && s.t > Number(watched[1]) && s.t < Number(watched[2]) && s.n % 6 === 0) { const e = s.entries.find((q) => q.racer.code === watched[0])!, c = e.car, m = c.mid; console.log(`    ${s.t.toFixed(2)} ${m.s.toFixed(0)} m, middle ${m.lat.toFixed(1)}, ${m.beyond.toFixed(1)} out | v ${c.vx.toFixed(1)} ${c.vy.toFixed(1)} yaw ${c.yr.toFixed(2)} | up ${c.z.toFixed(2)} nose ${(((c.yaw - course(c)) * 57.3) % 360).toFixed(0)} | ${e.pilot ? `lane ${e.pilot.m.toFixed(0)} ${e.pilot.phase}, ${(e.pilot.lat).toFixed(1)} off it, gas ${e.pilot.out.throttle.toFixed(2)} brake ${e.pilot.out.brake.toFixed(2)} wheel ${e.pilot.out.steer.toFixed(2)}, grip ${[0, 1, 2, 3].map((q) => c.grip[q].toFixed(2)).join(" ")}` : "road"}`); }
  if (litter.length && s.n % 15 === 0) watch();
  if (debug && s.n % 9 === 0) { tape.push(shoot()); if (tape.length > 12) tape.shift(); }
  for (const n of s.notes.splice(0)) {
    seen++;
    if (debug && n.kind === "contact" && !told.has(n.car * 100 + n.other!)) { told.add(n.car * 100 + n.other!); if (told.size > (debug - 1) * 5 && told.size <= debug * 5) tell(n.car, n.other!); }
    if (n.kind === "contact") { contacts++; if (contacts < 25) console.log(`  ${s.t.toFixed(1)} contact ${code(n.car)} ${code(n.other!)} ${n.v!.toFixed(1)} m/s at ${s.entries[n.car].car.mid.s.toFixed(0)} m`); }
    else if (n.kind === "reset" && debug && told.size < 99) { told.add(-n.car - 1); const i = n.car, near = s.entries.map((e, k) => ({ k, d: Math.hypot(e.car.x - tape[0].x[i], e.car.y - tape[0].y[i]) })).filter((q) => q.k !== i).sort((a, b) => a.d - b.d)[0]; tell(i, near.k); resets++; console.log(`  ${s.t.toFixed(1)} back on track: ${code(n.car)}`); }
    else if (n.kind === "reset") { resets++; console.log(`  ${s.t.toFixed(1)} back on track: ${code(n.car)} at ${s.entries[n.car].car.mid.s.toFixed(0)} m`); }
    else if (n.kind === "control") { const c = s.control, sc = c.safety; console.log(`  ${s.t.toFixed(1)} ${n.ending ? "virtual safety car is ending" : `flag ${n.flag}`}; first ${c.first?.racer.code} lap ${(c.first?.laps ?? 0) + 1} at ${c.first?.car.mid.s.toFixed(0)} m${sc?.shown ? `, safety car at ${sc.car.mid.s.toFixed(0)} m, ${(sc.car.speed * 3.6).toFixed(0)} km/h` : ""}`); }
    else if (n.kind === "swap") console.log(`  ${s.t.toFixed(1)} ${code(n.car)} has to let ${code(n.other)} by`);
    else if (n.kind === "penalty") console.log(`  ${s.t.toFixed(1)} penalty ${code(n.car)} ${n.seconds} s, ${n.reason}`);
    else if (n.kind === "pit") {
      const e = s.entries[n.car], p = e.pilot;
      if (n.state === "box") waits.push(p!.work);
      if (n.state === "missed" || (process.env.PITS && n.state !== "tyre")) console.log(`  ${s.t.toFixed(1)} pit ${code(n.car)} ${n.state} ${n.tyre} lap ${e.laps + 1}${p ? `, ${p.work.toFixed(1)} s, ${(p.m - p.box).toFixed(2)} m off its marks, ${(Math.abs(p.beside) - 3.2).toFixed(2)} m aside` : ""} wear ${(Math.max(...e.car.wear) * 100).toFixed(0)}%`);
    } else if (n.kind === "lap" && n.overall) console.log(`  ${s.t.toFixed(1)} fastest lap ${code(n.car)} ${fmt(n.lap.time)}`);
    else if (n.kind === "lost") { broke++; if (process.env.PARTS) console.log(`  ${s.t.toFixed(1)} ${code(n.car)} loses ${["left wing", "right wing", "nose", "rear wing", "wheel FL", "wheel FR", "wheel RL", "wheel RR"][Math.log2(n.part)]} at ${s.entries[n.car].car.mid.s.toFixed(0)} m, middle ${s.entries[n.car].car.mid.lat.toFixed(1)}, ${s.entries[n.car].car.mid.beyond.toFixed(1)} out`); if (process.env.LITTER) hits(n.car); }
    else if (n.kind === "burst") { flats++; console.log(`  ${s.t.toFixed(1)} puncture ${code(n.car)}`); }
    else if (n.kind === "out" && s.entries[n.car].dead) { const e = s.entries[n.car], on = e.ai.where(e.car); console.log(`  ${s.t.toFixed(1)} out ${code(n.car)} at ${e.car.mid.s.toFixed(0)} m, ${e.car.mid.beyond.toFixed(1)} m beyond the white line, d ${on.d.toFixed(1)}`); }
    else if (n.kind === "dead" || n.kind === "out") console.log(`  ${s.t.toFixed(1)} ${n.kind} ${code(n.car)}${n.kind === "dead" ? ` ${n.why} at ${s.entries[n.car].car.mid.s.toFixed(0)} m` : ""}`);
    else if (n.kind === "go" || n.kind === "flag" || n.kind === "end") console.log(`  ${s.t.toFixed(1)} ${n.kind}`);
  }
  for (const e of s.entries) { if (e.pilot && !inLane.has(e.id)) inLane.set(e.id, s.t); else if (!e.pilot && inLane.has(e.id)) { lanes.push(s.t - inLane.get(e.id)!); inLane.delete(e.id); } }
  if (process.env.QUEUE && s.n % (60 * Number(process.env.QUEUE)) === 0 && s.control.flag !== "green") {
    const c = s.control, sc = c.safety, from = sc?.onRoad ? sc.car.mid.s : c.first?.car.mid.s ?? 0, run = s.entries.filter((e) => !e.retired && !e.pilot).map((e) => ({ e, back: -track.gap(from, e.car.mid.s) })).sort((a, b) => a.back - b.back);
    console.log(`    ${s.t.toFixed(0)} ${c.flag}${sc?.shown ? ` safety car ${sc.car.mid.s.toFixed(0)} m ${(sc.car.speed * 3.6).toFixed(0)} km/h, led ${sc.led.toFixed(0)}${sc.gone ? "" : ", waiting"}` : ""} | ${run.map(({ e, back }) => `${e.racer.code} ${back.toFixed(0)}/${(e.car.speed * 3.6).toFixed(0)}`).join(" ")}`);
  }
  if (s.n % 60 === 0) { const o = orderNow(); if (last && o !== last) swaps++; last = o; }
}
const t3 = performance.now();
console.log(`track ${(t1 - t0).toFixed(0)} ms, session ${(t2 - t1).toFixed(0)} ms, ${s.n} ticks in ${((t3 - t2) / 1000).toFixed(1)} s = ${((t3 - t2) / s.n).toFixed(2)} ms each (worst ${worst.toFixed(1)}), ${(s.n * TICK).toFixed(0)} s raced`);
console.log(`parts lost ${broke}, punctures ${flats}, out ${s.entries.filter((e) => e.retired).length}, contacts ${contacts}, put back ${resets}, seconds with a change of order ${swaps}, phase ${s.phase}`);
if (lanes.length) console.log(`${lanes.length} stops: ${Math.min(...lanes).toFixed(1)} to ${Math.max(...lanes).toFixed(1)} s in the lane, ${(lanes.reduce((a, b) => a + b, 0) / lanes.length).toFixed(1)} on average; ${Math.min(...waits).toFixed(1)} to ${Math.max(...waits).toFixed(1)} s in the box; reckoned loss ${s.lane!.loss.toFixed(1)} s`);
for (const e of s.order) console.log(`${String(e.pos).padStart(3)} ${e.racer.code} grid ${String(e.id + 1).padStart(2)} laps ${e.laps} best ${e.best ? fmt(e.best.time) : "-"} gap ${e.gap.toFixed(1)} strikes ${e.strikes} wear ${(Math.max(...e.car.wear) * 100).toFixed(0)}% wing ${e.car.wing.toFixed(2)} stops ${e.pitStops} ${e.car.tyre} ${e.car.age} laps${e.penalty ? ` +${e.penalty} s` : ""}`);
