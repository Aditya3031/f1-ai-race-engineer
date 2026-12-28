/** Writes down how every car drives its laps, so that two of them can be laid over each other: speed, throttle and brake, and time, every few metres. */
import type { Session } from "./session";

export const CELL = 20;
export interface Trace { time: number; lap: number; v: Float32Array; gas: Float32Array; stop: Float32Array; t: Float32Array }
class Reel {
  now: Trace;
  best: Trace | null = null;
  last: Trace | null = null;
  /** a finished lap the timing sheet has not confirmed yet */
  open: Trace | null = null;
  s = -1;
  began = -1;
  cell = -1;
  constructor(readonly n: number) { this.now = this.blank(); }
  blank(): Trace { return { time: 0, lap: 0, v: new Float32Array(this.n), gas: new Float32Array(this.n), stop: new Float32Array(this.n), t: new Float32Array(this.n) }; }
}

export class Tape {
  private readonly reels: Reel[];
  readonly n: number;
  constructor(private readonly session: Session) {
    this.n = Math.ceil(session.track.length / CELL);
    this.reels = session.entries.map(() => new Reel(this.n));
  }
  /** After every tick. */
  take() {
    const { session: s } = this;
    s.entries.forEach((e, i) => {
      const r = this.reels[i], at = e.car.mid.s, was = r.s;
      // the timing sheet decides which laps count; online it comes a moment later
      if (r.open && e.last && Math.abs(e.last.time - r.open.time) < 0.08) { if (e.last.valid && (!r.best || r.open.time < r.best.time)) r.best = r.open; r.open = null; }
      r.s = at;
      if (e.out || was < 0) return;
      const step = s.track.gap(was, at);
      if (Math.abs(step) > 12) { r.began = -1; return; } // put somewhere else
      if (step > 0 && at < was) {
        const over = at / Math.max(0.05, step) / 60, t = s.t - over;
        if (r.began >= 0 && r.cell >= this.n - 2) {
          r.now.time = t - r.began;
          r.now.lap = e.laps;
          r.last = r.open = r.now;
          r.now = r.blank();
        }
        r.began = t;
        r.cell = -1;
      }
      if (r.began < 0) return;
      const c = Math.min(this.n - 1, Math.floor(at / CELL));
      for (let k = r.cell + 1; k <= c; k++) { r.now.v[k] = e.car.speed; r.now.gas[k] = e.car.gas; r.now.stop[k] = e.car.stop; r.now.t[k] = s.t - r.began; }
      if (c > r.cell) r.cell = c;
    });
  }
  /** for turning back the clock: what changes, and the laps, which are only ever written on from where they are */
  get roots(): object[] { return this.reels; }
  *still() { for (const { now, best, last, open } of this.reels) for (const t of [now, best, last, open]) if (t) yield t; }
  best(i: number) { return this.reels[i]?.best ?? null; }
  last(i: number) { return this.reels[i]?.last ?? null; }
}
