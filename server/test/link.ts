/** Two people race on a server that already runs, through its real address: node build.mjs run test/link.ts wss://.../play */
import path from "node:path";
import { trackOf } from "../src/tracks";
import { Robot, until, wait } from "./player";

const to = process.argv.at(-1)!, circuits = path.join(process.cwd(), "frontend/public/replay/circuits"), track = (k: number) => trackOf(circuits, k);
const mid = (l: number[], p = 0.5) => [...l].sort((x, y) => x - y)[Math.floor(l.length * p)] ?? NaN;
const a = new Robot(to, "Ada", track), b = new Robot(to, "Ben", track);
await until("welcome", () => a.on.line === "on" && b.on.line === "on", 15000);
a.on.ask({ k: "create", kind: "duo", open: false, options: { circuit: 63, mode: "race", laps: 3, rivals: 18, driver: 4, grid: 3 } } as never);
await until("room", () => a.on.room, 8000);
b.on.ask({ k: "join", code: a.on.room!.code });
await until("both in", () => a.on.room?.people.length === 2 && b.on.room?.people.length === 2, 8000);
a.on.ask({ k: "ready", on: true }); b.on.ask({ k: "ready", on: true });
await until("race", () => a.race?.ready && b.race?.ready, 20000);
await wait(35000);
for (const [n, r] of [["Ada", a], ["Ben", b]] as const)
  console.log(`${n}: ping ${r.on.ping.toFixed(0)} ms, own car off by ${(mid(r.misses) * 100).toFixed(1)} cm, worst hundredth ${(mid(r.misses, 0.99) * 100).toFixed(0)} cm, ${r.misses.length} updates, driven ${r.race!.session.entries[r.race!.me].prog.toFixed(0)} m, line ${r.on.line}`);
a.close(); b.close();
await wait(500);
process.exit(0);
