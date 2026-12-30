/** The start of a race: lights, reactions, wheelspin and jump starts. */
import "../../scripts/game/node_fetch";
import assert from "node:assert/strict";
import { test } from "node:test";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { ASSISTS, TICK } from "@/lib/game/car";
import { Session, type Entry, type Note, type Setup } from "@/lib/game/session";
import { RACERS } from "@/lib/game/teams";
import { Track } from "@/lib/game/track";
import { DRY } from "@/lib/game/weather";

const track = new Track(JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch("/replay/circuits/63.json.gz")).arrayBuffer()))) as CircuitFile);
type Drive = (s: Session, since: number, me: Entry) => { throttle: number; brake: number; up?: number };
/** one person on the third place among computer drivers; the rest of the race's first seconds */
function race(help: keyof typeof ASSISTS, drive: Drive, until = 4, seed = 11, trouble = 0) {
  const setup: Setup = { circuit: 63, mode: "race", laps: 3, minutes: 0, seats: RACERS.slice(0, 8).map((r, i) => ({ racer: r.number, human: i === 2, assists: ASSISTS[help] })), weather: DRY, level: 1, wear: 1, burn: 1, damage: 1, seed, trouble } as Setup;
  const s = new Session(track, setup), me = s.entries[2], notes: Note[] = [], revs: number[] = [];
  let green = Infinity;
  while (s.t < Math.min(60, green + until)) {
    // the lights cannot be foreseen: what is pressed depends only on what has been seen
    // and the hands keep the car pointing along the road, or spinning wheels would take it anywhere
    const c = track.c.centre, i = Math.max(0, me.car.mid.i), aside = Math.sin(me.car.yaw - Math.atan2(c.ty[i], c.tx[i]));
    Object.assign(me.ctl, { steer: s.green ? Math.max(-1, Math.min(1, -5 * aside - 0.6 * me.car.yr)) : 0 }, drive(s, s.green ? s.t - s.green : -1, me));
    s.step();
    if (s.green && green === Infinity) green = s.green;
    if (!s.green) { revs.push(me.car.rpm); for (const e of s.entries) if (e !== me) assert.ok(Math.hypot(e.car.x - e.slot.x, e.car.y - e.slot.y) < (e.keen ? 0.25 : 1e-9), `${e.racer.code} moved before the lights went out`); }
    notes.push(...s.notes.splice(0));
  }
  return { s, me, notes, revs };
}

test("computer drivers get away one after another", () => {
  const all: number[] = [], spread: number[] = [];
  for (const seed of [11, 12, 13, 14]) {
    const { s, me } = race("easy", () => ({ throttle: 1, brake: 0 }), 4, seed), t = s.entries.filter((e) => e !== me).map((e) => e.launch!);
    all.push(...t);
    spread.push(Math.max(...t) - Math.min(...t));
  }
  console.log(`reactions ${Math.min(...all).toFixed(3)} to ${Math.max(...all).toFixed(3)} s, middle ${[...all].sort((a, b) => a - b)[all.length >> 1].toFixed(3)}`);
  assert.ok(all.every((v) => v > 0.18 && v < 0.62));
  assert.ok(spread.every((v) => v > 0.05));
});

test("with help the car waits for the lights, however early the throttle is pressed", () => {
  const { me, notes, revs } = race("easy", () => ({ throttle: 1, brake: 0 }));
  assert.ok(!me.jumped && me.penalty === 0);
  assert.ok(Math.abs(me.launch! - 0.2) < 2.5 * TICK, `left after ${me.launch}`);
  assert.ok(Math.max(...revs) > 10000, `revs ${Math.max(...revs)}`);
  assert.equal(notes.filter((n) => n.kind === "launch").length, 1);
  const late = race("easy", (_, since) => ({ throttle: since > 0.5 ? 1 : 0, brake: 0 }));
  assert.ok(Math.abs(late.me.launch! - 0.52) < 3 * TICK, `left after ${late.me.launch}`);
});

test("without help the brake holds the car, and letting go too early costs five seconds", () => {
  const good = race("hard", (_, since) => (since > 0.21 ? { throttle: 0.55, brake: 0 } : { throttle: 0.6, brake: 1 }));
  assert.ok(!good.me.jumped && good.me.penalty === 0);
  assert.ok(Math.abs(good.me.launch! - 0.23) < 3 * TICK, `left after ${good.me.launch}`);
  assert.ok(good.revs.at(-1)! > 7000 && good.revs.at(-1)! < 9500, `revs held at ${good.revs.at(-1)}`);
  const early = race("hard", (s, since) => (since > 0.2 ? { throttle: 0.55, brake: 0 } : s.lights === 5 ? { throttle: 0.6, brake: 0 } : { throttle: 0.6, brake: 1 }));
  assert.ok(early.me.jumped);
  assert.equal(early.me.penalty, 5);
  assert.equal(early.notes.filter((n) => n.kind === "penalty").length, 1);
  assert.equal(good.notes.filter((n) => n.kind === "penalty").length, 0);
});

test("how the throttle is used decides how well one gets away", () => {
  const away = (help: keyof typeof ASSISTS, throttle: (since: number) => number) => {
    let up = 0;
    // without help the gears are the driver's business too
    const { me } = race(help, (_, since, { car: c }) => { if (help === "hard" && since > 0.5 && c.rpm > 11700 && c.shift <= 0 && c.gear === up + 1) up++; return { throttle: throttle(since), brake: help === "hard" && since < 0.2 ? 1 : 0, up }; }, 4.2);
    return me.car.speed * 3.6;
  };
  const hold = (q: number) => (t: number) => (t < 1.6 ? q : 1), v = { control: away("easy", () => 1), "30 %": away("hard", hold(0.3)), "45 %": away("hard", hold(0.45)), "60 %": away("hard", hold(0.6)), "75 %": away("hard", hold(0.75)), "100 %": away("hard", hold(1)) };
  console.log("km/h four seconds after the lights:", Object.entries(v).map(([k, q]) => `${k} ${q.toFixed(0)}`).join(", "));
  assert.ok(v["100 %"] < v.control - 8, "wheelspin costs something");
});

test("a computer driver who cannot wait is punished as well", () => {
  const { s, me } = race("easy", () => ({ throttle: 1, brake: 0 }), 1, 11, 1000), keen = s.entries.filter((e) => e.keen);
  assert.ok(keen.length > 5);
  for (const e of keen) assert.ok(e.jumped && e.penalty === 5, `${e.racer.code} jumped: ${e.jumped}, penalty ${e.penalty}`);
  assert.ok(!me.jumped);
});
