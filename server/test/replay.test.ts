/** Moments shown again: driven on from an earlier note, everything has to happen exactly as it did, and the race has to be left as it was. */
import "../../scripts/game/node_fetch";
import assert from "node:assert/strict";
import { test } from "node:test";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { Book, Film } from "@/lib/game/highlights";
import { restore, Rewind } from "@/lib/game/rewind";
import { Session, type Setup } from "@/lib/game/session";
import { RACERS } from "@/lib/game/teams";
import { Track } from "@/lib/game/track";

const load = async (key: number) => new Track(JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${key}.json.gz`)).arrayBuffer()))) as CircuitFile);
const setup = (circuit: number, cars: number, seed: number): Setup => ({ circuit, mode: "race", laps: 2, minutes: 0, seats: RACERS.slice(0, cars).map((r, i) => ({ racer: r.number, human: i === cars - 1 })), weather: { sky: "overcast", showers: [{ t: 20, rain: 0.3 }], wet: 0.05 }, level: 0.95, damage: 1, wear: 5, burn: 5, seed, trouble: 1 });

test("crashes, overtakes and the start happen again as they did", async () => {
  for (const [key, cars, seed] of [[63, 12, 5], [14, 20, 9]] as const) {
    const s = new Session(await load(key), setup(key, cars, seed)), me = s.entries.findIndex((e) => e.human), e = s.entries[me], r = new Rewind(s), b = new Book(s, me, r);
    const where: Float64Array[] = [], place = () => Float64Array.from(s.entries.flatMap((o) => [o.car.x, o.car.y, o.car.z, o.car.yaw, o.car.lost]));
    let crashes = 0, asked = false;
    const step = () => {
      const c = e.ai.drive(e.car);
      Object.assign(e.ctl, c, { up: 0, down: 0, drs: e.drsOk && c.throttle > 0.9, reverse: false, limiter: false });
      // the player loses it now and then, and flat out
      const u = s.t - s.green, wild = s.green > 0 && [21, 48, 75].some((x) => u > x && u < x + 4);
      if (wild) { e.ctl.throttle = 1; e.ctl.brake = 0; e.ctl.steer = 0.9; }
      if (e.dead && s.t - e.dead > 3 && !s.counts) b.act("rescue");
      if (!asked && u > 30) { asked = true; b.act("pit"); b.act("tyre"); }
      b.hand(true);
      s.step();
      for (const n of s.notes.splice(0)) b.hear(n);
      r.take();
      b.take();
      where[s.n] = place();
    };
    while (s.t < 125) step();
    crashes = b.clips.filter((c) => c.kind === "crash").length;
    console.log(`  ${key}: ${b.clips.map((c) => `${c.title} ${c.at.toFixed(1)} (${c.worth.toFixed(1)})`).join(", ")}`);
    assert.ok(b.clips.some((c) => c.kind === "start") && crashes > 0, "nothing worth seeing");
    const before = Buffer.from(place().buffer).toString("hex"), home = r.now(), t = s.t, film = new Film(s, me);
    let far = 0, ticks = 0;
    for (const clip of b.reel()) for (const pass of clip.passes) {
      film.open(clip, pass);
      while (s.t < pass.to && film.step()) { ticks++; const p = place(), q = where[s.n]; for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) { if (!far) console.log(`  ${clip.title}, ${pass.cam}, car ${Math.floor(i / 5)} of ${cars} (${me} is the player), value ${i % 5} at ${s.t.toFixed(2)}, note from ${pass.shot.t.toFixed(2)}: ${p[i]} was ${q[i]}`); far = Math.max(far, Math.abs(p[i] - q[i])); } }
      assert.ok(s.t > pass.to - 0.05, `${clip.title}: ends at ${s.t.toFixed(2)} instead of ${pass.to.toFixed(2)}`);
    }
    assert.equal(far, 0, "it happened differently");
    restore(home.what);
    assert.equal(s.t, t);
    assert.equal(Buffer.from(place().buffer).toString("hex"), before);
    // and the race goes on
    for (let k = 0; k < 600; k++) step();
    console.log(`  ${key}: ${b.reel().length} moments, ${(ticks / 60).toFixed(0)} s driven again without a difference`);
  }
});
