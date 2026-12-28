/** Two people on a real server, each through a slow and uneven line. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { start } from "../src/start";
import { trackOf } from "../src/tracks";
import { lose, WHEEL } from "@/lib/game/damage";
import { slowLine } from "./lag";
import { Robot, until, wait } from "./player";

const circuits = path.join(process.cwd(), "frontend/public/replay/circuits"), track = (k: number) => trackOf(circuits, k);
let s: Awaited<ReturnType<typeof start>>;
before(async () => { s = await start({ port: 0, circuits, data: null, key: "test", origins: null, each: 100 }); });
after(async () => { await s.close(); });
const at_ = (l: number[], p: number) => at(l, p);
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
        assert.ok(d.race!.miss < 0.05 && Math.abs(d.race!.session.green - p.room.session!.green) < 1e-3, `the same race: off by ${d.race!.miss.toFixed(3)} m, start ${d.race!.session.green} against ${p.room.session!.green}`);
      } finally { d.close(); }
    } finally { c.close(); await p.end(); }
  });

  test("a crash is the same on every screen", async () => {
    const p = await pair(35, 15), { a, b } = p;
    try {
      const real = await p.go(), T = real.track, W = T.walls, e = real.entries[a.race!.me], seen = b.race!.session.entries[e.id];
      await wait(2500);
      // a long wall close to the road, and into it at 230 km/h
      let at = { x: 0, y: 0, nx: 0, ny: 0 };
      for (let i = Math.floor(W.length / 10) * 4; i + 12 < W.length; i += 4) {
        const ex = W[i + 2] - W[i], ey = W[i + 3] - W[i + 1], l = Math.hypot(ex, ey), fx = W[i + 6] - W[i + 4], fy = W[i + 7] - W[i + 5], m = Math.hypot(fx, fy), x = W[i + 2], y = W[i + 3], k = T.c.centre.nearest(x, y, 60);
        if (l < 4 || m < 4 || k < 0 || Math.hypot(x - W[i + 4], y - W[i + 5]) > 0.1 || (ex * fx + ey * fy) / l / m < 0.9998 || Math.hypot(T.c.centre.x[k] - x, T.c.centre.y[k] - y) > 22) continue;
        const s = (T.c.centre.x[k] - x) * -ey + (T.c.centre.y[k] - y) * ex < 0 ? -1 : 1;
        at = { x, y, nx: (-ey / l) * s, ny: (ex / l) * s };
        break;
      }
      a.idle = true;
      const v = 230 / 3.6, wall = Math.atan2(-at.nx, at.ny), g = (25 * Math.PI) / 180, dir = wall + (Math.cos(wall - g) * at.nx + Math.sin(wall - g) * at.ny < 0 ? -g : g);
      e.car.put(T, at.x - Math.cos(dir) * 25 + at.nx * 1.2, at.y - Math.sin(dir) * 25 + at.ny * 1.2, dir, v);
      await until("the crash", () => real.loose.length > 1, 3000);
      const far: number[] = [];
      for (let k = 0; k < 60; k++) {
        const n = b.race!.session.n, x = seen.car.x, y = seen.car.y;
        await until("tick", () => real.n >= n, 1000);
        const back = (real.n - n) / 60;
        far.push(Math.hypot(e.car.x - e.car.vx * back - x, e.car.y - e.car.vy * back - y));
        await wait(20);
      }
      await until("everything lies still", () => real.loose.every((l) => l.body.rest) && e.car.speed < 0.2, 14000).catch((x) => { console.log(`   still moving: car ${e.car.speed.toFixed(2)} m/s, dead ${e.dead}, ${e.why}, lost ${e.car.lost}, upright ${e.car.upright.toFixed(2)}; parts ${real.loose.filter((l) => !l.body.rest).map((l) => `${l.part} of ${l.car} at ${Math.hypot(l.body.vx, l.body.vy, l.body.vz).toFixed(2)} m/s, turning ${Math.hypot(...l.body.o).toFixed(2)}`)}`); throw x; });
      await wait(500);
      const mine = a.race!.session, other = b.race!.session;
      const off = [mine, other].map((s) => Math.max(...real.loose.map((l) => { const q = s.loose.find((o) => o.id === l.id); return q ? Math.hypot(q.body.x - l.body.x, q.body.y - l.body.y, q.body.z - l.body.z) : Infinity; })));
      console.log(`   crash: lost ${e.car.lost}, ${real.loose.length} parts on the road; parts lie ${off.map((o) => (o * 100).toFixed(1)).join(" and ")} cm from where the server has them; the crashing car seen off by ${(at_(far, 0.5) * 100).toFixed(0)} cm (worst ${(at_(far, 1) * 100).toFixed(0)} cm), out: ${e.why}`);
      assert.ok(e.dead && e.car.lost > 0, "the car is wrecked");
      for (const s of [mine, other]) {
        const c = s.entries[e.id];
        assert.equal(c.car.lost, e.car.lost, "the same parts are missing");
        assert.ok(c.retired && c.why === e.why, "and it is known to be out");
        assert.ok(Math.hypot(c.car.x - e.car.x, c.car.y - e.car.y) < 0.3, "the wreck stands in the same place");
        assert.ok(Math.abs(c.car.wingL - e.car.wingL) + Math.abs(c.car.body - e.car.body) < 0.02, "equally broken");
      }
      assert.ok(Math.max(...off) < 0.05, "and so does everything on the road");
    } finally { await p.end(); }
  });

  test("the safety car is the same on every screen", async () => {
    const p = await pair(35, 15, { laps: 5, rivals: 8, grid: 2, trouble: "none" }), { a, b } = p;
    try {
      const real = await p.go(), T = real.track, c = real.control, sides = [a, b].map((r) => r.race!.session);
      await wait(1500);
      // everybody on their way to the end of the lap, and one car broken down on the road behind them
      const from = T.wrap(T.pitOut - 1100);
      real.order.forEach((e, k) => { const at = from - 16 * k, q = T.place(at, T.line.lat[T.at(at)]); e.car.put(T, q.x, q.y, q.yaw, 45); e.prog = at; e.ai.sit(e.car); });
      const broken = real.order[real.order.length - 1], q = T.place(2500, 2);
      broken.car.put(T, q.x, q.y, q.yaw + 0.8, 0);
      broken.car.bend[0] = 1;
      lose(broken.car, WHEEL);
      await until("the flag", () => c.flag === "sc" && sides.every((s) => s.control.flag === "sc" && s.control.yellows.length > 0), 6000);
      assert.ok(sides.every((s) => Math.abs(s.control.since - c.since) < 1e-3), "since the same moment");
      await until("the safety car is on the road", () => c.safety!.onRoad && !c.safety!.pilot, 30000);
      await wait(1200);
      const far: number[] = [], gaps: number[] = [];
      for (let k = 0; k < 60; k++) {
        for (const s of sides) {
          const n = s.n, o = s.control.safety!, { x, y } = o.car;
          await until("tick", () => real.n >= n, 1000);
          const t = c.safety!.car, back = (real.n - n) / 60;
          far.push(o.shown && o.lamps ? Math.hypot(t.x - t.vx * back - x, t.y - t.vy * back - y) : 1e9);
        }
        if (c.first) gaps.push(T.gap(c.first.car.mid.s, c.safety!.car.mid.s));
        await wait(40);
      }
      console.log(`   safety car: seen off by ${(at_(far, 0.5) * 100).toFixed(0)} cm (worst tenth ${(at_(far, 0.9) * 100).toFixed(0)} cm), ${at_(gaps, 0).toFixed(0)} to ${at_(gaps, 1).toFixed(0)} m ahead of the first car, own cars off by ${[a, b].map((r) => `${(r.race!.miss * 100).toFixed(1)} cm`).join(" and ")}, people ${[a, b].map((r) => `${(real.entries[r.race!.me].car.speed * 3.6).toFixed(0)} km/h, penalty ${real.entries[r.race!.me].penalty} s`).join("; ")}`);
      assert.ok(at_(far, 0.5) < 0.8 && at_(far, 0.95) < 4, "seen where it is");
      assert.ok(at_(gaps, 0) > 4, "and in front of everybody");
      assert.ok([a, b].every((r) => r.race!.miss < 0.05 && real.entries[r.race!.me].penalty === 0), "both keep to the speed, and it is foreseen");
      assert.deepEqual(sides.map((s) => s.control.safety!.shown && s.entries[broken.id].retired), [true, true]);
    } finally { await p.end(); }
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
