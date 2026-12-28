/**
 * The replay's render loop. One clock drives motion, cars, cameras, light and
 * effects in a fixed order each frame. React is told about it a few times a
 * second through `onTick`, never per frame.
 */
import { CircuitModel, smoothstep } from "@/lib/replay/circuit";
import { RaceClock } from "@/lib/replay/clock";
import { emptySample, type ReplayData } from "@/lib/replay/data";
import { Director, placeTowers } from "@/lib/replay/director";
import { Motion } from "@/lib/replay/motion";
import { airAt, cloudAt, lapAt, lastAt, wetnessAt } from "@/lib/replay/timing";
import { BaseStage } from "./base";
import { Cameras } from "./cameras";
import { Effects } from "./effects";
import { Field, type CarFacts } from "./field";
import type { Quality } from "./quality";
import { Sky } from "./sky";
import { analyseTrack } from "./track";
import { breathe, buildWorld, openRenderer, type World } from "./world";

export type { FrameStats } from "./base";

/** Tyres and brake heat as far as the recording tells. */
function recordedFacts(data: ReplayData): CarFacts {
  const probe = emptySample();
  return {
    /** Heat left in the brakes: work done over the last seconds, fading as air cools them. */
    heat(c, t) {
      let h = 0;
      for (let k = 0; k < 9; k++) {
        const s = data.sample(c.number, t - k * 0.45, probe);
        if (s.ok && s.brake) h += (s.speed / 300) ** 2 * Math.exp(-k * 0.24);
      }
      return Math.min(1, h * 0.36);
    },
    tyre(c, t) {
      const d = c.d!, lap = lapAt(d, t).lap, stint = d.stints.find((s) => lap >= s.from && lap <= s.to) ?? d.stints[d.stints.length - 1];
      return stint?.compound ?? "HARD";
    },
  };
}

export class Stage extends BaseStage {
  readonly circuit: CircuitModel;
  readonly cameras: Cameras;
  onTick: ((t: number) => void) | null = null;
  onFrame: ((dtReal: number, dtRace: number) => void) | null = null;
  readonly effects: Effects;
  private lastT = 0;
  private tick = 0;
  private lightAt = -1e9;
  private cut = 0;

  static async create(canvas: HTMLCanvasElement, data: ReplayData, clock: RaceClock, q: Quality, onStage: (s: string, f: number) => void) {
    const r = openRenderer(canvas);
    onStage("Laying out the circuit", 0.35);
    await breathe();
    const circuit = new CircuitModel(data.circuit, q.ground), info = analyseTrack(circuit, data), m = data.manifest;
    const world = await buildWorld(r, circuit, m, info, q, Sky.isNight(m.start_epoch, data.circuit.lat, data.circuit.lon), onStage);
    onStage("Rolling out the cars", 0.8);
    await breathe();
    const motion = new Motion(data, circuit, info);
    const field = new Field(m, recordedFacts(data), motion.cars, q, world.W, world.model, world.paint, world.coupe);
    const director = new Director(data, circuit, motion, placeTowers(circuit, world.scenery.blockers, world.scenery.trees.canopy));
    const effects = new Effects(q, world.W, world.model[2], world.lamps, circuit, { air: (t) => airAt(m, t), length: m.t_max });
    const stage = new Stage(world, data, clock, motion, field, director, effects);
    onStage("Compiling shaders", 0.9);
    await breathe();
    await stage.finish(() => stage.step(clock.t, 0, 0));
    stage.post.late.add(effects.late);
    return stage;
  }

  private constructor(world: World, private data: ReplayData, private clock: RaceClock, readonly motion: Motion, readonly field: Field, readonly director: Director, effects: Effects) {
    super(world, data.manifest.start_epoch);
    this.circuit = world.circuit;
    this.scene.add(field.group, effects.group);
    const wind = airAt(data.manifest, clock.t);
    // higher up it blows about twice as hard as at the weather mast
    this.sky.wind.set(wind.east * 2 + 1, -wind.north * 2 + 0.5);
    this.effects = effects;
    this.cameras = new Cameras(world.circuit, motion, field, director, world.scenery.trees.cover);
  }

  get camera() { return this.cameras.camera; }
  get cars() { return this.motion.cars; }

  protected frame(dt: number) {
    const { clock, data } = this, { W } = this.world;
    void data.ensure(clock.t);
    clock.waiting = !data.has(clock.t);
    clock.advance(dt);
    const t = clock.t, dtRace = Math.abs(t - this.lastT) < 8 ? t - this.lastT : 0;
    if (!clock.waiting) this.step(t, dt, dtRace);
    this.lastT = t;
    const cut = this.cameras.cutCount !== this.cut;
    this.cut = this.cameras.cutCount;
    this.shine?.update(this.field.watched >= 0 ? this.field.poses[this.field.watched] : null, cut || this.field.changed);
    this.post.render(Math.min(dt, 0.1), {
      cut, moving: clock.playing && !clock.waiting, sky: this.sky, focus: this.cameras.focus, focusAt: this.cameras.focusAt, dof: this.cameras.dof, cars: this.nearCars(this.motion.cars, this.field), wet: W.uWet.value, rain: W.uRain.value,
      lens: this.lens(t, this.motion.cars, this.field, this.effects, this.cameras.onboard >= 0),
    });
    this.onFrame?.(dt, dtRace);
    this.tick += dt;
    if (this.tick > 0.1) { this.tick = 0; this.onTick?.(t); }
  }

  /** Everything that depends on race time, in order. */
  step(t: number, dt: number, dtRace: number) {
    const { motion, field, cameras } = this, { W, scenery, lamps } = this.world, m = this.data.manifest;
    const w = wetnessAt(m, t);
    if (Math.abs(t - this.lightAt) > 4) {
      const cloud = cloudAt(m, t, this.sky.elevation);
      const lit = !!lamps;
      this.sky.update(t, cloud, w, lit, this.lightAt < -1e8);
      if (this.lightAt < -1e8) this.sky.update(t, cloudAt(m, t, this.sky.elevation), w, lit, true);
      const sunny = this.sky.night ? 0 : 1 - smoothstep(0.55, 0.95, cloud); // a warm grade suits sunshine only
      this.post?.tint.set(1 + 0.03 * sunny, 1, 1 - 0.04 * sunny);
      if (this.post) this.post.look.w = 0.45 + 0.2 * smoothstep(0.3, 0.95, cloud) * (this.sky.night ? 0 : 1); // flat light needs more contrast
      this.lightAt = t;
    }
    W.uWet.value = w.wet;
    W.uRain.value = w.rain;
    W.uTime.value = t;
    this.sky.weather(w.wet, w.rain);
    this.sky.drift(t, dt, Math.abs(dtRace) > 8 || !dtRace);
    const flags = m.status;
    let f = 0;
    while (f + 1 < flags.length && flags[f + 1][0] <= t) f++;
    scenery.update(t, flags[f][1], t - flags[f][0], cameras.camera.position);
    motion.update(t);
    field.place();
    cameras.update(t, dt, dtRace, this.clock.speed);
    const seen = motion.cars[cameras.onboard];
    // lap and place as recorded, for the screen on the steering wheel; the battery's charge is not known
    if (seen?.d) { seen.lap = lapAt(seen.d, t).lap; seen.place = (lastAt(seen.d.positions, t) ?? seen.d.positions[0])?.[1] ?? 0; }
    field.update(t, dtRace, cameras.camera, cameras.focus, w.wet, cameras.shot?.kind === "cockpit" ? cameras.onboard : -1, cameras.onboard);
    scenery.trees.update(cameras.camera.position, this.q.name === "ultra" ? 260 : this.q.name === "high" ? 170 : 90);
    const sh = cameras.shot;
    W.uClear.value = sh && sh.tower >= 0 ? cameras.camera.position.distanceTo(cameras.focus) - 5 : cameras.onboard >= 0 ? 0 : 6;
    this.effects.update(t, dt, dtRace, motion, field, cameras.camera, w, this.sky, cameras.onboard >= 0, cameras.focus);
    if (lamps && this.sky.night) this.sky.keyDir.copy(lamps.update(cameras.focus, this.sky.sun.intensity));
    this.sky.aim(cameras.focus, cameras.focusRadius);
    this.sky.near(cameras.focus);
    this.lawn?.update(cameras.camera, cameras.focus, this.renderer.domElement.height * (this.stats.dpr / this.renderer.getPixelRatio()));
  }

  dispose() {
    super.dispose();
    this.onFrame = this.onTick = null;
  }
}
