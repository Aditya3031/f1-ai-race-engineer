/**
 * Turning back the clock, for a session on this computer. A note is taken of what every object of the
 * session holds: its numbers, its lists, and which other objects it points to. Putting that back
 * makes the session exactly what it was then, down to the next thing that will go wrong for
 * somebody, and the race goes on from there as if the rest had never happened.
 */
import { TICK } from "./car";
import type { Session } from "./session";

/** ticks between two notes, and how many are kept */
export const EVERY = 12, MOST = 125;
/** lists longer than this belong to the circuit, and that never changes */
const MAP = 600;

type Held = [object, unknown];
export interface Shot { t: number; what: Held[] }
type Numbers = Float64Array;

/** What everything that can be reached from these holds, without going into what is in `still`. */
export function shoot(roots: object[], still: Set<object>): Held[] {
  const seen = new Set<object>(roots), left = [...roots], out: Held[] = [];
  const look = (v: unknown) => {
    if (v === null || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    if (!still.has(v) && !(ArrayBuffer.isView(v) && (v as Numbers).length > MAP)) left.push(v);
  };
  for (let o = left.pop(); o; o = left.pop()) {
    if (ArrayBuffer.isView(o)) out.push([o, (o as Numbers).slice()]);
    else if (Array.isArray(o)) { const c = o.slice() as unknown[]; out.push([o, c]); for (const v of c) look(v); }
    else if (o instanceof Map) { const c = [...o] as [unknown, unknown][]; out.push([o, c]); for (const [k, v] of c) { look(k); look(v); } }
    else if (o instanceof Set) { const c = [...o] as unknown[]; out.push([o, c]); for (const v of c) look(v); }
    else { const c = { ...o } as Record<string, unknown>; out.push([o, c]); for (const k in c) look(c[k]); }
  }
  return out;
}
export function restore(what: Held[]) {
  for (const [o, c] of what) {
    if (ArrayBuffer.isView(o)) (o as Numbers).set(c as Numbers);
    else if (Array.isArray(o)) { const a = c as unknown[]; o.length = a.length; for (let i = 0; i < a.length; i++) o[i] = a[i]; }
    else if (o instanceof Map) { o.clear(); for (const [k, v] of c as [unknown, unknown][]) o.set(k, v); }
    else if (o instanceof Set) { o.clear(); for (const v of c as unknown[]) o.add(v); }
    else Object.assign(o, c);
  }
}

export class Rewind {
  private readonly shots: Shot[] = [];
  private readonly still: Set<object>;
  /** how often it has been used */
  used = 0;
  /** things outside the session that follow it, such as what the engineer has said */
  readonly also = new Set<object>();

  /** `most`: how often it may be used; `tape`: the recorded laps, and what in them never changes again */
  constructor(private readonly s: Session, readonly most = Infinity, private readonly tape: { roots: object[]; still(): Iterable<object> } | null = null) {
    this.still = new Set<object>([s.track, s.setup, s.ideal, s.weather.plan, ...s.entries.map((e) => e.racer), ...(s.lane ? [s.lane] : [])]);
  }
  /** seconds that can be turned back */
  get reach() { return this.shots.length ? this.s.t - this.shots[0].t : 0; }
  get left() { return this.most - this.used; }

  private note(): Shot {
    const { s, still, tape } = this;
    // laps that are done stay as they are
    for (const e of s.entries) for (const l of e.log) still.add(l);
    if (tape) for (const o of tape.still()) still.add(o);
    return { t: s.t, what: shoot([s, ...(tape?.roots ?? []), ...this.also], still) };
  }
  /** Everything as it is at this moment. */
  now() { return this.note(); }
  /** The last note from before `t`; with `first` the oldest there is. */
  near(t: number, first = false): Shot | null {
    if (first) return this.shots[0] ?? null;
    for (let k = this.shots.length - 1; k >= 0; k--) if (this.shots[k].t <= t + 1e-6) return this.shots[k];
    return null;
  }
  /** After every tick. */
  take() {
    if (this.s.n % EVERY) return;
    this.shots.push(this.note());
    if (this.shots.length > MOST) this.shots.shift();
  }
  /** The way back starts from this very moment. */
  begin() { const last = this.shots.at(-1); if (!last || this.s.t - last.t > TICK / 2) this.shots.push(this.note()); }
  /** One note back. The one that has been put back is kept, for going on from it. False: this is as far as it goes. */
  back() {
    if (this.shots.length < 2) return false;
    this.shots.pop();
    restore(this.shots[this.shots.length - 1].what);
    return true;
  }
}
