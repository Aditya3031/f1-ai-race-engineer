/**
 * The game's render loop. The simulation advances in even steps of a sixtieth of a
 * second; every picture is drawn between the last two of them. The scene, the cars and
 * the light are the ones the race replays use, but nothing here comes from a recording.
 */
import { BaseStage } from "@/components/replay/engine/base";
import { breakable, type Broken } from "@/components/replay/engine/breaks";
import { Effects } from "@/components/replay/engine/effects";
import { Field } from "@/components/replay/engine/field";
import type { Quality } from "@/components/replay/engine/quality";
import { Sky } from "@/components/replay/engine/sky";
import type { TrackInfo } from "@/components/replay/engine/track";
import { breathe, buildWorld, openRenderer, type World } from "@/components/replay/engine/world";
import { castOf } from "@/lib/game/cast";
import { Ticker } from "@/lib/game/loop";
import { blank, Rig } from "@/lib/game/pose";
import { Tape } from "@/lib/game/tape";
import type { Note, Session } from "@/lib/game/session";
import { DETAIL, type Track } from "@/lib/game/track";
import { CircuitModel, smoothLoop, smoothstep } from "@/lib/replay/circuit";
import { placeTowers } from "@/lib/replay/director";
import type { CarState } from "@/lib/replay/motion";
import { Color } from "three";
import type { TrackStatus } from "@/lib/replay/types";
import { OwnCar } from "../own/car";
import type { OwnModel } from "../own/read";
import { PitCrews } from "./crews";
import { Eye } from "./eye";
import { Guide } from "./guide";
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

  static async create(canvas: HTMLCanvasElement, track: Track, play: Play, q: Quality, epoch: number, onStage: (s: string, f: number) => void, own: OwnModel | null = null) {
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
    if (own) { field.dress(play.me, (stage.own = new OwnCar(r, own, world.W))); stage.dressed = stage.own; }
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
  private dressed: OwnCar | null = null;
  /** the player's own car file, if one is driven */
  own: OwnCar | null = null;
  readonly effects: Effects;
  /** every car's laps, for comparing them afterwards */
  readonly tape: Tape;
  /** what has come off cars */
  readonly wreck: Wreck;
  readonly crews: PitCrews;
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
    this.scene.add(field.group, this.effects.group, this.guide.mesh, this.wreck.group, this.crews.art.group);
    this.sky.wind.set(6, -3);
    this.eye = new Eye(world.circuit, placeTowers(world.circuit, world.scenery.blockers, world.scenery.trees.canopy));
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
      play.session.entries.forEach((e, i) => { if (!e.out) this.rigs[i].take(e.car); });
      const sc = play.session.control.safety;
      if (sc?.shown) { if (!this.leading) this.lead.jump(sc.car); this.lead.take(sc.car); }
      this.leading = !!sc?.shown;
      this.tape.take();
      this.wreck.take(play.session);
    });
  }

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
    if (run) { this.play.read(dt); this.f = this.ticker.run(dt * (this.play.rate ?? 1)); this.play.sent?.(); }
    const moved = run ? Math.min(dt, this.ticker.most) : 0;
    this.step(dt, moved);
    this.shine?.update(this.field.watched >= 0 ? this.field.poses[this.field.watched] : null, this.eye.cut || this.field.changed);
    const { W } = this.world;
    this.post.render(Math.min(dt, 0.1), {
      cut: this.eye.cut, moving: run, sky: this.sky, focus: this.eye.focus, focusAt: this.eye.focusAt, dof: this.eye.dof, cars: this.nearCars(this.cars, this.field), wet: W.uWet.value, rain: W.uRain.value,
      lens: this.lens(this.play.session.t, this.cars, this.field, this.effects, this.eye.onboard >= 0),
    });
    this.onFrame?.(dt, run);
    for (const p of this.painters) p();
  }

  /** Everything that depends on the state of the race, in order. */
  step(dt: number, moved: number) {
    const { field, eye, cars, play } = this, { session } = play, { W, scenery, lamps } = this.world, t = session.t, w = session.weather;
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
    this.crews.update(session, cars, this.f, moved, eye.camera);
    field.place();
    const i = this.watching >= 0 ? this.watching : play.me, car = cars[i];
    eye.fit = i === play.me ? this.dressed : null;
    if (car.shown) eye.update(t, dt, car, field.poses[i], i);
    field.update(t, moved, eye.camera, eye.focus, w.wet, eye.onboard >= 0 && eye.view === "cockpit" && !eye.back ? eye.onboard : -1, eye.onboard);
    scenery.trees.update(eye.camera.position, this.q.name === "ultra" ? 260 : this.q.name === "high" ? 170 : 90);
    W.uClear.value = eye.view === "tv" ? eye.camera.position.distanceTo(eye.focus) - 5 : eye.onboard >= 0 ? 0 : 6;
    this.air.track = w.track;
    this.effects.update(t, dt, moved, this, field, eye.camera, w, this.sky, eye.onboard >= 0, eye.focus);
    cars.forEach((c, k) => { const v = c.knock ?? 0; if (v > 2 && c.shown && this.coats[k]) this.wreck.burst(c, field.poses[k], v, this.coats[k]); c.knock = 0; });
    this.wreck.update(session, cars, t, moved, this.f, w.wet, eye.camera, play.me, this.dressed, this.crews.noses);
    if (lamps && this.sky.night) this.sky.keyDir.copy(lamps.update(eye.focus, this.sky.sun.intensity));
    this.sky.aim(eye.focus, eye.focusRadius);
    this.sky.near(eye.focus);
    this.lawn?.update(eye.camera, eye.focus, this.renderer.domElement.height * (this.stats.dpr / this.renderer.getPixelRatio()));
    const s = this.sky.sun, bright = 0.5 * (this.sky.air.r + this.sky.air.g) + (0.3 * s.intensity * (s.color.r + s.color.g)) / Math.PI;
    this.guide.update(this.me, bright, i === play.me && eye.crane < 0 && !this.me.finished);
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
    this.post?.tint.set(1 + 0.03 * sunny, 1, 1 - 0.04 * sunny);
    if (this.post) this.post.look.w = 0.45 + 0.2 * smoothstep(0.3, 0.95, k) * (this.sky.night ? 0 : 1);
    this.lightAt = t;
  }

  dispose() {
    this.own?.dispose();
    this.wreck.dispose();
    this.crews.dispose();
    super.dispose();
    this.onFrame = null;
  }
}
