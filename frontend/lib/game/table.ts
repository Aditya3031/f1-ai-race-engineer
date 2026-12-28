/** The slower half of a race's state: laps, gaps, tyres and stops. The server sends it a few times a second. */
import type { Entry, Lap, Phase, Session } from "./session";
import type { Fault } from "./damage";
import { Pilot, type Stint } from "./pits";
import { COMPOUNDS } from "./tyres";

/** id, position, laps, gap, interval, tyre, age, wear %, stops, penalty, flags, best, last, time at the finish, start of the lap, next line crossing, next tyre, metres done, why it is out */
type Row = number[];
/** more about the cars people drive: their own dashboard and what their team-mate may see */
export interface Crew {
  id: number;
  wear: number[]; core: number[];
  fuel: number; ers: number;
  plan: Stint[]; stint: number;
  sectors: number[];
  strikes: number;
  /** cars to be let by again, and since when */
  owes: number[];
}
export interface Table {
  k: "table";
  n: number;
  phase: Phase;
  green: number;
  rows: Row[];
  crews: Crew[];
  /** cars in the pit lane: id, phase, seconds of work, seconds left */
  pits: [number, number, number, number, number][];
  best: { car: number; time: number } | null;
  sectors: number[];
  /** race control: flags and where they are shown */
  control: number[];
}
const P = ["in", "box", "out"] as const, WHY: Fault[] = ["wheel", "wing", "engine", "over", "fuel", "bent"];
const num = (v: number, d = 3) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : -1);

export function tableOf(s: Session): Table {
  return {
    k: "table", n: s.n, phase: s.phase, green: num(s.green, 4),
    rows: s.entries.map((e) => [
      e.id, e.pos, e.laps, num(e.gap), num(e.interval), COMPOUNDS.indexOf(e.car.tyre), e.car.age, Math.round(Math.max(...e.car.wear) * 100), e.pitStops, e.penalty,
      (e.pitRequested ? 1 : 0) | (e.auto ? 2 : 0) | (e.away ? 4 : 0) | (e.timing ? 8 : 0) | (e.valid ? 16 : 0) | (e.out ? 32 : 0) | (e.last && !e.last.valid ? 64 : 0),
      num(e.best?.time ?? 0), num(e.last?.time ?? 0), num(e.finished, 4), num(e.lapT, 4), e.mark, COMPOUNDS.indexOf(e.nextTyre), num(e.prog, 1), e.why ? WHY.indexOf(e.why) : -1,
    ]),
    crews: s.entries.filter((e) => e.human).map((e) => ({
      id: e.id, wear: [...e.car.wear].map((v) => num(v, 2)), core: [...e.car.core].map((v) => Math.round(v)), fuel: num(e.car.fuel, 1), ers: Math.round(e.car.ers / 1e4),
      plan: e.plan, stint: e.stint, sectors: e.bestSector.map((v) => num(v)), strikes: e.strikes, owes: [...e.owes].flatMap(([id, t]) => [id, num(t, 2)]),
    })),
    pits: s.entries.filter((e) => e.pilot).map((e) => [e.id, P.indexOf(e.pilot!.phase), num(e.pilot!.work, 2), num(e.pilot!.left, 2), e.pilot!.wait]),
    best: s.bestLap, sectors: s.bestSector.map((v) => num(v)), control: s.control.state,
  };
}

const lap = (old: Lap | null, time: number, valid: boolean, e: Entry): Lap | null => (time <= 0 ? null : old && Math.abs(old.time - time) < 2e-3 ? old : { n: e.laps, time, sectors: [], valid, tyre: e.car.tyre });

/** Puts the server's table into a session that runs in a browser. The clock of `me`, the player's own car, runs ahead and is left alone unless it is far out. */
export function take(s: Session, t: Table, me: number) {
  if (!Array.isArray(t.rows) || t.rows.length !== s.entries.length) return;
  const far = (v: number) => (v < 0 ? Infinity : v);
  // the start runs by itself in every browser at the same tick; what comes later is the server's word
  if (t.phase === "run" || t.phase === "flag" || t.phase === "done") { s.phase = t.phase; s.green = t.green; s.lights = 0; }
  for (const r of t.rows) {
    const e = s.entries[r[0]], f = r[10];
    if (!e) continue;
    e.pos = r[1]; e.laps = r[2]; e.gap = far(r[3]); e.interval = far(r[4]);
    e.car.tyre = COMPOUNDS[r[5]] ?? "MEDIUM"; e.car.age = r[6];
    e.pitStops = r[8]; e.penalty = r[9];
    e.pitRequested = !!(f & 1); e.auto = !!(f & 2); e.away = !!(f & 4); e.out = !!(f & 32);
    e.best = lap(e.best, r[11], true, e); e.last = lap(e.last, r[12], !(f & 64), e);
    e.why = WHY[r[18]] ?? null;
    e.finished = r[13]; e.nextTyre = COMPOUNDS[r[16]] ?? "MEDIUM";
    if (e.id !== me) { e.car.wear.fill(r[7] / 100); e.lapT = r[14]; e.mark = r[15]; e.prog = r[17]; e.timing = !!(f & 8); e.valid = !!(f & 16); }
    else {
      const L = s.track.length;
      if (Math.abs(e.prog - r[17]) > L * 0.5 || Math.abs(e.mark - r[15]) > 1 || (!e.timing && f & 8)) { e.prog = r[17]; e.mark = r[15]; e.lapT = r[14]; e.timing = !!(f & 8); e.trace.fill(0); e.sectors = []; }
      if (e.mark === r[15]) e.valid = !!(f & 16);
    }
  }
  s.order.sort((a, b) => a.pos - b.pos);
  for (const c of t.crews) {
    const e = s.entries[c.id];
    if (!e) continue;
    e.plan = c.plan; e.stint = c.stint; e.bestSector = c.sectors.map(far); e.strikes = c.strikes;
    e.owes.clear();
    for (let k = 0; k + 1 < c.owes.length; k += 2) if (s.entries[c.owes[k]]) e.owes.set(c.owes[k], c.owes[k + 1]);
    if (e.id === me && e.steered) continue; // foreseen, not told
    for (let i = 0; i < 4; i++) { e.car.wear[i] = c.wear[i]; e.car.core[i] = e.car.surf[i] = c.core[i]; }
    e.car.fuel = c.fuel; e.car.ers = c.ers * 1e4;
  }
  for (const e of s.entries) {
    const p = t.pits.find((q) => q[0] === e.id);
    if (!p || !s.lane) { e.pilot = null; continue; }
    e.pilot ??= new Pilot(s.lane, s.garage(e), e.car);
    e.pilot.phase = P[p[1]] ?? "in"; e.pilot.work = p[2]; e.pilot.left = p[3]; e.pilot.wait = p[4];
  }
  s.control.state = t.control;
  s.bestLap = t.best;
  s.bestSector = t.sectors.map(far);
}
