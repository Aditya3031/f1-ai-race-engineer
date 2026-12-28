/** A championship for two, thirty times as fast as life: qualifying, race, points, books, and the same season opened again. */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { drivers, enter, legsOf, makeSeason, over, sound, teams, type Season } from "@/lib/game/season";
import type { Signed } from "@/lib/game/talk";
import { RACERS } from "@/lib/game/teams";
import { POINTS } from "@/lib/game/weekend";
import { start } from "../src/start";
import { trackOf } from "../src/tracks";
import { Robot, until } from "./player";

const circuits = path.join(process.cwd(), "frontend/public/replay/circuits"), track = (k: number) => trackOf(circuits, k);

test("the tables of a whole season add up", () => {
  let s = makeSeason({ id: "TESTTEST", kind: "career", team: "Williams", people: [{ id: "a", name: "Ada", driver: 23 }], strength: 60, length: "short" }), sum = 0, k = 0;
  while (!over(s)) {
    const leg = legsOf(s)[s.leg], order = RACERS.map((r) => r.number).sort((a, b) => ((a * 7 + k * 13) % 23) - ((b * 7 + k * 13) % 23)), rows = order.map((racer, i) => ({ racer, pos: i + 1, time: 100 + i, laps: 5, best: 90, stops: 0, penalty: 0, points: POINTS[leg][i] ?? 0 }));
    sum += rows.reduce((a, r) => a + r.points, 0);
    const n = enter(s, leg, rows);
    assert.equal(n.rev, s.rev + 1);
    assert.ok(leg !== "qualifying" || n.grid?.[0] === order[0]);
    assert.equal(enter(n, leg === "race" ? "sprint" : "race", rows) === n, legsOf(n)[n.leg] !== (leg === "race" ? "sprint" : "race"), "a result only counts where it belongs");
    s = n; k++;
  }
  assert.equal(k, 14);
  assert.equal(drivers(s).reduce((a, d) => a + d.points, 0), sum);
  assert.equal(teams(s).reduce((a, d) => a + d.points, 0), sum);
  assert.ok(s.goals.flat().every((g) => g.done !== null), "every goal is settled");
  assert.ok(sound(JSON.parse(JSON.stringify(s))));
  assert.ok(!sound({ ...s, at: 99 }) && !sound({ ...s, results: [{ round: 0, leg: "race", rows: [{ racer: 1, pos: 1, points: 900 }] }] }));
});

test("two people drive a round together, and go on with it on another day", { timeout: 100_000 }, async () => {
  const data = mkdtempSync(path.join(os.tmpdir(), "race-books-")), cfg = { port: 0, circuits, data, key: "test", origins: null, speed: 24 };
  let s = await start(cfg);
  const names = [["Ada", "secret-ada-0123456789012345"], ["Ben", "secret-ben-0123456789012345"]] as const, enterAll = () => names.map(([n, k]) => { const r = new Robot(`ws://127.0.0.1:${s.port}/play`, n, track, k); r.idle = true; return r; });
  let [a, b] = enterAll(), file: Signed | null = null;
  try {
    await until("welcome", () => a.on.line === "on" && b.on.line === "on");
    a.on.ask({ k: "create", kind: "duo", open: true, options: {}, season: { team: "Haas F1 Team", strength: 40, length: "short" } });
    await until("room", () => a.on.room);
    b.on.ask({ k: "join", code: a.on.room!.code });
    for (const leg of ["qualifying", "race"] as const) {
      await until("lobby", () => a.on.room?.people.length === 2 && a.on.room.state === "lobby");
      for (const r of [a, b]) { r.on.done(); r.on.ask({ k: "ready", on: true }); }
      await until(`${leg} on the screen`, () => a.race && b.race, 15000);
      // hands off: the computer drives both cars at this speed
      for (const r of [a, b]) r.on.ask({ k: "menu", on: true });
      await until(`${leg} is over`, () => a.on.outcome?.leg === leg && b.on.outcome?.leg === leg, 60000);
      assert.deepEqual(a.on.outcome!.rows, b.on.outcome!.rows, "both get the same result");
      assert.equal(a.on.outcome!.season!.seal, b.on.outcome!.season!.seal);
      if (leg === "race") { assert.equal(file!.season.grid?.length, 20); }
      file = a.on.outcome!.season;
    }
    const n = file!.season as Season;
    assert.equal(n.at, 1); assert.equal(n.leg, 0); assert.equal(n.results.length, 2);
    assert.deepEqual(n.people.map((p) => p.name), ["Ada", "Ben"]);
    assert.equal(drivers(n).reduce((x, d) => x + d.points, 0), 101);
    assert.equal(readdirSync(path.join(data)).filter((f) => f.endsWith(".json")).length, 1);
    console.log("   ", n.goals[0].map((g) => `${g.kind} ${g.team ?? g.n}: ${g.done}`).join(", "), "|", drivers(n).slice(0, 3).map((d) => `${d.racer} ${d.points}`).join(", "));
    a.close(); b.close();
    await s.close();
    // another day, another server with the same key and nothing on its disk
    s = await start({ ...cfg, data: null });
    [a, b] = enterAll();
    await until("welcome", () => a.on.line === "on" && b.on.line === "on");
    b.on.ask({ k: "create", kind: "duo", open: false, options: {}, file: file! });
    await until("opened again", () => b.on.room?.season?.at === 1);
    a.on.ask({ k: "create", kind: "duo", open: false, options: {}, file: file! });
    await until("the partner lands in the same lobby", () => a.on.room?.code === b.on.room?.code && a.on.room?.people.length === 2);
    assert.equal(a.on.room!.options.circuit, 14);
    assert.equal(a.on.room!.options.format, "sprint");
  } finally { a.close(); b.close(); await s.close(); rmSync(data, { recursive: true, force: true }); }
});
