/**
 * The TV director. It knows the whole race in advance, so instead of reacting to
 * a pass it can already be on the right car when the pass begins. It only ever
 * chooses who to show and from where; it never alters what happens.
 */
import type { CircuitModel, LinePoint } from "./circuit";
import { emptySample, type ReplayData } from "./data";
import type { Motion } from "./motion";
import { finishAt, lapAt, pitAt, retiredAt, statusAt } from "./timing";
import type { Manifest, Overtake } from "./types";

export type ShotKind = "tower" | "trackside" | "entry" | "exit" | "heli" | "chase" | "tcam" | "cockpit" | "rear" | "battle" | "cinematic" | "grid" | "orbit";
export type CameraMode = "auto" | "broadcast" | "trackside" | "entry" | "exit" | "battle" | "chase" | "tcam" | "cockpit" | "heli" | "cinematic" | "orbit";

export interface Shot {
  kind: ShotKind;
  car: number;
  other: number | null;
  t0: number;
  t1: number;
  tower: number;
  /** why the director chose it; shown in the UI */
  why: string;
}

export interface Tower { x: number; y: number; z: number; s: number; kind: "high" | "low" | "entry" | "exit"; seen: Uint8Array }

const VIS = 10; // metres between visibility samples

/** Camera positions around the lap: outside of corners and along straights, wherever the view is clear. */
export function placeTowers(c: CircuitModel, solid: { x: number; y: number; r: number; top: number }[], canopy: Float32Array): Tower[] {
  const p = c.centre, n = p.n;
  const clear = (x: number, y: number, z: number, X: number, Y: number, Zt: number) => {
    const d = Math.hypot(X - x, Y - y), steps = Math.ceil(d / 9);
    const g = c.grid;
    for (let i = 1; i < steps; i++) {
      const f = i / steps, a = x + (X - x) * f, b = y + (Y - y) * f, h = z + (Zt - z) * f;
      if (c.ground(a, b) > h - 0.35) return false;
      const gi = Math.round((a - g.x0) / g.step), gj = Math.round((b - g.y0) / g.step);
      if (gi >= 0 && gj >= 0 && gi < g.n && gj < g.m && canopy[gj * g.n + gi] > h) return false;
    }
    for (const b of solid) {
      const f = Math.min(1, Math.max(0, ((b.x - x) * (X - x) + (b.y - y) * (Y - y)) / (d * d)));
      const h = z + (Zt - z) * f;
      if (h < b.top && Math.hypot(x + (X - x) * f - b.x, y + (Y - y) * f - b.y) < b.r * 0.8) return false;
    }
    return true;
  };
  const spots: { i: number; side: 1 | -1; kind: Tower["kind"] }[] = [];
  // corners: local peaks of curvature
  const apex: number[] = [];
  const reach = Math.round(45 / p.step);
  for (let i = 0; i < n; i++) {
    const k = Math.abs(p.k[i]);
    if (k < 0.0045) continue;
    let top = true;
    for (let j = 1; j <= reach && top; j++) if (Math.abs(p.k[(i + j) % n]) > k || Math.abs(p.k[(i - j + n) % n]) >= k) top = false;
    if (top) apex.push(i);
  }
  const step = (m: number) => Math.round(m / p.step);
  for (const i of apex) {
    const out = (p.k[i] > 0 ? -1 : 1) as 1 | -1;
    spots.push({ i: (i + step(26)) % n, side: out, kind: "high" }, { i: (i - step(20) + n) % n, side: out, kind: "entry" }, { i: (i + step(60)) % n, side: out, kind: "exit" }, { i: (i + step(6)) % n, side: -out as 1 | -1, kind: "low" });
  }
  for (let i = 0; i < n; i += step(170)) spots.push({ i, side: c.roomL[i] > c.roomR[i] ? 1 : -1, kind: "high" }, { i: (i + step(80)) % n, side: c.roomL[i] > c.roomR[i] ? 1 : -1, kind: "low" });

  const out: Tower[] = [];
  const count = Math.ceil(p.length / VIS);
  for (const { i, side, kind } of spots) {
    const w = side > 0 ? c.left[i] : c.right[i], room = side > 0 ? c.roomL[i] : c.roomR[i];
    const off = Math.min(kind === "high" ? 12.5 : kind === "low" ? 5 : 8, room);
    const lat = side * (w + off);
    const x = p.x[i] - p.ty[i] * lat, y = p.y[i] + p.tx[i] * lat;
    const near = p.nearest(x, y, 48);
    if (near >= 0 && Math.hypot(p.x[near] - x, p.y[near] - y) < (side > 0 ? c.left[near] : c.right[near]) + 2.5) continue;
    if (c.pit) {
      const q = c.pit.nearest(x, y, 24);
      if (q >= 0 && Math.hypot(c.pit.x[q] - x, c.pit.y[q] - y) < 6) continue;
    }
    if (solid.some((b) => Math.hypot(b.x - x, b.y - y) < b.r * 0.75)) continue;
    const lift = kind === "high" ? 6.5 : kind === "low" ? 0.95 : 2.6;
    const z = Math.max(c.ground(x, y), p.z[i] - 0.4) + lift;
    const seen = new Uint8Array(count);
    let total = 0;
    for (let k = 0; k < count; k++) {
      const j = p.index(Math.round((k * VIS) / p.step));
      const d = Math.hypot(p.x[j] - x, p.y[j] - y);
      if (d < (kind === "low" ? 150 : 420) && clear(x, y, z, p.x[j], p.y[j], p.z[j] + 0.6)) { seen[k] = 1; total++; }
    }
    if (total * VIS > 130) out.push({ x, y, z, s: i * p.step, kind, seen });
  }
  return out;
}

export class Director {
  shot: Shot | null = null;
  mode: CameraMode = "auto";
  /** the car the viewer picked, or null to follow the action */
  focus: number | null = null;
  private last: ShotKind[] = [];
  private seen = new Map<number, number>();
  private probe = emptySample();
  private p: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
  private m: Manifest;
  private passes: Overtake[];
  private lastT = NaN;
  private stamp = "";

  constructor(private data: ReplayData, private c: CircuitModel, private motion: Motion, readonly towers: Tower[]) {
    this.m = data.manifest;
    this.passes = this.m.overtakes.filter((o) => o.kind === "track");
  }

  /** Current shot for time t; `rate` is playback speed, so fast playback holds shots longer in race time. */
  update(t: number, rate: number): { shot: Shot; cut: boolean } {
    const stamp = `${this.mode}|${this.focus}`;
    const jumped = !(t >= this.lastT - 0.5 && t - this.lastT < 3 * Math.max(1, rate));
    const s = this.shot;
    const stale = !s || jumped || stamp !== this.stamp || t >= s.t1 || !this.motion.byNumber.get(s.car)?.shown || !this.holds(s, t);
    this.lastT = t;
    if (!stale) return { shot: s!, cut: false };
    const manual = stamp !== this.stamp;
    this.stamp = stamp;
    this.shot = this.choose(t, Math.max(1, rate), manual || jumped);
    this.last = [this.shot.kind, ...this.last].slice(0, 4);
    this.seen.set(this.shot.car, t);
    return { shot: this.shot, cut: true };
  }

  private sAt(car: number, t: number): number {
    if (!this.data.sample(car, t, this.probe).ok) return -1;
    this.c.centre.project(this.probe.x, this.probe.y, this.p, this.motion.byNumber.get(car)?.i ?? -1, 260);
    return this.p.dist < 45 ? this.p.s : -1;
  }

  private sees(tower: number, car: number, t: number) {
    const s = this.sAt(car, t);
    return s >= 0 && this.towers[tower].seen[Math.min(this.towers[tower].seen.length - 1, Math.floor(s / VIS))] === 1;
  }

  private holds(s: Shot, t: number) {
    return s.tower < 0 || this.sees(s.tower, s.car, t) || t - s.t0 < 1.2;
  }

  /** Who is worth watching for the next few seconds? */
  private story(t: number): { car: number; other: number | null; why: string; hold: number; urgent: boolean; kind?: ShotKind } {
    const m = this.m, name = (n: number) => m.drivers.find((d) => d.number === n)?.code ?? "";
    const order = this.running(t);
    const leader = order[0] ?? m.drivers[0].number;
    if (this.focus === null && t < 1.5) return { car: order[0] ?? leader, other: null, why: "Starting grid", hold: 1.8 - t > 8 ? 7 : Math.max(2, 1.8 - t), urgent: true, kind: "grid" };
    if (this.focus === null && t < 17) return { car: order[Math.min(2, order.length - 1)] ?? leader, other: null, why: "Race start", hold: 17.5 - t, urgent: true, kind: "heli" };
    const status = statusAt(m, t);
    // whoever takes the flag first, even if the stewards changed the result later
    const winner = m.drivers.reduce((a, b) => (finishAt(m, b) < finishAt(m, a) ? b : a));
    if (this.focus === null && finishAt(m, winner) < Infinity) {
      const f = finishAt(m, winner);
      if (t > f - 14 && t < f + 6) return { car: winner.number, other: null, why: "Chequered flag", hold: f + 6 - t, urgent: true, kind: "heli" };
    }
    if (this.focus === null && status === "SC" && (this.motion.byNumber.get(241)?.shown)) {
      const lately = t - (this.seen.get(241) ?? -99) < 40;
      if (!lately) return { car: 241, other: null, why: "Safety car", hold: 9, urgent: false, kind: "heli" };
    }
    if (this.focus === null && (status === "GREEN" || status === "YELLOW")) {
      let best: Overtake | null = null, score = 0;
      for (const o of this.passes) {
        if (o.t < t - 1 || o.t > t + 9 || !this.motion.byNumber.get(o.by)?.shown) continue;
        const v = 30 - (o.pos ?? 20) + (o.t - t < 6 ? 6 : 0);
        if (v > score) { score = v; best = o; }
      }
      if (best) return { car: best.by, other: best.on, why: `${name(best.by)} passes ${name(best.on)}${best.pos ? ` for P${best.pos}` : ""}`, hold: Math.max(4, best.t - t + 2.6), urgent: true };
    }
    if (this.focus === null) {
      for (const d of m.drivers) {
        const p = d.pits.find((q) => q.t > t - 4 && q.t < t + 6 && (q.lane_s ?? 0) < 60);
        const pos = order.indexOf(d.number);
        if (p && pos >= 0 && pos < 6 && t - (this.seen.get(d.number) ?? -99) > 12) return { car: d.number, other: null, why: `${d.code} pits`, hold: 14, urgent: false, kind: "chase" };
      }
      let best = null as null | (typeof m.battles)[number], score = 0;
      for (const b of m.battles) {
        if (t < b.t0 - 1 || t > b.t1 - 5) continue;
        const ca = this.motion.byNumber.get(b.behind), cb = this.motion.byNumber.get(b.ahead);
        if (!ca?.shown || !cb?.shown || ca.inPit || cb.inPit) continue;
        const v = 24 - b.pos - Math.min(20, Math.max(0, 22 - (t - (this.seen.get(b.behind) ?? -99)))) + (ca.aheadM < 25 ? 8 : 0);
        if (v > score) { score = v; best = b; }
      }
      if (best) return { car: best.behind, other: best.ahead, why: `${name(best.ahead)} and ${name(best.behind)} for P${best.pos}`, hold: 8, urgent: false };
    }
    if (this.focus !== null && this.motion.byNumber.get(this.focus)?.shown) {
      const c = this.motion.byNumber.get(this.focus)!;
      const o = this.motion.cars.find((x) => x.shown && x !== c && Math.abs(((x.s - c.s + this.c.centre.length * 1.5) % this.c.centre.length) - this.c.centre.length / 2) < 28 && !x.inPit);
      return { car: this.focus, other: o?.number ?? null, why: `Following ${name(this.focus)}`, hold: 8, urgent: false };
    }
    // nothing pressing: whoever near the front has been off screen longest
    const pool = order.slice(0, 10).filter((n) => !this.motion.byNumber.get(n)?.inPit);
    pool.sort((a, b) => (this.seen.get(a) ?? -999) + order.indexOf(a) * 4 - ((this.seen.get(b) ?? -999) + order.indexOf(b) * 4));
    const car = pool[0] ?? leader;
    return { car, other: null, why: car === leader ? `${name(car)} leads` : `${name(car)}, P${order.indexOf(car) + 1}`, hold: 7.5, urgent: false };
  }

  private running(t: number): number[] {
    const at = (d: Manifest["drivers"][number]) => {
      let pos = d.positions[0]?.[1] ?? 99;
      for (const [pt, p] of d.positions) { if (pt > t) break; pos = p; }
      return pos;
    };
    return this.m.drivers.filter((d) => this.motion.byNumber.get(d.number)?.shown && t < retiredAt(d)).sort((a, b) => at(a) - at(b)).map((d) => d.number);
  }

  private choose(t: number, rate: number, jumped: boolean): Shot {
    const st = this.story(t);
    const car = this.motion.byNumber.get(st.car);
    const pit = !!car?.inPit || (car?.d ? !!pitAt(car.d, t) : false);
    const fixed: Partial<Record<CameraMode, ShotKind>> = { chase: "chase", tcam: "tcam", cockpit: "cockpit", heli: "heli", orbit: "orbit", cinematic: "cinematic", battle: "battle" };
    const sticky = this.mode === "chase" || this.mode === "tcam" || this.mode === "cockpit" || this.mode === "orbit" || this.mode === "heli";
    const hold = (sticky && this.focus !== null ? 60 : st.hold) * (rate > 1 ? Math.sqrt(rate) * 1.4 : 1);
    const mk = (kind: ShotKind, tower = -1, h = hold): Shot => ({ kind, car: st.car, other: st.other, t0: t, t1: t + h, tower, why: st.why });

    const f = fixed[this.mode];
    if (f) {
      if (f === "battle" && st.other === null) return mk("chase");
      if (st.kind === "grid" && f !== "orbit" && t < 0) return mk(f, -1, Math.max(1.5, -t + 2));
      return mk(f);
    }
    if (this.mode === "broadcast" || this.mode === "trackside" || this.mode === "entry" || this.mode === "exit") {
      const kinds: Tower["kind"][] = this.mode === "broadcast" ? ["high"] : this.mode === "trackside" ? ["low", "entry", "exit"] : [this.mode];
      const w = this.tower(st.car, t, kinds, rate);
      if (w) return mk(KIND[this.towers[w.i].kind], w.i, Math.max(hold, w.stay));
      return mk(this.mode === "broadcast" ? "heli" : "chase", -1, 2.5 * rate);
    }

    // auto
    if (st.kind && !(st.kind === "heli" && this.last[0] === "heli" && !st.urgent)) return mk(st.kind);
    if (pit) return mk("chase");
    if (rate > 3) return mk(this.last[0] === "heli" && !jumped ? "chase" : "heli");
    const w = this.tower(st.car, t, st.urgent ? ["high", "entry", "exit"] : ["high", "low", "entry", "exit"], rate);
    const roll = hash(Math.floor(t * 3) + st.car * 13);
    const recent = (k: ShotKind) => this.last.includes(k);
    const oc = st.other === null ? null : this.motion.byNumber.get(st.other);
    if (oc && car && Math.hypot(oc.x - car.x, oc.y - car.y) < 70) {
      if (w && w.stay > 3.5 && this.last[0] !== "tower" && roll < 0.62) return mk(KIND[this.towers[w.i].kind], w.i, Math.max(3.5, Math.min(hold, w.stay)));
      const picks: ShotKind[] = (["battle", "tcam", "heli", "chase", "rear"] as ShotKind[]).filter((k) => !recent(k));
      return mk(picks[Math.floor(roll * picks.length)] ?? "battle", -1, st.urgent ? hold : Math.min(hold, 7));
    }
    if (w && w.stay > 3 && (roll < 0.66 || this.last[0] === "chase" || this.last[0] === "tcam")) return mk(KIND[this.towers[w.i].kind], w.i, Math.min(9 * rate, w.stay));
    const picks: ShotKind[] = (["tcam", "heli", "cinematic", "chase", "cockpit"] as ShotKind[]).filter((k) => !recent(k));
    return mk(picks[Math.floor(roll * picks.length)] ?? "chase", -1, 6.5);
  }

  /** The best fixed camera for a car over the coming seconds. */
  private tower(car: number, t: number, kinds: Tower["kind"][], rate: number) {
    const times = [0, 1, 2, 3, 4, 5, 6.5, 8, 10].map((v) => v * Math.min(rate, 2));
    const pts = times.map((d) => {
      const s = this.sAt(car, t + d);
      return s < 0 ? null : { s, x: this.probe.x, y: this.probe.y };
    });
    let best: { i: number; stay: number; score: number } | null = null;
    this.towers.forEach((w, i) => {
      if (!kinds.includes(w.kind)) return;
      let stay = 0, close = Infinity;
      for (let k = 0; k < pts.length; k++) {
        const q = pts[k];
        if (!q || !w.seen[Math.min(w.seen.length - 1, Math.floor(q.s / VIS))]) break;
        stay = times[k];
        close = Math.min(close, Math.hypot(q.x - w.x, q.y - w.y));
      }
      if (stay < 2.4 || !pts[0]) return;
      const d0 = Math.hypot(pts[0].x - w.x, pts[0].y - w.y);
      const score = Math.min(stay, 7) * 2 - Math.abs(close - (w.kind === "low" ? 9 : 22)) * 0.12 - Math.max(0, d0 - 240) * 0.03 - (d0 < 25 ? 6 : 0) + (w.kind === "high" ? 1.5 : 0) + hash(i * 7 + Math.floor(t / 9)) * 4;
      if (!best || score > best.score) best = { i, stay, score };
    });
    return best as { i: number; stay: number; score: number } | null;
  }

  lapOf(t: number, car: number) {
    const d = this.m.drivers.find((x) => x.number === car);
    return d ? lapAt(d, t).lap : 0;
  }
}

const KIND: Record<Tower["kind"], ShotKind> = { high: "tower", low: "trackside", entry: "entry", exit: "exit" };
const hash = (n: number) => { const s = Math.sin(n * 127.1 + 3.7) * 43758.5453; return s - Math.floor(s); };
