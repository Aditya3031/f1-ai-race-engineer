/** Nobody gets anything by lying to the server, and nobody can hurt the others. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { WebSocket } from "ws";
import { idle } from "@/lib/game/car";
import { PROTOCOL, quantize, readInputs, writeInputs } from "@/lib/game/net";
import { makeSeason } from "@/lib/game/season";
import type { Ask, Tell } from "@/lib/game/talk";
import { Books } from "../src/books";
import { start } from "../src/start";
import { until, wait } from "./player";

const circuits = path.join(process.cwd(), "frontend/public/replay/circuits");
let s: Awaited<ReturnType<typeof start>>;
before(async () => { s = await start({ port: 0, circuits, data: null, key: "test", origins: ["http://good.test"], each: 100 }); });
after(async () => { await s.close(); });

function raw(origin = "http://good.test") {
  const ws = new WebSocket(`ws://127.0.0.1:${s.port}/play`, { origin }), heard: Tell[] = [];
  let code = 0;
  ws.on("message", (d: Buffer, bin) => { if (!bin) heard.push(JSON.parse(d.toString())); });
  ws.on("close", (c) => { code = c || -1; });
  ws.on("error", () => { code ||= -1; });
  return { ws, heard, get code() { return code; }, say: (m: Ask | object) => ws.send(JSON.stringify(m)), last: <K extends Tell["k"]>(k: K) => heard.filter((m) => m.k === k).at(-1) as Extract<Tell, { k: K }> | undefined };
}
async function person(name: string, secret = `secret-of-${name}-000000000000000000`) {
  const p = raw();
  await until("open", () => p.ws.readyState === 1);
  p.say({ k: "hello", v: PROTOCOL, secret, name });
  await until("welcome", () => p.last("welcome"));
  return p;
}

describe("fair play", { concurrency: 8 }, () => {
  test("only pages of ours may connect", async () => { const p = raw("http://evil.test"); await until("refused", () => p.code); assert.equal(s.links.size >= 0, true); });

  test("controls survive the trip exactly, and nonsense is made harmless", () => {
    const list = Array.from({ length: 50 }, (_, i) => quantize({ steer: Math.sin(i), throttle: (i % 7) / 6, brake: (i % 5) / 4, up: i, down: 255 - i, drs: i % 2 > 0, ers: i % 3, limiter: i % 4 > 1, reverse: i % 9 === 0, bal: (i % 17) - 8, diff: (i % 11) - 5, coast: 5 - (i % 11) }, idle()));
    assert.deepEqual(readInputs(writeInputs(123456, list)), { first: 123456, list });
    assert.deepEqual(quantize({ steer: NaN, throttle: 1e9, brake: -5, up: 300, down: -1, drs: 1 as unknown as boolean, ers: 77, limiter: false, reverse: false, bal: 99, diff: -77, coast: NaN }, idle()), { steer: 0, throttle: 1, brake: 0, up: 44, down: 255, drs: true, ers: 1, limiter: false, reverse: false, bal: 8, diff: -5, coast: 0 });
    assert.equal(readInputs(new Uint8Array([1, 0, 0, 0, 0, 9])), null);
    assert.equal(readInputs(new Uint8Array(0)), null);
  });

  test("broken messages are ignored and floods are cut off", async () => {
    const p = await person("Mallory"), q = await person("Quiet");
    p.ws.send("{not json"); p.ws.send("null"); p.ws.send("[]"); p.ws.send(new Uint8Array([9, 9, 9])); p.say({ k: "options", options: null }); p.say({ k: "create", kind: "x", options: { laps: 1e9, circuit: "../../etc", driver: -4, mode: "trial" } });
    await until("a room with sensible settings", () => p.last("room")?.room);
    const o = p.last("room")!.room!.options;
    assert.deepEqual([o.laps, o.circuit, o.driver, o.mode], [5, 63, 1, "practice"]);
    for (let i = 0; i < 200; i++) p.say({ k: "list" });
    await until("cut off", () => p.code === 1008);
    assert.equal(q.ws.readyState, 1, "others notice nothing");
    q.ws.close();
  });

  test("codes, seats and the host's rights", async () => {
    const a = await person("Ana"), b = await person("Bo"), c = await person("Cleo");
    b.say({ k: "join", code: "ZZZZZ" });
    await until("no such lobby", () => b.last("error"));
    a.say({ k: "create", kind: "duo", open: true, options: { mode: "race", driver: 16 } });
    await until("room", () => a.last("room")?.room);
    const code = a.last("room")!.room!.code;
    c.say({ k: "list" });
    await until("listed", () => c.last("list")?.rooms.some((r) => r.code === code && r.host === "Ana"));
    b.say({ k: "join", code: ` ${code.toLowerCase()} ` });
    await until("in", () => b.last("room")?.room?.people.length === 2);
    c.say({ k: "join", code });
    await until("full", () => c.last("error")?.text.includes("full"));
    b.say({ k: "options", options: { laps: 50 } }); b.say({ k: "kick", id: a.last("welcome")!.id }); b.say({ k: "seat", driver: 1 });
    await wait(150);
    let r = a.last("room")!.room!;
    assert.equal(r.options.laps, 5, "only the host sets the race"); assert.equal(r.people.length, 2); assert.deepEqual(r.people.map((p) => p.driver), [16, 44], "a guest stays in the team");
    b.say({ k: "seat", driver: 16 });
    await until("seats swapped", () => a.last("room")!.room!.people[0].driver === 44);
    a.say({ k: "seat", driver: 63 });
    await until("another team, together", () => { r = a.last("room")!.room!; return r.people[0].driver === 63 && r.people[1].driver === 12; });
    // the host's line goes: the other one looks after the lobby
    a.ws.close();
    await until("new host", () => b.last("room")!.room!.people.find((p) => p.name === "Bo")!.host);
    b.ws.close(); c.ws.close();
  });

  test("the same person twice: the newer window goes on", async () => {
    const a = await person("Twin"), b = await person("Twin");
    await until("first one closed", () => a.code === 4001);
    assert.equal(b.ws.readyState, 1);
    b.ws.close();
  });

  test("a championship file that somebody has changed is refused", async () => {
    const a = await person("Sly"), id = a.last("welcome")!.id, books = new Books("test", null), file = books.sign(makeSeason({ id: "ABCDEFGH23", kind: "coop", team: "Mercedes", people: [{ id, name: "Sly", driver: 63 }], strength: 50, length: "short" }));
    const forged = structuredClone(file);
    forged.season.results.push({ round: 0, leg: "race", rows: [{ racer: 63, pos: 1, time: 1, laps: 5, best: 1, stops: 0, penalty: 0, points: 25 }] });
    a.say({ k: "create", kind: "duo", open: false, options: {}, file: forged });
    await until("refused", () => a.last("error"));
    assert.ok(!a.last("room")?.room);
    const other = new Books("another key", null).sign(file.season);
    a.say({ k: "create", kind: "duo", open: false, options: {}, file: other });
    await wait(150);
    assert.ok(!a.last("room")?.room, "sealed by somebody else");
    // the real one opens, whatever order its keys come in
    const turned = JSON.parse(JSON.stringify(file)), t = turned.season;
    turned.season = Object.fromEntries(Object.entries(t).reverse());
    a.say({ k: "create", kind: "duo", open: false, options: {}, file: turned });
    await until("opened", () => a.last("room")?.room?.season?.id === "ABCDEFGH23");
    assert.equal(a.last("room")!.room!.options.circuit, 63);
    a.ws.close();
  });
});
