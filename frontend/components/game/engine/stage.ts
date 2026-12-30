/**
 * The game's render loop. The simulation advances in even steps of a sixtieth of a
 * second; every picture is drawn between the last two of them. The scene, the cars and
 * the light are the ones the race replays use, but nothing here comes from a recording.
 */
import { BaseStage } from "@/components/replay/engine/base";
import { breakable, type Broken } from "@/components/replay/engine/breaks";
import { Effects } from "@/components/replay/engine/effects";
import { MOVERS } from "@/components/replay/engine/passes";
import { Field } from "@/components/replay/engine/field";
import type { Quality } from "@/components/replay/engine/quality";
import { Sky } from "@/components/replay/engine/sky";
import type { TrackInfo } from "@/components/replay/engine/track";
import { breathe, buildWorld, openRenderer, type World } from "@/components/replay/engine/world";
import { TICK } from "@/lib/game/car";
import { castOf } from "@/lib/game/cast";
import { Ticker } from "@/lib/game/loop";
import { blank, Rig } from "@/lib/game/pose";
import type { Recorder } from "@/lib/game/ghost";
import type { Book } from "@/lib/game/highlights";
import type { Rewind } from "@/lib/game/rewind";
import { Tape } from "@/lib/game/tape";
import type { Note, Session } from "@/lib/game/session";
import { DETAIL, type Track } from "@/lib/game/track";
import { CircuitModel, smoothLoop, smoothstep } from "@/lib/replay/circuit";
import { placeTowers } from "@/lib/replay/director";
import type { CarState } from "@/lib/replay/motion";
import { Color, Vector3 } from "three";
import type { TrackStatus } from "@/lib/replay/types";
import { OwnCar } from "../own/car";
import type { OwnModel } from "../own/read";
import { Again, type Look } from "./again";
import { PitCrews } from "./crews";
import { Eye, onTheWall } from "./eye";
import { GhostCar } from "./ghost";
import { Guide } from "./guide";
import { Marks } from "./marks";
import { Wreck } from "./wreck";

/** What is being played: alone, against the computer or online. */
export interface Play {
  readonly session: Session;
  /** the entry this screen belongs to */
  readonly me: number;
  /** before the steps of a picture: read the controls */
  read(dt: number): void;
  /** one sixtieth of a second */
  step(): void;
  /** after the steps of a picture */
  sent?(): void;
  /** how fast this player's clock runs: online it keeps in step with the server's */
  readonly rate?: number;
  /** told about everything that happens: laps, contact, lights */
  readonly ears: Set<(n: Note) => void>;
  /** the player wants the clock turned back, and a word when it runs forward again */
  readonly turning?: boolean;
  resume?(): void;
  /** the race goes on after it has stood still: buttons pressed meanwhile do not count */
  let?(): void;
}

/** Braking zones and places on full power, for tyre marks and marker boards: from the speed of a good lap. */
function usage(track: Track, v: Float32Array): TrackInfo {
  const n = track.n, braking = new Float32Array(n), power = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, a = (v[j] ** 2 - v[i] ** 2) / (2 * track.line.ds[i]);
    braking[i] = smoothstep(-6, -20, a);
    power[i] = a > 0.4 || v[i] > 78 ? 1 : 0;
  }
  return { braking: smoothLoop(braking, 4), power: smoothLoop(power, 4), gridS: track.facts.gridS, poleSide: track.facts.poleSide, kerbL: track.kerbL, kerbR: track.kerbR };
}

const CLOUD = { clear: 0.14, cloudy: 0.5, overcast: 0.86 };
/** after turning back the clock: how fast it goes on at first, and how long until it has its usual pace again, s */
const EASE = [0.22, 1.5];
/** The way back: when it began, the time shown now, how far the picture is from the last note to the next, how fast it goes, and whether there is nothing further back. */
interface Way { from: number; t: number; a: number; f: number; pace: number; end: boolean }

export class GameStage extends BaseStage {
  readonly circuit: CircuitModel;
  readonly eye: Eye;
  readonly cars: CarState[];
  readonly rigs: Rig[];
  readonly guide: Guide;
  paused = true;
  /** seconds since the last picture, for whoever draws the display */
  onFrame: ((dt: number, moved: boolean) => void) | null = null;
  private readonly ticker: Ticker;
  private f = 1;
  private lightAt = -1e9;
  private cloud = 0;
  private air = { track: 30, east: 2, north: 1 };

  /** `ghosts`: race numbers of those whose laps may be shown as a ghost; `others`: models of other people's cars, by race number */
  static async create(canvas: HTMLCanvasElement, track: Track, play: Play, q: Quality, epoch: number, onStage: (s: string, f: number) => void, own: OwnModel | null = null, ghosts: number[] = [], others?: Map<number, OwnModel>) {
    const r = openRenderer(canvas), { session } = play, file = track.c.file;
    onStage("Laying out the circuit", 0.3);
    await breathe();
    const circuit = q.ground === DETAIL ? track.c : new CircuitModel(file, q.ground), info = usage(track, session.ideal.v);
    circuit.lineLat.set(track.line.lat); // rubber lies where this game's cars drive
    const cast = castOf(track.facts, session.entries.map((e) => e.racer), epoch);
    const world = await buildWorld(r, circuit, cast, info, q, Sky.isNight(epoch, file.lat, file.lon), onStage);
    onStage("Rolling out the cars", 0.8);
    await breathe();
    const model = world.model.map(breakable);
    await breathe();
    const cars = [...cast.drivers.map((d) => blank(d.number, d)), blank(241, null)], rigs = session.entries.map((_, i) => new Rig(cars[i]));
    const field = new Field(cast, {
      heat: (_c, _t, i) => { const e = session.entries[i]; return e ? smoothstep(480, 1050, Math.max(e.car.disc[0], e.car.disc[1])) : 0; },
      tyre: (_c, _t, i) => session.entries[i]?.car.tyre ?? "MEDIUM",
    }, cars, q, world.W, model, world.paint, world.coupe);
    const stage = new GameStage(world, track, play, field, cars, rigs, epoch, model, cast.drivers.map((d) => new Color(world.paint.teams.find((t) => t.team === d.team)?.look.primary ?? "#888")));
    if (ghosts.length) { stage.ghost = new GhostCar(world, track, ghosts, epoch); stage.scene.add(stage.ghost.group); }
    const wear = (i: number, m: OwnModel) => { const c = new OwnCar(r, m, world.W); field.dress(i, c); stage.dressed.set(i, c); return c; };
    if (own) stage.own = wear(play.me, own);
    session.entries.forEach((e, i) => { const m = i !== play.me && others?.get(e.number); if (m) wear(i, m); });
    onStage("Compiling shaders", 0.9);
    await breathe();
    session.entries.forEach((e, i) => rigs[i].jump(e.car));
    await stage.finish(() => stage.step(0, 0));
    stage.post.late.add(stage.effects.late);
    return stage;
  }

  /** the safety car is drawn like the others, between two ticks */
  private readonly lead: Rig;
  private leading = false;
  /** cars with a model of their own, by entry */
  readonly dressed = new Map<number, OwnCar>();
  /** the player's own car file, if one is driven */
  own: OwnCar | null = null;
  readonly effects: Effects;
  /** every car's laps, for comparing them afterwards */
  readonly tape: Tape;
  /** what has come off cars */
  readonly wreck: Wreck;
  readonly crews: PitCrews;
  /** knocks since the last picture, for the sound: how hard, how far away */
  readonly hits: [number, number][] = [];
  readonly marks: Marks;
  /** a lap to race against, and what writes down the player's own */
  ghost: GhostCar | null = null;
  recorder: Recorder | null = null;
  private constructor(world: World, readonly track: Track, readonly play: Play, readonly field: Field, cars: CarState[], rigs: Rig[], epoch: number, model: Broken[], private readonly coats: Color[]) {
    super(world, epoch);
    this.circuit = world.circuit;
    this.cars = cars;
    this.rigs = rigs;
    this.lead = new Rig(cars[cars.length - 1]);
    this.effects = new Effects(world.q, world.W, world.model[2], world.lamps, world.circuit, { air: () => this.air, length: 1e9 });
    this.guide = new Guide(track, world.circuit);
    this.tape = new Tape(play.session);
    this.wreck = new Wreck(field, model, world.W, track, world.q.name === "low" ? 160 : world.q.name === "medium" ? 320 : 600);
    this.crews = new PitCrews(world, track, play.session.lane, field, world.q);
    this.marks = new Marks(track, play.session.entries.length, play.me, { low: 1500, medium: 4000, high: 9000, ultra: 14000 }[world.q.name]);
    this.scene.add(field.group, this.effects.group, this.guide.mesh, this.wreck.group, this.crews.art.group, this.marks.mesh);
    this.sky.wind.set(6, -3);
    const towers = placeTowers(world.circuit, world.scenery.blockers, world.scenery.trees.canopy);
    this.eye = new Eye(world.circuit, [...towers, ...onTheWall(track, towers)]);
    this.eye.sight = track.sight.bind(track);
    this.eye.lane = track.garageSide;
    // television cameras on the pit wall: one beside the box, others along the lane
    const { lane } = play.session;
    if (lane) this.eye.booth = (at) => {
      const p = play.session.entries[this.watching >= 0 ? this.watching : play.me]?.pilot;
      if (!p || p.m < lane.limit[0] - 70 || p.m > lane.limit[1] + 60) return false;
      const here = p.m > p.box - 48 && p.m < p.box + 26 ? p.box + 7.5 : 90 * Math.ceil((p.m + 4) / 90), j = Math.min(lane.n - 1, Math.round(here / 2)), off = -track.garageSide * 2.7, x = lane.x[j] - lane.ty[j] * off, y = lane.y[j] + lane.tx[j] * off;
      at.set(x, world.circuit.ground(x, y) + 1.9, -y);
      return true;
    };
    this.ticker = new Ticker(() => {
      play.step();
      this.follow_();
      this.tape.take();
      this.recorder?.take();
      this.rewind?.take();
      this.book?.take();
    });
  }
  /** The picture goes along with the tick that has just been done. */
  follow_() {
    const { session: s } = this.play, sc = s.control.safety;
    s.entries.forEach((e, i) => { if (!e.out) this.rigs[i].take(e.car); });
    if (sc?.shown) { if (!this.leading) this.lead.jump(sc.car); this.lead.take(sc.car); }
    this.leading = !!sc?.shown;
    this.wreck.take(s);
  }
  /** The race is suddenly at another moment: everything jumps there, and what hung in the air is gone. */
  land() {
    const { session: s } = this.play, sc = s.control.safety;
    s.entries.forEach((e, i) => { if (!e.out) this.rigs[i].jump(e.car); });
    if (sc?.shown) this.lead.jump(sc.car);
    this.leading = !!sc?.shown;
    this.wreck.jump(s);
    this.crews.undo(s);
    this.effects.clear();
    this.eye.snap();
    this.f = 1;
  }

  /** moments worth seeing again, and while they are being shown */
  book: Book | null = null;
  again: Again | null = null;
  /** Show these, then go on from now, slowly at first. */
  replay(list: Look[], then?: () => void) {
    if (!this.rewind || this.way || this.again || !list.length) return false;
    this.again = new Again(this, list, () => { this.since = 0; this.ticker.reset(); this.play.let?.(); then?.(); });
    return true;
  }

  /** for turning back the clock, where that is allowed */
  rewind: Rewind | null = null;
  /** while the clock runs backwards */
  way: Way | null = null;
  /** seconds since it last went forward again */
  private since = 1e9;
  /** 0 the usual picture, 1 the one that shows time running backwards */
  private pale = 0;
  private readonly tone = new Vector3(1, 1, 1);

  /** Time runs backwards, slowly at first: from one note to the one before it, and between them the picture glides. */
  private turnBack(dt: number) {
    const { play, rewind } = this, s = play.session, w = (this.way ??= this.start_()), before = w.t;
    w.pace = Math.min(3.2, w.pace + dt * 1.8);
    if (!w.end) w.f += (dt * w.pace) / Math.max(1e-3, w.a - s.t);
    while (w.f >= 1) {
      if (!play.turning) { w.t = s.t; this.goOn(); return before - s.t; }
      w.a = s.t;
      if (!rewind!.back()) { w.f = 1; w.end = true; break; }
      w.f = Math.min(1, w.f - 1);
      s.entries.forEach((e, i) => { if (!e.out) this.rigs[i].take(e.car, s.t - w.a); });
      const sc = s.control.safety;
      if (sc?.shown) { if (!this.leading) this.lead.jump(sc.car); this.lead.take(sc.car, s.t - w.a); }
      this.leading = !!sc?.shown;
      this.wreck.take(s);
      this.crews.undo(s);
    }
    this.f = w.f;
    w.t = w.a + (s.t - w.a) * w.f;
    return before - w.t;
  }
  private start_(): Way {
    const { t } = this.play.session;
    this.rewind!.begin();
    this.rewind!.used++;
    this.watching = -1;
    // full: the first note is put back at once
    return { from: t, t, a: t + 1e-3, f: 1, pace: 0.7, end: false };
  }
  /** The race goes on from the moment that is on screen. */
  private goOn() {
    const s = this.play.session;
    this.way = null;
    this.since = 0;
    s.notes.length = 0;
    this.me.assists = this.help ?? this.me.assists;
    this.play.resume?.();
    this.ticker.reset();
    this.f = 1;
    s.entries.forEach((e, i) => { if (!e.out) this.rigs[i].jump(e.car); });
    if (s.control.safety?.shown) this.lead.jump(s.control.safety.car);
    this.marks.forget(s.t);
    this.book?.forget(s.t);
  }
  /** help with driving that was chosen during the session: it does not go back with the clock */
  help: GameStage["me"]["assists"] | null = null;

  get camera() { return this.eye.camera; }
  get me() { return this.play.session.entries[this.play.me]; }
  /** the car on screen, when it is not the player's own */
  watching = -1;
  get shown() { return this.play.session.entries[this.watching] ?? this.me; }
  /** Out of the race: look at somebody who is still in it, a team-mate first; `next` goes on to the car behind that one. */
  follow(next: boolean) {
    const { me } = this, going = this.play.session.order.filter((e) => !e.retired && !e.finished && e !== me), k = going.findIndex((e) => e.id === this.watching);
    if (!going.length) { this.watching = -1; return; }
    if (k >= 0 && !next) return;
    this.watching = (next ? going[(k + 1) % going.length] : (going.find((e) => e.human && e.racer.team === me.racer.team) ?? going.find((e) => e.human) ?? going[0])).id;
  }
  private stalls: number[] = [];
  /** The picture keeps stopping: nearly always another program holding the graphics card. */
  get choked() { const t = performance.now(); return this.stalls.filter((s) => t - s < 15e3).length >= 4; }

  protected frame(dt: number) {
    const run = !this.paused;
    if (run && dt > 0.25) { const t = performance.now(); this.stalls = [...this.stalls.filter((s) => t - s < 15e3), t]; }
    let moved = 0;
    if (this.again) [moved, this.f] = this.again.run(Math.min(dt, this.ticker.most));
    else if (run) {
      this.play.read(dt);
      const { rewind, play } = this, h = Math.min(dt, this.ticker.most);
      if (rewind && (this.way || (play.turning && rewind.left > 0 && rewind.reach > 0.4 && play.session.phase !== "done"))) moved = -this.turnBack(h);
      else {
        // after a look back everything moves slowly for a moment, so that nobody is thrown into a corner
        this.since += h;
        const slow = this.since < EASE[1] ? EASE[0] + (1 - EASE[0]) * smoothstep(0.25, EASE[1], this.since) : 1;
        this.f = this.ticker.run(dt * slow * (play.rate ?? 1));
        play.sent?.();
        moved = h * slow;
      }
    }
    this.wash(dt);
    this.step(dt, moved);
    this.shine?.update(this.field.watched >= 0 ? this.field.poses[this.field.watched] : null, this.eye.cut || this.field.changed);
    const { W } = this.world;
    const near = this.nearCars(this.cars, this.field), ghost = this.ghost?.mover;
    if (ghost) { if (near.length >= MOVERS) near.pop(); near.push(ghost); }
    this.post.render(Math.min(dt, 0.1), {
      cut: this.eye.cut, moving: run || !!this.again, crisp: true, sky: this.sky, focus: this.eye.focus, focusAt: this.eye.focusAt, dof: this.eye.dof, cars: near, wet: W.uWet.value, rain: W.uRain.value,
      lens: this.lens(this.play.session.t, this.cars, this.field, this.effects, this.eye.onboard >= 0),
    });
    this.onFrame?.(dt, !!this.again || (run && !this.way));
    for (const p of this.painters) p();
  }
  /** Time running backwards is paler and colder. */
  private wash(dt: number) {
    const want = this.way ? 1 : 0;
    this.pale += (want - this.pale) * Math.min(1, dt * (want ? 7 : 2.6));
    if (Math.abs(want - this.pale) < 0.004) this.pale = want;
    if (!this.post) return;
    this.post.look.z = 1.28 - 0.86 * this.pale;
    this.post.tint.set(this.tone.x * (1 - 0.07 * this.pale), this.tone.y, this.tone.z * (1 + 0.1 * this.pale));
  }

  /** Everything that depends on the state of the race, in order; `moved` seconds of the race, negative while the clock runs backwards. */
  step(dt: number, moved: number) {
    const { field, eye, cars, play } = this, { session } = play, { W, scenery, lamps } = this.world, t = this.way?.t ?? session.t, w = session.weather, on = Math.max(0, moved);
    session.entries.forEach((e, i) => { if (e.out) cars[i].shown = false; else { this.rigs[i].draw(e.car, this.f); cars[i].place = e.pos; cars[i].lap = Math.max(0, e.laps + 1); } });
    this.sky2(t, w.rain);
    W.uWet.value = w.wet;
    W.uRain.value = w.rain;
    W.uTime.value = t;
    this.sky.weather(w.wet, w.rain);
    this.sky.drift(t, dt, !moved);
    const { control } = session, sc = control.safety;
    if (sc && this.leading) this.lead.draw(sc.car, this.f); else cars[cars.length - 1].shown = false;
    if (field.safety) field.safety.flashing = !!sc?.lamps;
    const flag: TrackStatus = session.phase === "flag" || session.phase === "done" ? "FINISHED" : control.flag === "vsc" ? "VSC" : control.flag !== "green" ? "SC" : "GREEN";
    // the lamps over the line follow the start procedure, counted the way the scenery expects it
    scenery.update(session.lights ? session.lights - 5.7 : 31 + t, flag, flag !== "GREEN" ? 0 : control.calls ? t - control.since : 1e3, eye.camera.position, (s) => control.yellow(s));
    this.crews.update(session, cars, this.f, on, eye.camera);
    field.place();
    const i = this.watching >= 0 ? this.watching : play.me, car = cars[i];
    eye.fit = this.dressed.get(i) ?? null;
    if (car.shown) eye.update(t, dt, car, field.poses[i], i);
    field.update(t, on, eye.camera, eye.focus, w.wet, eye.onboard >= 0 && eye.view === "cockpit" && !eye.back ? eye.onboard : -1, eye.onboard);
    scenery.trees.update(eye.camera.position, this.q.name === "ultra" ? 260 : this.q.name === "high" ? 170 : 90);
    W.uClear.value = eye.view === "tv" ? eye.camera.position.distanceTo(eye.focus) - 5 : eye.onboard >= 0 ? 0 : 6;
    this.air.track = w.track;
    if (this.ghost) { const e = this.me; this.ghost.update(e.timing && !e.finished && !e.dead ? t - (this.way ? 0 : (1 - this.f) * TICK) - e.lapT : null, on, eye.camera, field.poses[play.me].pos, eye.onboard >= 0, w.wet); }
    this.marks.update(cars, field.poses, t, this.again ? 0 : moved, w.wet);
    this.effects.update(t, dt, moved, this, field, eye.camera, w, this.sky, eye.onboard >= 0, eye.focus);
    cars.forEach((c, k) => { const v = c.knock ?? 0; if (v > 2 && c.shown && this.coats[k]) this.wreck.burst(c, field.poses[k], v, this.coats[k], t); if (v > 0.6 && c.shown) this.hits.push([v, field.poses[k].pos.distanceTo(eye.camera.position)]); c.knock = 0; });
    this.wreck.update(session, cars, t, on, !!this.way, this.f, w.wet, eye.camera, this.dressed, this.crews.noses);
    if (lamps && this.sky.night) this.sky.keyDir.copy(lamps.update(eye.focus, this.sky.sun.intensity));
    this.sky.aim(eye.focus, eye.focusRadius);
    this.sky.near(eye.focus);
    this.lawn?.update(eye.camera, eye.focus, this.renderer.domElement.height * (this.stats.dpr / this.renderer.getPixelRatio()));
    const s = this.sky.sun, bright = 0.5 * (this.sky.air.r + this.sky.air.g) + (0.3 * s.intensity * (s.color.r + s.color.g)) / Math.PI;
    this.guide.update(this.me, bright, i === play.me && eye.crane < 0 && !this.me.finished && !this.again);
  }

  /** Clouds gather while it rains and thin out slowly afterwards; the sky is painted again every few seconds. */
  private sky2(t: number, rain: number) {
    const first = this.lightAt < -1e8, want = Math.max(CLOUD[this.play.session.setup.weather.sky], rain > 0.02 ? 0.9 + 0.08 * rain : 0);
    if (!first && Math.abs(t - this.lightAt) < 4) return;
    this.cloud = first ? want : this.cloud + Math.max(-0.02, Math.min(0.05, want - this.cloud));
    const w = this.play.session.weather, lit = !!this.world.lamps, k = this.cloud;
    this.sky.update(t, k, w, lit, first);
    if (first) this.sky.update(t, k, w, lit, true);
    const sunny = this.sky.night ? 0 : 1 - smoothstep(0.55, 0.95, k);
    this.tone.set(1 + 0.03 * sunny, 1, 1 - 0.04 * sunny);
    if (!this.way) this.post?.tint.copy(this.tone);
    if (this.post) this.post.look.w = 0.45 + 0.2 * smoothstep(0.3, 0.95, k) * (this.sky.night ? 0 : 1);
    this.lightAt = t;
  }

  dispose() {
    for (const c of this.dressed.values()) c.dispose();
    this.wreck.dispose();
    this.crews.dispose();
    this.marks.dispose();
    this.ghost?.dispose();
    super.dispose();
    this.onFrame = null;
  }
}
