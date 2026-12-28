/**
 * A faster car starts right behind a slower one. How long until it is past, and where?
 *   node server/build.mjs run scripts/game/duel.ts <circuit> <laps> <pace advantage in %,...>
 */
import "./node_fetch";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { Session, type Setup } from "@/lib/game/session";
import { RACERS } from "@/lib/game/teams";
import { Track } from "@/lib/game/track";
import { DRY } from "@/lib/game/weather";

const key = Number(process.argv[2] ?? 63), laps = Number(process.argv[3] ?? 6), gains = (process.argv[4] ?? "0,0.5,1,1.5,2").split(",").map(Number);
const file = JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${key}.json.gz`)).arrayBuffer()))) as CircuitFile;
const track = new Track(file);
for (const gain of gains) {
  let passes = 0, first = 0, hits = 0, tries = 0;
  const where: string[] = [], alone: number[] = [];
  const runs = Number(process.env.RUNS ?? 3);
  for (let seed = 1; seed <= runs; seed++) {
    const setup: Setup = { circuit: key, mode: "race", laps, minutes: 0, seats: [RACERS[0], RACERS[1]].map((r) => ({ racer: r.number, human: false })), weather: DRY, level: 1, damage: 1, wear: 0.3, burn: 1, seed };
    const s = new Session(track, setup), [slow, fast] = s.entries;
    slow.ai.skill = { pace: 0.93, error: 0.3, attack: 0.5 };
    fast.ai.skill = { pace: 0.93 * (1 + gain / 100), error: 0.3, attack: 0.7 };
    let behind = true, out = false;
    while (s.phase !== "done" && s.t < laps * 125 + 60) {
      s.step();
      for (const n of s.notes.splice(0)) if (n.kind === "contact") hits++;
      const d = fast.prog - slow.prog;
      if (process.env.LAP && seed === 1 && slow.laps === Number(process.env.LAP) && s.n % Number(process.env.EACH ?? 30) === 0) { const a = fast, b = slow, A = a.ai; console.log(`${s.t.toFixed(1)} at ${b.car.mid.s.toFixed(0).padStart(4)} m gap ${(-d).toFixed(1).padStart(5)} | ahead v ${b.car.speed.toFixed(1)} d ${b.ai.on.d.toFixed(1)} | behind v ${a.car.speed.toFixed(1)} d ${A.on.d.toFixed(1)} goal ${A.goal.toFixed(1)} cap ${A.cap.toFixed(1)} plan ${A.speed(5).toFixed(1)} thr ${A.out.throttle.toFixed(2)} brk ${A.out.brake.toFixed(2)} drs ${a.drsOk ? a.car.flap.toFixed(1) : "-"} tow ${a.car.tow.toFixed(2)} down ${a.car.down.toFixed(2)} mode ${A.out.ers}${b.ai.out.ers} ers ${(a.car.ers / 1e6).toFixed(1)}/${(b.car.ers / 1e6).toFixed(1)}`); }
      // out of its lane right behind the other: an attempt
      const near = d < -4 && d > -25 && Math.abs(fast.ai.on.d - slow.ai.on.d) > 1.6;
      if (near && !out) tries++;
      out = near || (out && d > -40 && d < 8);
      if (behind && d > 7 && s.t > 12) { behind = false; passes++; if (!first) first = 0; first += (s.t - s.green) / 100; where.push(`${slow.laps + 1}:${slow.car.mid.s.toFixed(0)}`); }
      else if (!behind && d < -7) { behind = true; where.push(`(back ${slow.car.mid.s.toFixed(0)})`); }
    }
    alone.push(fast.best?.time ?? 0, slow.best?.time ?? 0);
  }
  console.log(`${key} +${gain}%: ${passes} passes in ${runs} runs of ${laps} laps, ${tries} attempts, ${hits} contacts, best laps ${alone.map((t) => t.toFixed(1)).join(" ")} | lap:metre ${where.join(" ")}`);
}
