/**
 * Reads what the game needs to know about a circuit out of the recorded race:
 * grid position, timing lines, DRS zones, pit lane limits, and the speed of the
 * fastest lap (to compare the game's car with).
 *
 *   node server/build.mjs run scripts/game/circuit_facts.ts 2025 4 [out.json]
 */
import "./node_fetch";
import { writeFileSync } from "node:fs";
import { CircuitModel, type LinePoint } from "@/lib/replay/circuit";
import { emptySample, ReplayData } from "@/lib/replay/data";
import { airAt } from "@/lib/replay/timing";

const [year, round, out] = process.argv.slice(2);
const data = await ReplayData.load(Number(year), Number(round), () => {});
const m = data.manifest, c = new CircuitModel(data.circuit, 12), n = c.centre.n, L = c.centre.length;
const s = emptySample(), p: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];

// grid
let gridS = -8, front = -Infinity, side = 0;
for (const d of m.drivers) {
  if (!d.grid || !data.sample(d.number, -1.5, s).ok) continue;
  c.centre.project(s.x, s.y, p);
  const rel = p.s > L / 2 ? p.s - L : p.s, est = rel + (d.grid - 1) * 8;
  if (Math.abs(rel) > 400) continue;
  if (d.grid === 1) front = est; else if (front === -Infinity && d.grid < 6) gridS = est;
}
if (front > -Infinity) gridS = front;
side = c.lineLat[c.centre.index(Math.round((gridS + L) / c.centre.step))] >= 0 ? 1 : -1;

// timing lines, DRS and the fastest lap: go through the whole race once
const seen = new Float32Array(n), drs = new Float32Array(n), s1: number[] = [], s2: number[] = [], limIn: number[] = [], limOut: number[] = [], lane: number[] = [];
let best = { t: Infinity, code: "", lap: 0, n: 0, from: 0 };
for (const d of m.drivers) for (let i = 1; i + 1 < d.lap_start.length; i++) {
  const t = d.lap_start[i + 1] - d.lap_start[i];
  if (t < best.t) best = { t, code: d.code, lap: i + 1, n: d.number, from: d.lap_start[i] };
}
const unwrap = (v: number, near: number) => (v - near > L / 2 ? v - L : near - v > L / 2 ? v + L : v);
for (let t0 = 20; t0 < m.t_max; t0 += m.chunk_s) {
  await data.ensure(t0);
  const end = Math.min(m.t_max, m.t_min + (Math.floor((t0 - m.t_min) / m.chunk_s) + 1) * m.chunk_s);
  for (const d of m.drivers) {
    let hint = -1;
    for (let t = t0; t < end; t += 0.25) {
      if (!data.sample(d.number, t, s).ok || s.speed < 60) continue;
      c.centre.project(s.x, s.y, p, hint, 80);
      if (p.dist > 25) { hint = -1; continue; }
      hint = p.i;
      seen[p.i]++;
      if (s.drs) drs[p.i]++;
    }
    d.lap_start.forEach((a, i) => {
      const x = d.sectors[i];
      if (!x || a < t0 || a + 200 > end) return;
      for (const [to, at] of [[s1, x[0]], [s2, x[0] !== null && x[1] !== null ? x[0] + x[1] : null]] as const) {
        if (at === null || !data.sample(d.number, a + at, s).ok || s.speed < 80) continue;
        c.centre.project(s.x, s.y, p);
        to.push(p.s);
      }
    });
    if (c.pit) for (const q of d.pits) {
      if (q.t < t0 || q.t + 60 > end || (q.lane_s ?? 99) > 40) continue;
      let a = -1, b = -1;
      for (let t = q.t - 6; t < q.t + (q.lane_s ?? 25) + 6; t += 0.1) {
        if (!data.sample(d.number, t, s).ok) continue;
        c.pit.project(s.x, s.y, p);
        if (p.dist > 7) continue;
        if (s.speed < 83) { if (a < 0) a = p.s; b = p.s; }
      }
      if (a >= 0) { limIn.push(a); limOut.push(b); lane.push(q.lane_s ?? 0); }
    }
  }
}
const zones: number[][] = [];
const share = Array.from({ length: n }, (_, i) => { let a = 0, b = 0; for (let j = -4; j <= 4; j++) { a += drs[(i + j + n) % n]; b += seen[(i + j + n) % n]; } return b ? a / b : 0; });
const top = Math.max(...share);
for (let i = 0, on = -1; i <= n; i++) {
  const v = i < n && share[i] > top * 0.3 && top > 0.04;
  if (v && on < 0) on = i;
  if (!v && on >= 0) { if ((i - on) * c.centre.step > 120) zones.push([Math.round(on * c.centre.step), Math.round(i * c.centre.step), Math.round(share[(on + i) >> 1] * 100)]); on = -1; }
}

// the fastest lap, by distance
await data.ensure(best.from);
await data.ensure(best.from + best.t);
const N = Math.round(L / 10), speed: number[] = Array(N).fill(0), thr: number[] = Array(N).fill(0), brk: number[] = Array(N).fill(0), cnt = Array(N).fill(0);
for (let t = best.from; t < best.from + best.t; t += 0.02) {
  if (!data.sample(best.n, t, s).ok) continue;
  c.centre.project(s.x, s.y, p);
  const k = Math.min(N - 1, Math.floor((p.s / L) * N));
  speed[k] += s.speed; thr[k] += s.throttle; brk[k] += s.brake ? 1 : 0; cnt[k]++;
}
for (let k = 0; k < N; k++) if (cnt[k]) { speed[k] /= cnt[k]; thr[k] /= cnt[k]; brk[k] /= cnt[k]; } else { speed[k] = speed[k - 1] ?? 200; thr[k] = thr[k - 1] ?? 0; brk[k] = brk[k - 1] ?? 0; }

const facts = {
  key: c.file.key, name: c.file.name, length: Math.round(L), stations: n, gridS: +gridS.toFixed(1), poleSide: side,
  sectors: [Math.round(median(s1.map((v) => unwrap(v, s1[0]))) ), Math.round(median(s2.map((v) => unwrap(v, s2[0]))))], counted: [s1.length, s2.length],
  drs: zones, drsTop: +top.toFixed(3),
  pitLength: c.pit ? Math.round(c.pit.length) : 0, limit: limIn.length ? [Math.round(median(limIn)), Math.round(median(limOut))] : null, lane: lane.length ? +median(lane).toFixed(1) : null,
  boxes: m.boxes, best: { t: +best.t.toFixed(3), code: best.code, lap: best.lap }, air: airAt(m, best.from), weather: m.weather[0],
  width: [Math.min(...c.left.map((v, i) => v + c.right[i])).toFixed(1), median([...c.left].map((v, i) => v + c.right[i])).toFixed(1)],
  z: [Math.min(...c.centre.z).toFixed(1), Math.max(...c.centre.z).toFixed(1)],
};
console.log(JSON.stringify(facts));
if (out) writeFileSync(out, JSON.stringify({ ...facts, speed: speed.map((v) => Math.round(v)), throttle: thr.map((v) => Math.round(v)), brake: brk.map((v) => +v.toFixed(2)) }));
