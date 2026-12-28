/** How much a race costs the server: node build.mjs run server/test/crowd.ts <people in one race> <races for two beside it> [seconds] */
import path from "node:path";
import { start } from "../src/start";
import { trackOf } from "../src/tracks";
import { slowLine } from "./lag";
import { Robot, until, wait } from "./player";

const [many = 20, pairs = 4, secs = 20] = process.argv.slice(2).map(Number), circuits = path.join(process.cwd(), "frontend/public/replay/circuits"), track = (k: number) => trackOf(circuits, k);
const s = await start({ port: 0, circuits, data: null, key: "x", origins: null, each: 200, links: 300 }), line = slowLine(s.port, 30, 12), to = `ws://127.0.0.1:${line.port}`;
const crowd = Array.from({ length: many }, (_, i) => new Robot(to, `P${i + 1}`, track)), duos = Array.from({ length: pairs * 2 }, (_, i) => new Robot(to, `D${i + 1}`, track)), all = [...crowd, ...duos];
await until("everybody in", () => all.every((r) => r.on.line === "on"), 15000);
if (many) {
  crowd[0].on.ask({ k: "create", kind: "open", open: true, options: { circuit: 63, mode: "race", laps: 5, rivals: 20 - many } });
  await until("room", () => crowd[0].on.room);
  for (const r of crowd.slice(1)) r.on.ask({ k: "join", code: crowd[0].on.room!.code });
  await until("all in one lobby", () => crowd[0].on.room!.people.length === many);
}
for (let i = 0; i < pairs; i++) { const [a, b] = duos.slice(2 * i, 2 * i + 2); a.on.ask({ k: "create", kind: "duo", open: false, options: { circuit: [63, 7, 14][i % 3], mode: "race", laps: 5, rivals: 18 } }); await until("room", () => a.on.room); b.on.ask({ k: "join", code: a.on.room!.code }); await until("pair", () => b.on.room); }
for (const r of all) r.on.ask({ k: "ready", on: true });
await until("all racing", () => all.every((r) => r.race?.ready && r.race.session.phase === "run"), 40000);
const rooms = [...s.rooms.values()];
await wait(2000);
const from = rooms.map((r) => ({ busy: r.busy, ticks: r.ticks })), bytes = all.map((r) => [r.on.got, r.on.sent]), t0 = performance.now();
for (const r of all) r.misses.length = 0;
await wait(secs * 1000);
const dt = performance.now() - t0, at = (l: number[], p: number) => [...l].sort((a, b) => a - b)[Math.floor((l.length - 1) * p)];
rooms.forEach((r, i) => console.log(`race with ${r.people.length} people and ${r.session!.entries.length} cars: ${((r.busy - from[i].busy) / dt * 100).toFixed(1)}% of one core, ${((r.busy - from[i].busy) / (r.ticks - from[i].ticks)).toFixed(3)} ms a tick, ${((r.ticks - from[i].ticks) / dt * 1000).toFixed(1)} ticks a second`));
const down = all.map((r, i) => (r.on.got - bytes[i][0]) / dt), up = all.map((r, i) => (r.on.sent - bytes[i][1]) / dt), miss = all.flatMap((r) => r.misses);
console.log(`one player gets ${(at(down, 0.5)).toFixed(1)} KB/s and sends ${(at(up, 0.5)).toFixed(1)}; all together the server sends ${(down.reduce((a, b) => a + b, 0) / 1000).toFixed(2)} MB/s`);
console.log(`own car against the server's word: half within ${(at(miss, 0.5) * 100).toFixed(1)} cm, 99 of 100 within ${(at(miss, 0.99) * 100).toFixed(0)} cm, worst ${(at(miss, 1) * 100).toFixed(0)} cm; at the wheel ${all.filter((r) => r.race!.driving).length} of ${all.length}; contacts are the server's to judge`);
for (const r of all) r.close();
await line.close(); await s.close();
process.exit(0);
