/** Two people on a real server, each through a slow and uneven line. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { start } from "../src/start";
import { trackOf } from "../src/tracks";
import { slowLine } from "./lag";
import { Robot, until, wait } from "./player";

const circuits = path.join(process.cwd(), "frontend/public/replay/circuits"), track = (k: number) => trackOf(circuits, k);
let s: Awaited<ReturnType<typeof start>>;
before(async () => { s = await start({ port: 0, circuits, data: null, key: "test", origins: null, each: 100 }); });
after(async () => { await s.close(); });
const at = (l: number[], p: number) => [...l].sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * p))] ?? NaN;

async function pair(delay: number, jitter: number, options = {}) {
  const line = [slowLine(s.port, delay, jitter), slowLine(s.port, delay, jitter)], a = new Robot(`ws://127.0.0.1:${line[0].port}`, "Ada", track), b = new Robot(`ws://127.0.0.1:${line[1].port}`, "Ben", track);
  await until("welcome", () => a.on.line === "on" && b.on.line === "on");
  a.on.ask({ k: "create", kind: "duo", open: false, options: { circuit: 63, mode: "race", laps: 3, rivals: 6, driver: 4, grid: 3, ...options } });
  await until("room", () => a.on.room);
  b.on.ask({ k: "join", code: a.on.room!.code });
  await until("both in", () => a.on.room?.people.length === 2 && b.on.room?.people.length === 2);
  const room = s.rooms.get(a.on.room!.code)!;
  return {
    line, a, b, room,
    async go() {
      a.on.ask({ k: "ready", on: true });
      b.on.ask({ k: "ready", on: true });
      await until("race", () => a.race?.ready && b.race?.ready, 15000);
      await until("green", () => room.session!.phase === "run", 14000);
      return room.session!;
    },
    async end() { a.close(); b.close(); for (const l of line) await l.close(); },
  };
}

describe("online", { concurrency: 6 }, () => {
  for (const [name, delay, jitter] of [["near", 5, 3], ["ordinary", 35, 15], ["far", 90, 30]] as const) test(`two people race together, ${name} (${delay * 2} ms and more)`, async () => {
    const p = await pair(delay, jitter), { a, b, room } = p;
    try {
      assert.deepEqual(room.people.map((g) => g.driver).sort((x, y) => x - y), [4, 81], "two seats of one team");
      a.on.ask({ k: "ready", on: true });
      await wait(100 + 2 * delay);
      assert.equal(room.state, "lobby", "nobody starts before both are ready");
      const real = await p.go();
      await wait(10000);
      const own = [a, b].map((r) => ({ mid: at(r.misses, 0.5), p99: at(r.misses, 0.99), n: r.misses.length }));
      // how far each sees the other from where the server has them at that very tick
      const see: number[] = [];
      for (let k = 0; k < 25; k++) {
        for (const [me, other] of [[a, b], [b, a]]) {
          const n = me.race!.session.n, e = me.race!.session.entries[other.race!.me], x = e.car.x, y = e.car.y;
          await until("tick", () => real.n >= n, 1000);
          // the server may have gone a tick or two further: take that back along the way
          const t = real.entries[e.id].car, back = (real.n - n) / 60;
          see.push(Math.hypot(t.x - t.vx * back - x, t.y - t.vy * back - y));
        }
        await wait(30);
      }
      console.log(`   ${name}: ping ${a.on.ping.toFixed(0)}/${b.on.ping.toFixed(0)} ms, ahead by ${a.race!.lead}/${b.race!.lead} ticks; own car off by ${own.map((o) => `${(o.mid * 100).toFixed(1)} cm (worst hundredth ${(o.p99 * 100).toFixed(0)} cm)`).join(", ")}; the other car seen off by ${(at(see, 0.5) * 100).toFixed(0)} cm (worst tenth ${(at(see, 0.9) * 100).toFixed(0)} cm); ${((a.on.got + b.on.got) / 2 / 1024 / (real.t + 3)).toFixed(1)} KB/s in, ${((a.on.sent + b.on.sent) / 2 / 1024 / (real.t + 3)).toFixed(1)} out`);
      assert.ok(own.every((o) => o.n > 200), "snapshots arrive");
      assert.ok(own.every((o) => o.mid < 0.03), "a player's own car is foreseen to a few centimetres");
      assert.ok(at(see, 0.5) < 0.8, "the other car is seen close to where it is");
      const [ea, eb] = [real.entries[a.race!.me], real.entries[b.race!.me]];
      assert.ok(ea.steered && eb.steered && ea.prog > 200 && eb.prog > 200, "both are driving");
    } finally { await p.end(); }
  });

  test("a dropped line: the computer drives on, and the wheel comes back", async () => {
    const p = await pair(25, 10), { a, line } = p;
    try {
      const real = await p.go(), e = real.entries[a.race!.me], race = a.race;
      await wait(6000);
      line[0].cut(true);
      await until("the computer takes over", () => e.away, 4000);
      const from = e.prog;
      await wait(2500);
      assert.ok(e.prog - from > 60, "the car goes on");
      line[0].cut(false);
      await until("back", () => a.on.line === "on" && !e.away && a.race!.driving, 9000);
      assert.equal(a.race, race, "the race on the screen was kept");
      await wait(1500);
      assert.ok(a.race!.miss < 0.05, `foreseen again (${a.race!.miss.toFixed(3)} m)`);
    } finally { await p.end(); }
  });

  test("the page is closed and opened again in the middle of a race", async () => {
    const p = await pair(25, 10), secret = "a-secret-that-stays-the-same-0123456789", c = new Robot(`ws://127.0.0.1:${s.port}/play`, "Cy", track, secret);
    try {
      p.b.on.ask({ k: "leave" });
      await until("room for another", () => p.room.people.length === 1 && c.on.line === "on");
      c.on.ask({ k: "join", code: p.room.code });
      await until("in", () => p.room.people.length === 2);
      p.a.on.ask({ k: "ready", on: true });
      c.on.ask({ k: "ready", on: true });
      await until("racing", () => c.race?.ready && p.room.session?.phase === "run", 20000);
      await wait(3000);
      const seat = c.race!.me;
      c.close();
      await wait(1500);
      const d = new Robot(`ws://127.0.0.1:${s.port}/play`, "Cy", track, secret);
      try {
        await until("back in the car", () => d.race?.driving, 9000);
        assert.equal(d.race!.me, seat);
        await wait(2500);
        assert.ok(d.race!.miss < 0.05 && Math.abs(d.race!.session.green - p.room.session!.green) < 1e-3, "the same race");
      } finally { d.close(); }
    } finally { c.close(); await p.end(); }
  });

  test("hands off, and the menu", async () => {
    const p = await pair(10, 5), { a, b } = p;
    try {
      const real = await p.go(), ea = real.entries[a.race!.me], eb = real.entries[b.race!.me];
      a.on.ask({ k: "menu", on: true });
      await until("menu: the computer drives", () => ea.away, 1500);
      a.on.ask({ k: "menu", on: false });
      await until("back at the wheel", () => ea.steered, 1500);
      b.on.ask({ k: "pit" });
      await until("the stop is called on both screens", () => eb.pitRequested && a.race!.session.entries[eb.id].pitRequested && b.race!.mine.pitRequested, 2000);
      b.on.ask({ k: "say", n: 0 });
      await until("heard", () => a.on.said?.name === "Ben" && a.on.said.n === 0, 1500);
    } finally { await p.end(); }
  });
});
