/**
 * Moments worth seeing again: the start, places won, crashes, the flag. Nothing is filmed. A note of the
 * whole race from just before the moment is kept, and what the player did with the controls after it. Put
 * back and driven on from there the race does exactly the same once more, and can be watched from anywhere.
 */
import { idle, TICK, type Assists, type Controls } from "./car";
import { restore, type Rewind, type Shot } from "./rewind";
import type { Entry, Note, Session } from "./session";

/** what a player does besides driving, or another choice of help with it */
export type Act = "rescue" | "pit" | "tyre" | Assists;
interface Hand { n: number; ctl: Controls; acts: Act[]; /** the computer drove for the player */ auto: boolean }
/** ticks of controls that are kept: a little more than the notes reach back */
const LONG = 1620;

export type Cam = "tv" | "close" | "tcam" | "chase" | "grid";
/** One look at it: race time from and to, from where, how fast, and between which times slower. */
export interface Pass { from: number; to: number; cam: Cam; pace: number; slow?: [number, number, number]; shot: Shot }
export interface Clip {
  kind: "start" | "place" | "crash" | "flag" | "last";
  title: string;
  /** the car to look at, who else was in it, when it happened, and until when it goes on */
  car: number;
  other?: number;
  at: number;
  to: number;
  worth: number;
  passes: Pass[];
  hands: Hand[];
  /** the way of that car around the moment: x, y ten times a second, and the time of the first */
  path: number[];
  since: number;
}

const nth = (n: number) => `P${n}`;
const CRASHED = new Set(["wheel", "wing", "over", "bent"]);

/** Does to the session what the player did in the tick that comes. */
export function perform(s: Session, e: Entry, a: Act) { if (typeof a === "object") e.assists = a; else if (a === "rescue") s.rescue(e); else if (a === "pit") s.requestPit(e); else s.nextCompound(e); }

export class Book {
  readonly clips: Clip[] = [];
  /** the player's last crash */
  crash: Clip | null = null;
  private readonly open: Clip[] = [];
  private readonly ring: Hand[] = Array.from({ length: LONG }, () => ({ n: -1, ctl: idle(), acts: [], auto: false }));
  private acts: Act[] = [];
  private readonly hits: Float64Array;
  /** the player's place at the last look, who was in front, and a place just won that still has to be held */
  private pos = 0;
  private front = -1;
  private won: { at: number; other: number; pos: number } | null = null;
  /** where every car was, ten times a second, 25 seconds long */
  private readonly way: Float32Array;
  private readonly cells = 260;

  constructor(private readonly s: Session, private readonly me: number, private readonly rewind: Rewind) {
    this.hits = new Float64Array(s.entries.length);
    this.way = new Float32Array(this.cells * s.entries.length * 2);
  }
  private get mine() { return this.s.entries[this.me]; }

  act(a: Act) { this.acts.push(a); perform(this.s, this.mine, a); }
  /** Right before a tick, when the controls for it are set. */
  hand(auto = false) {
    const n = this.s.n + 1, h = this.ring[n % LONG];
    h.n = n;
    h.auto = auto;
    Object.assign(h.ctl, this.mine.ctl);
    h.acts = this.acts.length ? this.acts.splice(0) : NONE;
  }
  private hands(from: number, to: number) {
    const out: Hand[] = [];
    for (let n = from; n <= to; n++) { const h = this.ring[n % LONG]; if (h.n !== n) break; out.push({ ...h, ctl: { ...h.ctl } }); }
    return out;
  }

  private begin(kind: Clip["kind"], title: string, car: number, at: number, to: number, worth: number, looks: Omit<Pass, "shot">[]) {
    const passes: Pass[] = [];
    for (const l of looks) {
      // right after the beginning there is less to look back at
      const shot = this.rewind.near(l.from) ?? this.rewind.near(0, true);
      if (shot && shot.t < l.to - 0.6) passes.push({ ...l, from: Math.max(l.from, shot.t), shot });
    }
    if (!passes.length) return null;
    const c: Clip = { kind, title, car, at, to, worth, passes, hands: [], path: [], since: 0 };
    this.open.push(c);
    return c;
  }
  /** It is over: keep what the player did, and drop the least interesting one when there are too many. */
  private close(c: Clip, now: number) {
    if (c.kind === "crash") c.title = this.call(c);
    c.to = Math.min(c.to, now);
    for (const p of c.passes) p.to = Math.min(p.to, c.to);
    c.hands = this.hands(Math.round(Math.min(...c.passes.map((p) => p.shot.t)) / TICK) + 1, Math.round(c.to / TICK) + 2);
    const { cells, way } = this, N = this.s.entries.length, a = Math.max(0, Math.floor((c.at - 1.2) * 10), Math.floor(now * 10) - cells + 2), b = Math.floor(c.to * 10);
    c.since = a / 10;
    c.path = [];
    for (let k = a; k <= b; k++) { const o = ((k % cells) * N + c.car) * 2; c.path.push(way[o], way[o + 1]); }
    return c;
  }

  hear(n: Note) {
    const { s, me } = this;
    if (n.kind === "go") this.begin("start", "The start", me, s.green, s.green + 11, 6, [{ from: s.green - 1.6, to: s.green + 4.6, cam: "grid", pace: 1 }, { from: s.green + 4.6, to: s.green + 11, cam: "tv", pace: 1 }]);
    else if (n.kind === "finish" && n.car === me && s.setup.mode === "race") this.begin("flag", this.mine.pos === 1 ? "You win the race" : `${nth(this.mine.pos)} at the flag`, me, s.t, s.t + 2.6, 9, [{ from: s.t - 5, to: s.t + 2.6, cam: "tv", pace: 1, slow: [s.t - 0.5, s.t + 0.7, 0.35] }]);
    else if (n.kind === "dead" && CRASHED.has(n.why)) this.smash(s.entries[n.car], 6);
  }

  /** Contact, or a real crash? */
  private call({ car, other }: Clip) {
    const { s, me } = this, e = s.entries[car], o = other === undefined ? null : s.entries[other], out = e.dead > 0, name = e.racer.name;
    if (car === me) return out ? "Your crash" : o ? `Contact with ${o.racer.name}` : "You hit the wall";
    return out ? `${name} crashes` : o ? `${name} and ${other === me ? "you" : o.racer.name} touch` : `${name} hits the wall`;
  }

  /** A blow of `v` m/s, or something that ends a race. */
  private smash(e: Entry, v: number) {
    const { s, me } = this, t = s.t, near = this.open.find((c) => c.kind === "crash" && t - c.at < 9 && (c.car === e.id || Math.hypot(s.entries[c.car].car.x - e.car.x, s.entries[c.car].car.y - e.car.y) < 45));
    if (near) {
      // still the same accident
      near.to = Math.min(near.at + 9, Math.max(near.to, t + 2.8));
      near.passes[0].to = near.to;
      near.worth += v * 0.12;
      if (e.id === me && near.car !== me) { near.other = near.car; near.car = me; near.worth += 4; }
    } else {
      const own = e.id === me, c = this.begin("crash", "", e.id, t, t + 3.4, (own ? 7 : 2) + v * 0.2, [
        { from: t - 4, to: t + 3.4, cam: "tv", pace: 1 },
        { from: t - 0.85, to: t + 2.3, cam: "close", pace: 0.6, slow: [t - 0.3, t + 1.2, 0.2] },
        { from: t - 1.3, to: t + 1.1, cam: "tcam", pace: 0.55, slow: [t - 0.15, t + 0.8, 0.25] },
      ]), by = s.entries.filter((o) => o !== e && !o.out && Math.hypot(o.car.x - e.car.x, o.car.y - e.car.y) < 7).sort((a, b) => b.car.hit - a.car.hit)[0];
      if (c && by) c.other = by.id;
    }
  }

  /** After every tick, and after the note of it. */
  take() {
    const { s, hits, way, cells } = this, { entries: E } = s, race = s.setup.mode === "race";
    if (s.n % 6 === 0) { const k = Math.round(s.t * 10) % cells; for (const e of E) { const o = (k * E.length + e.id) * 2; way[o] = e.car.x; way[o + 1] = e.car.y; } }
    if (s.phase === "grid" || s.phase === "lights") return;
    for (const e of E) {
      const v = e.out ? 0 : e.car.hit;
      if (v > hits[e.id] + 0.5 && v > (e.id === this.me ? 4.5 : 9)) this.smash(e, v);
      hits[e.id] = v;
    }
    if (race && s.n % 6 === 0) this.places();
    for (let k = this.open.length - 1; k >= 0; k--) {
      const c = this.open[k];
      if (s.t < c.to) continue;
      this.open.splice(k, 1);
      this.clips.push(this.close(c, s.t));
      if (c.kind === "crash" && c.car === this.me) this.crash = c;
      if (this.clips.length > 12) this.clips.splice(this.clips.indexOf(this.clips.reduce((a, b) => (b.worth < a.worth ? b : a))), 1);
    }
  }

  /** Passed somebody on the road, and still in front of them two seconds later. */
  private places() {
    const { s } = this, me = this.mine, was = this.pos, front = this.front;
    this.pos = me.pos;
    this.front = me.pos > 1 ? s.order[me.pos - 2].id : -1;
    if (me.retired || me.finished || me.pilot || s.t < s.green + 10 || s.control.flag !== "green") { this.won = null; return; }
    if (was && me.pos === was - 1 && front >= 0) {
      const o = s.entries[front];
      if (!o.retired && !o.pilot && !o.finished && !o.limping && Math.hypot(o.car.x - me.car.x, o.car.y - me.car.y) < 28) this.won = { at: s.t, other: front, pos: me.pos };
    }
    const w = this.won;
    if (!w || s.t - w.at < 2) return;
    this.won = null;
    if (me.pos > w.pos || this.open.some((c) => c.kind !== "start")) return;
    this.begin("place", `Past ${s.entries[w.other].racer.name} for ${nth(w.pos)}`, this.me, w.at, s.t + 0.6, 3 + (20 - w.pos) * 0.12, [{ from: w.at - 3.4, to: s.t + 0.6, cam: "tv", pace: 1 }]);
  }

  /** The clock has been turned back to `t`: what came later never happened. */
  forget(t: number) {
    for (const list of [this.clips, this.open]) for (let k = list.length - 1; k >= 0; k--) if (list[k].to > t || list[k].at > t) list.splice(k, 1);
    if (this.crash && this.crash.at > t) this.crash = [...this.clips].reverse().find((c) => c.kind === "crash" && c.car === this.me) ?? null;
    this.won = null;
    this.acts = [];
    this.pos = 0;
  }

  /** The player's crash of a moment ago, also while it is still going on; null when there was none, or it was long ago. */
  lastCrash(): Clip | null {
    const now = this.open.find((c) => c.kind === "crash" && c.car === this.me);
    if (now && this.s.t - now.at > 0.8) return this.close({ ...now, passes: now.passes.map((p) => ({ ...p })) }, this.s.t);
    return this.crash;
  }
  /** What has just happened, whatever it was. */
  lately(seconds: number): Clip | null {
    const { t } = this.s, shot = this.rewind.near(Math.max(0, t - seconds)) ?? this.rewind.near(1e9, true);
    if (!shot || t - shot.t < 1) return null;
    return this.close({ kind: "last", title: "The last seconds", car: this.me, at: t, to: t, worth: 0, passes: [{ from: shot.t, to: t, cam: "tv", pace: 1, shot }], hands: [], path: [], since: 0 }, t);
  }
  /** The best of the race, in the order in which it happened. */
  reel(): Clip[] { return [...this.clips].sort((a, b) => b.worth - a.worth).slice(0, 7).sort((a, b) => a.at - b.at); }
}
const NONE: Act[] = [];

/** Drives a moment once more, tick by tick. Whoever starts this keeps a note of the present, to put it back afterwards. */
export class Film {
  private next = 0;
  private hands: Hand[] = [];
  /** nothing further is known */
  dry = false;
  constructor(private readonly s: Session, private readonly me: number) {}
  open(clip: Clip, pass: Pass) {
    restore(pass.shot.what);
    this.hands = clip.hands;
    this.next = 0;
    this.dry = false;
    while (this.s.t < pass.from - TICK / 2 && this.step());
  }
  step() {
    const { s, hands } = this, n = s.n + 1, me = s.entries[this.me];
    while (this.next < hands.length && hands[this.next].n < n) this.next++;
    const h = hands[this.next];
    if (h?.n !== n) { this.dry = true; return false; }
    for (const a of h.acts) perform(s, me, a);
    if (h.auto) me.ai.drive(me.car);
    Object.assign(me.ctl, h.ctl);
    s.step();
    // it has all been told before
    s.notes.length = 0;
    return true;
  }
}
