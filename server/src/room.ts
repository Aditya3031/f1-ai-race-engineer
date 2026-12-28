/**
 * One lobby and the races driven from it. The race is the same `Session` the browser runs
 * when somebody plays alone; here it takes everybody's controls and its result is final.
 */
import { idle, TICK, type Controls } from "@/lib/game/car";
import { EVERY, readInputs, writeCars, writeSnap } from "@/lib/game/net";
import { sessionFor, START, type Options } from "@/lib/game/options";
import { clean } from "@/lib/game/prefs";
import { enter, legsOf, over, roundOptions, type Season } from "@/lib/game/season";
import { Session, type Entry, type Note } from "@/lib/game/session";
import { tableOf } from "@/lib/game/table";
import { PHRASES, type Ask, type Kind, type Listed, type Member, type Room as View, type State } from "@/lib/game/talk";
import { mateOf, racer, RACERS } from "@/lib/game/teams";
import { COMPOUNDS } from "@/lib/game/tyres";
import { classify, LEGS } from "@/lib/game/weekend";
import type { Books } from "./books";
import type { Link } from "./link";
import { trackOf } from "./tracks";

const RING = 256;
/** how long the server waits, s */
const COUNT = 3, LOADING = 90, HOLD_LOBBY = 45, HOLD_RACE = 300;

class Guest {
  link: Link | null;
  help: Member["help"] = "easy";
  tyre: Member["tyre"] = null;
  /** how the others see this car; the race is the same for every model */
  car = "team";
  ready = false;
  loaded = false;
  menu = false;
  /** when the connection went, ms */
  gone = 0;
  entry: Entry | null = null;
  /** controls that are due, by tick */
  readonly ring: { n: number; ctl: Controls }[] = Array.from({ length: RING }, () => ({ n: -1, ctl: idle() }));
  newest = 0;
  missed = 0;
  said = 0;
  constructor(readonly id: string, public name: string, link: Link, public driver: number) { this.link = link; }
}

export class Room {
  state: State = "lobby";
  readonly people: Guest[] = [];
  options: Options;
  season: Season | null = null;
  part = 0;
  grid: number[] | null = null;
  session: Session | null = null;
  /** when the state began, and when the next tick is due, ms */
  since = 0;
  private due = 0;
  private notes: Note[] = [];
  private home = 0;
  /** ms of work in the simulation, for the health page */
  busy = 0;
  ticks = 0;
  empty = 0;

  constructor(private readonly env: { circuits: string; books: Books; speed: number }, readonly code: string, readonly kind: Kind, public open: boolean, options: Partial<Options>, season: Season | null) {
    this.options = this.tidy(options);
    this.season = season;
    if (season) this.next();
  }

  get size() { return this.kind === "duo" ? 2 : RACERS.length; }
  get host() { return this.people.find((p) => p.link) ?? this.people[0]; }
  private get legs() { return this.season ? legsOf(this.season) : this.options.mode === "race" ? LEGS[this.options.format] : []; }
  private get leg() { return this.legs[this.part] ?? null; }

  private tidy(o: Partial<Options>): Options {
    const c = clean({ ...START, ...this.options, ...o });
    if (c.mode === "trial") c.mode = "practice";
    return c;
  }
  /** Set up the weekend that comes next in a championship. */
  private next() {
    const s = this.season!;
    if (over(s)) return;
    this.options = this.tidy(roundOptions(s, this.options));
    this.part = s.leg;
    this.grid = s.grid;
  }

  // ------------------------------------------------------------------ people

  /** null when they are in, else the reason why not. */
  join(l: Link): string | null {
    let g = this.people.find((p) => p.id === l.id);
    if (!g) {
      if (this.people.length >= this.size) return "That lobby is full.";
      if (this.state === "load" || this.state === "race") return "They are racing at the moment. Try again when the race is over.";
      const booked = this.season?.people.find((p) => p.id === l.id);
      if (this.season && !booked && this.season.people.length > 1) return "That championship belongs to two other people.";
      const free = this.seats().filter((n) => !this.people.some((p) => p.driver === n)), wanted = booked?.driver ?? (this.people.length ? 0 : this.options.driver);
      g = new Guest(l.id, l.name, l, free.includes(wanted) ? wanted : free[0]);
      this.people.push(g);
      if (this.state === "count") this.state = "lobby";
    }
    g.link = l;
    g.gone = 0;
    g.name = l.name;
    g.loaded = false;
    l.room = this;
    this.empty = 0;
    if ((this.state === "load" || this.state === "race") && g.entry) this.brief(g);
    this.show();
    return null;
  }
  /** Seats people may take: one team's two, or all. */
  private seats() {
    if (this.kind === "open") return RACERS.map((r) => r.number);
    const team = this.season?.team ?? racer(this.people[0]?.driver ?? this.options.driver)!.team;
    return RACERS.filter((r) => r.team === team).map((r) => r.number);
  }
  /** The connection is gone; the seat is kept for a while. */
  drop(l: Link) {
    const g = this.people.find((p) => p.link === l);
    if (!g) return;
    g.link = null;
    g.loaded = false;
    g.ready = false;
    g.gone = performance.now();
    if (this.state === "count") this.state = "lobby";
    this.show();
  }
  /** For good. */
  leave(g: Guest) {
    const k = this.people.indexOf(g);
    if (k < 0) return;
    this.people.splice(k, 1);
    if (g.entry && !g.entry.away) { g.entry.away = true; g.entry.ai.sit(g.entry.car); }
    if (g.link) { g.link.room = null; g.link = null; }
    if (this.state === "count") this.state = "lobby";
    this.show();
  }

  // ------------------------------------------------------------------ what they ask for

  ask(l: Link, m: Ask) {
    const g = this.people.find((p) => p.link === l);
    if (!g) return;
    const boss = g === this.host, still = this.state === "lobby" || this.state === "count", { session: s } = this, e = g.entry;
    switch (m.k) {
      case "leave": this.leave(g); l.tell({ k: "room", room: null }); return;
      case "options":
        if (!boss || !still || this.season || typeof m.options !== "object") return;
        this.options = this.tidy({ ...m.options, driver: this.options.driver });
        this.part = 0;
        this.grid = null;
        this.calm();
        break;
      case "open": if (!boss || this.season) return; this.open = !!m.open; break;
      case "seat": {
        if (typeof m.car === "string" && /^[a-z0-9]{1,16}$/.test(m.car)) g.car = m.car;
        if (!still) break;
        if (m.help === "easy" || m.help === "medium" || m.help === "hard") g.help = m.help;
        if (m.tyre === null || (m.tyre && COMPOUNDS.includes(m.tyre))) g.tyre = m.tyre;
        const r = m.driver === undefined ? null : racer(m.driver), there = r && this.people.find((p) => p.driver === r.number);
        // in a championship the points belong to the car: whoever has begun in one stays in it
        if (r && r.number !== g.driver && !this.season?.results.length) {
          if (this.kind === "open") { if (!there) g.driver = r.number; }
          else if (this.seats().includes(r.number)) { if (there) there.driver = g.driver; g.driver = r.number; }
          else if (boss && !this.season) { g.driver = r.number; const mate = this.people.find((p) => p !== g); if (mate) mate.driver = mateOf(r)!.number; this.options.driver = r.number; }
          this.grid = null;
        }
        break;
      }
      case "ready": g.ready = !!m.on; this.poll(); break;
      case "kick": { const o = this.people.find((p) => p.id === m.id); if (!boss || !o || o === g || !still) return; const link = o.link; this.leave(o); link?.tell({ k: "room", room: null, why: "The host has taken you out of the lobby." }); return; }
      case "loaded": g.loaded = true; g.menu = false; if (s?.loose.length) l.tell({ k: "notes", list: s.strewn() }); break;
      case "pit": if (s && e && this.state === "race") s.requestPit(e); return;
      case "tyre": if (s && e && this.state === "race") s.nextCompound(e, m.to && COMPOUNDS.includes(m.to) ? m.to : undefined); return;
      case "rescue": if (s && e && this.state === "race" && (e.steered ? e.car.speed < 25 : e.dead > 0 && !s.counts)) s.rescue(e); return;
      case "menu": g.menu = !!m.on; return;
      case "say": {
        const t = performance.now();
        if (!Number.isInteger(m.n) || m.n < 0 || m.n >= PHRASES.length || t - g.said < 1500) return;
        g.said = t;
        for (const o of this.people) if (o !== g) o.link?.tell({ k: "said", from: g.id, name: g.name, n: m.n });
        return;
      }
      default: return;
    }
    this.show();
  }
  private calm() { for (const p of this.people) p.ready = false; if (this.state === "count") this.state = "lobby"; }
  /** Everybody here and ready: count down. */
  private poll() {
    const here = this.people.filter((p) => p.link), all = here.length > 0 && here.every((p) => p.ready);
    if (this.season && over(this.season)) return;
    if (all && this.state === "lobby") { this.state = "count"; this.since = performance.now(); }
    else if (!all && this.state === "count") this.state = "lobby";
  }

  view(): View {
    return {
      code: this.code, kind: this.kind, open: this.open, state: this.state, size: this.size, options: this.options, season: this.season, part: this.part,
      count: this.state === "count" ? Math.max(0, Math.ceil(COUNT - (performance.now() - this.since) / 1000)) : 0,
      people: this.people.map((p) => ({ id: p.id, name: p.name, driver: p.driver, help: p.help, tyre: p.tyre, ready: p.ready, car: p.car, here: !!p.link, loaded: p.loaded, host: p === this.host, ping: Math.round(p.link?.ping ?? 0) })),
    };
  }
  listed(): Listed { const { mode, format, laps, weather, hour, circuit } = this.options; return { code: this.code, host: this.host?.name ?? "", people: this.people.length, size: this.size, circuit, options: { mode, format, laps, weather, hour }, state: this.state }; }
  show() { const t = JSON.stringify({ k: "room", room: this.view() }); for (const p of this.people) p.link?.text(t); }

  // ------------------------------------------------------------------ the race

  private seed = 0;
  private load() {
    if (this.season) this.season = { ...this.season, people: [...this.season.people.map((p) => { const g = this.people.find((q) => q.id === p.id); return g ? { ...p, name: g.name, driver: g.driver } : { ...p }; }), ...this.people.filter((g) => !this.season!.people.some((p) => p.id === g.id)).map(({ id, name, driver }) => ({ id, name, driver }))] };
    this.seed = 1 + Math.floor(Math.random() * 1e6);
    const setup = sessionFor(this.options, this.people.map((p) => ({ driver: p.driver, help: p.help, tyre: p.tyre, name: p.name })), this.seed, this.leg, this.grid);
    this.session = new Session(trackOf(this.env.circuits, setup.circuit), setup);
    this.notes = [];
    this.home = 0;
    this.state = "load";
    this.since = performance.now();
    for (const g of this.people) {
      g.entry = this.session.entries.find((e) => e.number === g.driver) ?? null;
      g.loaded = g.menu = false;
      g.newest = g.missed = 0;
      for (const q of g.ring) q.n = -1;
      this.brief(g);
    }
    this.show();
  }
  private brief(g: Guest) {
    const { session: s } = this;
    if (s && g.entry) g.link?.tell({ k: "load", setup: s.setup, me: g.entry.id, options: { ...this.options, driver: g.driver, help: g.help }, leg: this.leg });
  }

  /** Controls that have arrived. */
  controls(l: Link, b: Uint8Array) {
    const g = this.people.find((p) => p.link === l), { session: s } = this;
    if (!g?.entry || !s || this.state !== "race") return;
    const m = readInputs(b);
    if (!m) return;
    m.list.forEach((c, i) => {
      const n = m.first + i;
      if (n > g.newest) g.newest = n;
      if (n <= s.n || n > s.n + RING - 20) return;
      const q = g.ring[n % RING];
      q.n = n;
      q.ctl = c;
    });
  }

  /** Called every few milliseconds. */
  step(now: number) {
    const here = this.people.some((p) => p.link);
    if (here) this.empty = 0; else this.empty ||= now;
    const hold = (this.state === "race" || this.state === "load" ? HOLD_RACE : HOLD_LOBBY) * 1000;
    for (const p of [...this.people]) if (!p.link && now - p.gone > hold) this.leave(p);
    if (this.state === "count" && now - this.since > COUNT * 1000) this.load();
    else if (this.state === "load" && here && (this.people.every((p) => p.loaded || !p.link) || now - this.since > LOADING * 1000)) { this.state = "race"; this.due = now; this.show(); }
    else if (this.state === "race") this.race(now, here);
  }

  private race(now: number, here: boolean) {
    const s = this.session!, done = () => s.phase === "done";
    // with nobody watching the race waits for them
    if (!here) { this.due = now; return; }
    // a server that cannot keep up lets the race run slower instead of jumping
    if (now - this.due > 250) this.due = now - 100;
    const t0 = performance.now();
    while (this.due <= now && !done()) {
      this.due += (TICK * 1000) / this.env.speed;
      this.tick(s);
      if (performance.now() - t0 > 40) break;
    }
    // everybody is home: the rest of the field need not be waited for
    const waiting = this.people.some((p) => p.entry && !p.entry.finished && !p.entry.retired && !p.entry.away);
    if (waiting || s.phase !== "flag") this.home = now;
    else if (now - this.home > 9000) while (!done() && performance.now() - t0 < 5) { s.step(); this.collect(s); }
    this.busy += performance.now() - t0;
    if (done()) this.finish(s);
  }

  private tick(s: Session) {
    const n = s.n + 1;
    for (const g of this.people) {
      const e = g.entry;
      if (!e) continue;
      const q = g.ring[n % RING], due = q.n === n, c = e.ctl;
      if (due) { Object.assign(c, q.ctl); g.missed = 0; }
      // whoever has gone quiet lets the car roll, and after two seconds the computer takes over
      else if (++g.missed > 18) { c.throttle = 0; c.brake = 0; c.steer *= 0.9; c.drs = false; }
      const absent = !g.link || !g.loaded || g.menu || g.missed > 120;
      if (absent && !e.away) { e.away = true; e.ai.sit(e.car); }
      // and gives the wheel back when they touch the controls again
      else if (!absent && e.away && due && (c.throttle > 0.1 || c.brake > 0.1 || Math.abs(c.steer) > 0.1)) e.away = false;
    }
    s.step();
    this.ticks++;
    this.collect(s);
    if (s.n % EVERY === 0) {
      const cars = writeCars(s);
      for (const g of this.people) if (g.link && g.loaded && g.entry) g.link.bytes(writeSnap(cars, g.entry, g.newest - s.n));
      if (this.notes.length) { const list = JSON.stringify({ k: "notes", list: this.notes }); this.notes = []; for (const g of this.people) if (g.loaded) g.link?.text(list); }
    }
    if (s.n % 15 === 0 || s.n === 1) {
      const t = tableOf(s), all = t.crews;
      for (const g of this.people) if (g.link && g.loaded && g.entry) {
        // the state of a car is known to its own team only
        const team = g.entry.racer.team;
        g.link.tell({ ...t, crews: all.filter((c) => s.entries[c.id].racer.team === team) });
      }
    }
  }
  private collect(s: Session) { for (const n of s.notes.splice(0)) this.notes.push(n); if (this.notes.length > 300) this.notes.splice(0, 150); }

  private finish(s: Session) {
    const { leg } = this, rows = classify(s, leg), t = tableOf(s);
    if (leg === "qualifying") this.grid = rows.map((r) => r.racer);
    let file = null;
    if (this.season && leg) {
      this.season = enter(this.season, leg, rows);
      this.env.books.save(this.season);
      file = this.env.books.sign(this.season);
    }
    for (const g of this.people) { g.link?.tell({ ...t, crews: [] }); g.link?.tell({ k: "result", leg, rows, season: file }); g.entry = null; g.ready = g.loaded = g.menu = false; }
    if (this.season) this.next();
    else if (leg && this.part + 1 < this.legs.length) this.part++;
    else { this.part = 0; this.grid = null; }
    this.session = null;
    this.state = "lobby";
    this.show();
  }
}
