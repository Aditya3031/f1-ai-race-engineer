/**
 * Runs a race weekend without pictures: qualifying gives the grid, the sprint and the race give points.
 *   node server/build.mjs run scripts/game/weekend.ts <circuit> <laps> [strength 0..100] [seed]
 */
import "./node_fetch";
import { loadTrack } from "@/lib/game/load";
import { setupOf, START } from "@/lib/game/options";
import { Session } from "@/lib/game/session";
import { racer } from "@/lib/game/teams";
import { classify, LEGS, type Row } from "@/lib/game/weekend";

const [key = 63, laps = 5, strength = 60, seed = 3] = process.argv.slice(2).map(Number);
const track = await loadTrack(key), sums = new Map<number, number>(), fmt = (t: number | null) => (t === null ? "-" : `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, "0")}`);
let grid: number[] | null = null;
for (const leg of LEGS.sprint) {
  const { setup } = setupOf({ ...START, circuit: key, mode: "race", format: "sprint", laps, strength }, seed, leg, grid);
  // the player's seat is driven by the computer too
  setup.seats = setup.seats.map((s) => ({ racer: s.racer, human: false }));
  const s = new Session(track, setup), over = () => s.phase === "done";
  let contacts = 0;
  while (!over() && s.t < 9000) { s.step(); for (const n of s.notes.splice(0)) if (n.kind === "contact") contacts++; }
  const rows: Row[] = classify(s, leg);
  if (leg === "qualifying") grid = rows.map((r) => r.racer);
  for (const r of rows) sums.set(r.racer, (sums.get(r.racer) ?? 0) + r.points);
  console.log(`${leg}: ${setup.laps} laps, ${s.t.toFixed(0)} s, contacts ${contacts}\n  ${rows.map((r) => `${r.pos} ${racer(r.racer)!.code} ${leg === "qualifying" ? fmt(r.best) : r.time === null ? "out" : r.pos === 1 ? fmt(r.time) : `+${(r.time - rows[0].time!).toFixed(1)}`}${r.points ? ` (${r.points})` : ""}`).join(", ")}`);
}
console.log("points: " + [...sums].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([n, p]) => `${racer(n)!.code} ${p}`).join(", "));
