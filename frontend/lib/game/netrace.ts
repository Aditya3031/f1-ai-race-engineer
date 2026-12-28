/**
 * A race online, seen from one player's browser. The server runs the race and has the last
 * word. This browser runs the player's own car at once, some ticks ahead, so that their
 * controls reach the server just in time; when the server's word arrives, the car is put
 * there and the ticks since then are driven again with the controls already sent. All
 * others are carried forward from their last known place to the same moment, so cars that
 * race side by side on the server do so on the screen.
 */
import { Car, idle, STATE, TICK, type Controls } from "./car";
import { HELP } from "./driver";
import { pair } from "./collide";
import { EVERY, quantize, readSnap, wound, writeInputs, type Word } from "./net";
import type { Entry, Note, Session } from "./session";
import { take, type Table } from "./table";

const KEEP = 256;
/** ticks of its controls a player wants the server to have in hand */
const HAND = 2;
/** a jump in a car's place fades by this much with every tick */
const FADE = 0.87;
/** nobody holds the wheel of a car that flies */
const ROLL: Controls = { ...idle(), brake: 0.3 };
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** A place carried forward: speed along the car, across it, turning, and what the brakes or the engine are doing. */
class Way {
  x = 0; y = 0; yaw = 0; u = 0; v = 0; yr = 0; ax = 0; age = 0;
  from(w: Word) {
    const c = Math.cos(w.yaw), s = Math.sin(w.yaw);
    this.x = w.x; this.y = w.y; this.yaw = w.yaw; this.yr = w.yr; this.age = 0;
    this.u = w.vx * c + w.vy * s; this.v = -w.vx * s + w.vy * c;
    this.ax = w.ax;
    return this;
  }
  step() {
    // nobody brakes or turns the same way for long: what is known fades out
    const sure = this.age < 12 ? 1 : this.age < 40 ? 1 - (this.age - 12) / 28 : 0, u = this.u + this.ax * sure * TICK;
    this.age++;
    if (this.age > 90) return this;
    this.u = this.u > 0 ? Math.max(0, u) : u;
    this.yaw += this.yr * sure * TICK;
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    this.x += (this.u * c - this.v * s) * TICK;
    this.y += (this.u * s + this.v * c) * TICK;
    return this;
  }
  carry(ticks: number) { for (let k = 0; k < ticks; k++) this.step(); return this; }
}

/** A car driven elsewhere. */
class Puppet {
  word: Word | null = null;
  tick = 0;
  readonly way = new Way();
  /** what is left of the last jump */
  ex = 0; ey = 0; ea = 0;
  constructor(readonly e: Pick<Entry, "car" | "dead" | "why" | "out" | "ghost" | "pilot">) {}
  /** Off its wheels: the same laws as on the server carry it on from there. */
  private flies(s: Session) {
    const { way } = this, c = this.e.car;
    c.tick(ROLL, HELP, s.track, s.weather, true);
    c.shed.length = 0;
    const n = Math.cos(c.yaw), m = Math.sin(c.yaw);
    way.x = c.x; way.y = c.y; way.yaw = c.yaw; way.yr = c.yr; way.u = c.vx * n + c.vy * m; way.v = -c.vx * m + c.vy * n; way.ax = 0; way.age = 0;
    this.ex = this.ey = this.ea = 0;
  }
  hear(w: Word, tick: number, now: number, s: Session, mine: boolean) {
    const { way, e } = this, first = !this.word, x = way.x + this.ex, y = way.y + this.ey, a = way.yaw + this.ea, c = e.car;
    this.word = w;
    this.tick = tick;
    if (w.dead !== e.dead > 0) { e.dead = w.dead ? s.t : 0; c.dead = w.dead; if (!w.dead) e.why = null; }
    // the player's own car is foreseen, not told
    if (!mine) {
      wound(c, w.harm);
      if (w.knock) [c.hit, c.hitX, c.hitY] = w.knock;
      if (w.fly) {
        c.x = w.x; c.y = w.y; c.z = w.fly.z; c.vx = w.vx; c.vy = w.vy; c.vz = w.fly.vz; c.yaw = w.yaw;
        c.lie(w.fly.q, w.fly.o, w.fly.rest);
        for (let k = Math.max(0, Math.min(60, now - tick)); k > 0; k--) this.flies(s);
        return;
      }
      c.thrown = null;
    }
    way.from(w).carry(Math.max(0, Math.min(60, now - tick)));
    this.ex = x - way.x; this.ey = y - way.y; this.ea = wrap(a - way.yaw);
    if (first || Math.hypot(this.ex, this.ey) > 9) this.ex = this.ey = this.ea = 0;
  }
  /** One tick on, and the car put there. */
  step(s: Session) {
    const w = this.word, c = this.e.car, { way } = this;
    if (!w) return;
    this.e.out = w.out;
    this.e.ghost = w.ghost ? 1 : 0;
    if (c.thrown) { this.flies(s); return; }
    way.step();
    c.hit *= 0.6;
    this.ex *= FADE; this.ey *= FADE; this.ea *= FADE;
    c.x = way.x + this.ex; c.y = way.y + this.ey; c.yaw = way.yaw + this.ea;
    const n = Math.cos(c.yaw), m = Math.sin(c.yaw);
    c.vx = way.u * n - way.v * m; c.vy = way.u * m + way.v * n; c.yr = way.yr;
    c.steer = w.steer; c.rpm = w.rpm; c.gear = w.gear; c.gas = w.gas; c.stop = w.stop; c.flap = w.flap ? 1 : 0;
    c.accX = w.ax; c.accY = w.ay;
    c.slip[0] = c.slip[1] = w.slipF; c.slip[2] = c.slip[3] = w.slipR;
    c.settle(s.track, w.heave, w.pitch, w.roll);
    this.e.pilot?.find(c);
  }
}

export class NetRace {
  /** the first word has come */
  ready = false;
  /** how fast this browser's clock should run to stay the right distance ahead */
  rate = 1;
  /** the player has the wheel, and nobody else */
  driving = false;
  /** how far the server's word was from what had been foreseen for the same tick, m: the last one and the worst of late */
  miss = 0;
  worst = 0;
  /** ticks this browser is ahead of the server's last word */
  lead = 0;
  /** snapshots so far */
  heard = 0;
  /** told by how much the player's car has just been moved, so the picture can glide there: metres, metres, radians */
  onShift: ((x: number, y: number, yaw: number) => void) | null = null;
  readonly puppets: Puppet[];
  /** the safety car, driven by the server like all the others */
  private readonly leader: Puppet | null;
  private readonly ring = Array.from({ length: KEEP }, () => ({ n: -1, ctl: idle(), x: 0, y: 0 }));
  private outbox: Controls[] = [];
  private first = 0;
  private margins: number[] = [];
  private skies = 0;
  private readonly other = new Car();
  private readonly way = new Way();

  constructor(readonly session: Session, readonly me: number, private readonly send: (b: Uint8Array) => void, public ping = 60) {
    this.puppets = session.entries.map((e) => new Puppet(e));
    const sc = session.control.safety;
    this.leader = sc && new Puppet({ car: sc.car, dead: 0, why: null, out: false, ghost: 0, pilot: null });
  }
  get mine() { return this.session.entries[this.me]; }

  /** One sixtieth of a second with these controls. */
  tick(input: Controls) {
    const { session: s, mine } = this;
    if (!this.ready) return;
    s.n++;
    s.t = s.n * TICK;
    this.sky();
    s.start();
    const q = this.ring[s.n % KEEP];
    q.n = s.n;
    quantize(input, q.ctl);
    if (!this.outbox.length) this.first = s.n;
    this.outbox.push({ ...q.ctl });
    for (const p of this.puppets) if (p.e !== mine || !this.driving) p.step(s);
    this.leader?.step(s);
    if (this.driving) { s.control.order(mine, s.t); this.drive(q.ctl, s.n); }
    s.drift(false);
    q.x = mine.car.x; q.y = mine.car.y;
    if (mine.ghost > 0 && this.driving) mine.ghost = Math.max(0, mine.ghost - TICK);
    if (s.phase !== "grid" && s.phase !== "lights") s.clock(mine);
  }
  /** Hands the controls of the last ticks over. */
  flush() {
    if (!this.outbox.length) return;
    this.send(writeInputs(this.first, this.outbox));
    this.outbox = [];
  }

  /** The player's car, one tick, against others where they were in that tick. */
  private drive(c: Controls, n: number) {
    const { session: s, mine } = this, held = s.phase === "grid" || s.phase === "lights" || n * TICK < s.green - TICK / 2;
    Object.assign(mine.ctl, c);
    s.move(mine, held, n * TICK);
    // what breaks is foreseen; what lies on the road is the server's to say
    mine.car.shed.length = 0;
    if (held || mine.ghost > 0) return;
    for (const p of this.leader ? [...this.puppets, this.leader] : this.puppets) {
      if (p.e === mine || !p.word || p.word.out || p.word.ghost || p.word.fly || Math.abs(p.way.x - mine.car.x) + Math.abs(p.way.y - mine.car.y) > 60) continue;
      const w = n === s.n ? p.way : this.way.from(p.word).carry(Math.max(0, Math.min(60, n - p.tick))), o = this.other;
      if (Math.hypot(w.x - mine.car.x, w.y - mine.car.y) > 6.4) continue;
      const a = Math.cos(w.yaw), b = Math.sin(w.yaw);
      o.x = w.x; o.y = w.y; o.z = mine.car.z; o.yaw = w.yaw; o.yr = w.yr; o.vx = w.u * a - w.v * b; o.vy = w.u * b + w.v * a; o.fuel = mine.car.fuel; o.hit = 0;
      wound(o, p.word.harm);
      pair(mine.car, o);
    }
  }
  /** Rain and drying follow the plan both sides know. */
  private sky() { const { session: s } = this; while ((this.skies + 1) * 60 <= s.n) { this.skies++; s.weather.step(1, s.entries.length * 0.7); } }

  /** A snapshot has arrived. */
  hear(b: Uint8Array) {
    const m = readSnap(b), { session: s, mine } = this, count = s.entries.length;
    if (!m || m.cars.length < count || m.cars.length > count + 1) return;
    this.heard++;
    const jump = (n: number) => { s.n = n; s.t = n * TICK; this.margins = []; this.outbox = []; };
    if (!this.ready) { this.ready = true; jump(m.tick + Math.ceil(this.ping / 2000 / TICK) + HAND + EVERY); this.sky(); if (s.phase === "grid" && m.phase !== "grid") while (s.phase === "grid") { s.t = Math.max(s.t, 3.5); s.start(); s.t = s.n * TICK; } }
    if (m.phase === "flag" || m.phase === "done" || (m.phase === "run" && s.phase !== "run" && s.n - m.tick < 1)) s.phase = m.phase;
    // stay so far ahead that the controls are there when their tick comes, and no further
    this.margins.push(m.margin);
    if (this.margins.length > 40) this.margins.shift();
    const low = Math.min(...this.margins), n = this.margins.length;
    if (n >= 8 && low < -10) jump(s.n + HAND - low);
    else if (n >= 8 && low > 40) jump(Math.max(m.tick + 1, s.n - (low - HAND - 2)));
    else this.rate = n < 8 ? 1 : 1 + Math.max(-0.03, Math.min(0.04, (HAND + 0.5 - low) * 0.008));
    this.lead = s.n - m.tick;

    const c = mine.car, was = this.driving, x = c.x, y = c.y, a = c.yaw;
    this.driving = m.steered;
    this.puppets.forEach((p, i) => p.hear(m.cars[i], m.tick, s.n, s, i === this.me && m.steered));
    const sc = s.control.safety, lead = m.cars[count] as Word | undefined;
    if (sc && this.leader) {
      sc.shown = !!lead; sc.lamps = !!lead?.robot; sc.gone = !!lead && !lead.pit;
      if (lead) this.leader.hear(lead, m.tick, s.n, s, false); else this.leader.word = null;
    }
    mine.drsOk = m.drsOk;
    if (!m.own) return;
    if (m.ghost && mine.ghost <= 0) mine.ghost = 1; else if (!m.ghost) mine.ghost = 0;
    mine.auto = false; mine.away = false; mine.pilot = null; mine.finished = 0;
    c.load_(m.own);
    [mine.ai.off, mine.ai.rate, c.tow, c.down] = [m.own[STATE], m.own[STATE + 1], m.own[STATE + 2], m.own[STATE + 3]];
    const then = this.ring[m.tick % KEEP];
    if (was && then.n === m.tick) { this.miss = Math.hypot(then.x - c.x, then.y - c.y); this.worst = Math.max(this.miss, this.worst * 0.995); }
    if (c.mid.i < 0 || Math.abs(c.px - x) + Math.abs(c.py - y) > 40) for (const t of [...c.on, c.mid]) t.i = -1;
    s.track.probe(c.px, c.py, c.mid);
    for (let k = m.tick + 1; k <= s.n; k++) {
      const q = this.ring[k % KEEP];
      s.control.order(mine, k * TICK, null, false);
      if (q.n === k) this.drive(q.ctl, k); else this.drive(this.ring[(k - 1 + KEEP) % KEEP].ctl, k);
      q.x = c.x; q.y = c.y;
    }
    if (was) this.onShift?.(x - c.x, y - c.y, wrap(a - c.yaw));
    else { const p = this.puppets[this.me]; this.onShift?.(p.way.x + p.ex - c.x, p.way.y + p.ey - c.y, wrap(p.way.yaw + p.ea - c.yaw)); }
  }

  table(t: Table) { take(this.session, t, this.me); }

  /** What happened, as the server saw it. The player's own car gets its lap times from here. */
  note(n: Note) {
    if (n.kind === "part") { this.session.lay(n, Math.max(0, this.session.n - Math.round(n.t / TICK))); return; }
    if (n.kind === "gone") { const { loose } = this.session, k = loose.findIndex((l) => l.id === n.id); if (k >= 0) loose.splice(k, 1); return; }
    if (n.kind === "control") { this.session.control.hear(n.flag, n.t, !!n.ending); return; }
    if (!("car" in n)) { if (n.kind === "flag" && this.session.phase === "run") this.session.phase = "flag"; return; }
    const e = this.session.entries[n.car];
    if (!e) return;
    if (n.kind === "lap") {
      e.last = n.lap;
      if (n.best) { e.best = n.lap; if (e === this.mine) e.bestTrace = e.mark > n.lap.n ? e.done : e.trace.slice(); }
      if (n.overall) this.session.bestLap = { car: n.car, time: n.lap.time };
      if (e === this.mine && e.mark === n.lap.n + 1) e.lapT = n.at;
    } else if (n.kind === "pit") {
      e.nextTyre = n.tyre;
      if (n.state === "called") e.pitRequested = true;
      else if (n.state === "cancelled" || n.state === "served") e.pitRequested = false;
      else if (n.state === "auto") e.auto = true;
    } else if (n.kind === "launch") e.launch = n.v;
    else if (n.kind === "dead") e.why = n.why;
    else if (n.kind === "invalid") e.valid = false;
    else if (n.kind === "swap") e.owes.set(n.other, n.t);
  }
}
