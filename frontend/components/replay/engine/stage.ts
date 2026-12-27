/**
 * The replay's render loop. One clock drives motion, cars, cameras, light and
 * effects in a fixed order each frame. React is told about it a few times a
 * second through `onTick`, never per frame.
 */
import * as THREE from "three";
import { CircuitModel } from "@/lib/replay/circuit";
import { RaceClock } from "@/lib/replay/clock";
import type { ReplayData } from "@/lib/replay/data";
import { Director, placeTowers } from "@/lib/replay/director";
import { Motion } from "@/lib/replay/motion";
import { cloudAt, wetnessAt } from "@/lib/replay/timing";
import { Cameras } from "./cameras";
import { loadCar } from "./car";
import { Effects } from "./effects";
import { Field } from "./field";
import { buildGround, buildWater, classMap, groundMaterial } from "./ground";
import { Lamps } from "./lamps";
import { loadPaint } from "./paint";
import { JETS, Post, type LensState } from "./post";
import type { Quality } from "./quality";
import { loadPeople } from "./people";
import { buildScenery, type Scenery } from "./scenery";
import { setTier, worldUniforms, type WorldUniforms } from "./shared";
import { floodMap, loadSurfaces } from "./surfaces";
import { loadTreeSheets } from "./trees";
import { Sky } from "./sky";
import { analyseTrack, buildPitLane, buildPitWall, buildRoad, buildVerge } from "./track";

export interface FrameStats { fps: number; p95: number; dpr: number; calls: number; tris: number }

const breathe = () => new Promise<void>((r) => setTimeout(r, 0));

export class Stage {
  readonly scene = new THREE.Scene();
  readonly circuit: CircuitModel;
  readonly motion: Motion;
  readonly field: Field;
  readonly cameras: Cameras;
  readonly director: Director;
  readonly stats: FrameStats = { fps: 0, p95: 0, dpr: 1, calls: 0, tris: 0 };
  onTick: ((t: number) => void) | null = null;
  onFrame: ((dtReal: number, dtRace: number) => void) | null = null;
  /** things that repaint every frame outside React */
  readonly painters = new Set<() => void>();
  /** lets tests hold the resolution still */
  autoDpr = true;
  private raf = 0;
  private last = 0;
  private lastT = 0;
  private tick = 0;
  private lightAt = -1e9;
  private times: number[] = [];
  private dpr = 1;
  private size = { w: 1, h: 1 };
  private cut = 0;
  private slow = 0;
  private quick = 0;
  private disposed = false;

  static async create(canvas: HTMLCanvasElement, data: ReplayData, clock: RaceClock, q: Quality, onStage: (s: string, f: number) => void) {
    const r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", stencil: false });
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.info.autoReset = false;
    onStage("Laying out the circuit", 0.35);
    await breathe();
    const circuit = new CircuitModel(data.circuit, q.ground);
    const low = q.name === "low";
    setTier(low ? 0 : 1);
    const [surfaces, sheets, model, paint] = await Promise.all([
      loadSurfaces(circuit.biome, low ? 512 : 1024), loadTreeSheets(q.name === "high" || q.name === "ultra"), loadCar(), loadPaint(data.manifest, low || q.name === "medium"), loadPeople(),
    ]);
    const W = worldUniforms(surfaces);
    const info = analyseTrack(circuit, data);
    onStage("Painting the ground", 0.5);
    await breathe();
    classMap(circuit, q.classMap, W);
    const gm = groundMaterial(circuit, W);
    const world = new THREE.Group();
    world.add(buildGround(circuit, gm), buildRoad(circuit, info, W, low), buildVerge(circuit, info, gm, W));
    const pit = buildPitLane(circuit, W);
    if (pit) world.add(pit);
    const wall = buildPitWall(circuit, W);
    if (wall) world.add(wall);
    const water = buildWater(circuit, W);
    if (water) world.add(water);
    onStage("Raising grandstands and trees", 0.65);
    await breathe();
    const night = Sky.isNight(data.manifest.start_epoch, data.circuit.lat, data.circuit.lon);
    const scenery = buildScenery(circuit, W, q, night, sheets, data.manifest, info);
    world.add(scenery.group);
    let lamps: Lamps | null = null;
    if (night) {
      const f = floodMap(circuit, scenery.lamps);
      W.uFloodMap.value = f.map;
      lamps = new Lamps(scenery.lamps, f.gain, W);
    }
    onStage("Rolling out the cars", 0.8);
    await breathe();
    const motion = new Motion(data, circuit, info);
    const field = new Field(data.manifest, data, motion, q, W, model, paint);
    const director = new Director(data, circuit, motion, placeTowers(circuit, scenery.blockers, scenery.trees.canopy));
    if (wall) scenery.casters.push(wall);
    const stage = new Stage(r, data, clock, q, circuit, W, world, scenery, motion, field, director, new Effects(q, W, model[2], lamps, circuit, data.manifest), lamps);
    stage.post = await Post.create(r, stage.scene, stage.cameras.camera, q, W.uNoise.value);
    onStage("Compiling shaders", 0.9);
    await breathe();
    stage.step(clock.t, 0, 0);
    await r.compileAsync(stage.scene, stage.cameras.camera);
    return stage;
  }

  private sky: Sky;
  private post!: Post;

  private constructor(readonly renderer: THREE.WebGLRenderer, private data: ReplayData, private clock: RaceClock, readonly q: Quality, circuit: CircuitModel, private W: WorldUniforms, world: THREE.Group, private scenery: Scenery, motion: Motion, field: Field, director: Director, readonly effects: Effects, private lamps: Lamps | null) {
    this.circuit = circuit;
    this.motion = motion;
    this.field = field;
    this.director = director;
    this.scene.add(world, field.group);
    this.scene.add(effects.group);
    this.sky = new Sky(renderer, this.scene, circuit, W, q, data.manifest.start_epoch, scenery.casters);
    this.cameras = new Cameras(circuit, motion, field, director, scenery.trees.cover);
  }

  resize(w: number, h: number) {
    this.size = { w, h };
    const max = Math.min(this.q.maxDpr, window.devicePixelRatio || 1);
    if (!this.dprSet) { this.dpr = max; this.dprSet = true; }
    this.dpr = Math.min(this.dpr, max);
    this.applySize();
  }
  private dprSet = false;
  private applySize() {
    this.stats.dpr = this.dpr;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.size.w, this.size.h, false);
    this.post.resize(this.size.w, this.size.h);
    this.cameras.camera.aspect = this.size.w / Math.max(1, this.size.h);
    this.cameras.camera.updateProjectionMatrix();
  }
  setDpr(v: number) { this.dpr = v; this.applySize(); }

  start() {
    this.last = performance.now();
    const loop = () => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      const now = performance.now(), dt = (now - this.last) / 1000;
      this.last = now;
      this.frame(dt);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private frame(dt: number) {
    const { clock, data } = this;
    void data.ensure(clock.t);
    clock.waiting = !data.has(clock.t);
    clock.advance(dt);
    const t = clock.t, dtRace = Math.abs(t - this.lastT) < 8 ? t - this.lastT : 0;
    if (!clock.waiting) this.step(t, dt, dtRace);
    this.lastT = t;
    this.renderer.info.reset();
    const cut = this.cameras.cutCount !== this.cut;
    this.cut = this.cameras.cutCount;
    this.post.render(Math.min(dt, 0.1), {
      cut, moving: clock.playing && !clock.waiting, exposure: this.sky.exposure, focus: this.cameras.focus, dof: this.cameras.dof, cars: this.nearCars(), wet: this.W.uWet.value, night: this.sky.night, lens: this.lens(),
    });
    this.onFrame?.(dt, dtRace);
    this.governor(dt);
    this.tick += dt;
    if (this.tick > 0.1) { this.tick = 0; this.onTick?.(t); }
  }

  /** Everything that depends on race time, in order. */
  step(t: number, dt: number, dtRace: number) {
    const { motion, field, cameras, W } = this;
    const w = wetnessAt(this.data.manifest, t);
    if (Math.abs(t - this.lightAt) > 4) {
      const cloud = cloudAt(this.data.manifest, t, this.sky.elevation);
      const lit = !!this.lamps;
      this.sky.update(t, cloud, w, lit, this.lightAt < -1e8);
      if (this.lightAt < -1e8) this.sky.update(t, cloudAt(this.data.manifest, t, this.sky.elevation), w, lit, true);
      this.post?.film.uniforms.get("uTint")!.value.set(...(this.sky.night ? [1, 1, 1] : [1.03, 1, 0.96]) as [number, number, number]);
      this.lightAt = t;
    }
    W.uWet.value = w.wet;
    W.uRain.value = w.rain;
    W.uTime.value = t;
    const flags = this.data.manifest.status;
    let f = 0;
    while (f + 1 < flags.length && flags[f + 1][0] <= t) f++;
    this.scenery.update(t, flags[f][1], t - flags[f][0], cameras.camera.position);
    motion.update(t);
    field.place();
    cameras.update(t, dt, dtRace, this.clock.speed);
    field.update(t, dtRace, cameras.camera, cameras.focus, w.wet, cameras.shot?.kind === "cockpit" ? cameras.onboard : -1);
    this.scenery.trees.update(cameras.camera.position, this.q.name === "ultra" ? 260 : this.q.name === "high" ? 170 : 90);
    const sh = cameras.shot;
    W.uClear.value = sh && sh.tower >= 0 ? cameras.camera.position.distanceTo(cameras.focus) - 5 : cameras.onboard >= 0 ? 0 : 6;
    this.effects.update(t, dt, dtRace, motion, field, cameras.camera, w, this.sky, cameras.onboard >= 0);
    if (this.lamps && this.sky.night) this.sky.keyDir.copy(this.lamps.update(cameras.focus, this.sky.sun.intensity));
    this.sky.aim(cameras.focus, cameras.focusRadius);
  }

  /** 0..1, how close the camera is to a grandstand */
  nearStands() {
    const p = this.cameras.camera.position;
    let d = Infinity;
    for (const b of this.scenery.stands) d = Math.min(d, Math.hypot(b.x - p.x, -b.y - p.z) - b.r);
    return Math.min(1, Math.max(0, 1 - d / 220));
  }

  /** What the glass and the hot air in front of it do: drops, shimmer over the road, exhaust heat. */
  private lens(): LensState {
    const s = this.lensState, cam = this.cameras.camera, zoom = 40 / cam.fov;
    s.time = this.clock.t;
    s.heat = this.effects.heat;
    s.drops = this.effects.drops;
    s.jets.length = 0;
    if (this.cameras.onboard >= 0) return s;
    this.motion.cars.map((c, i) => ({ c, p: this.field.poses[i], d: c.shown && c.d ? this.field.poses[i].pos.distanceTo(cam.position) : Infinity }))
      .filter((x) => x.d < 45 * zoom && x.c.throttle > 20).sort((a, b) => a.d - b.d).slice(0, JETS)
      .forEach(({ c, p, d }) => s.jets.push({ p, d, power: (c.throttle / 100) * (1 - 0.6 * this.W.uWet.value) }));
    return s;
  }
  private lensState: LensState = { time: 0, heat: 0, drops: 0, jets: [] };

  private near = Array.from({ length: 6 }, () => ({ pos: new THREE.Vector3(), step: new THREE.Vector3(), fwd: new THREE.Vector3() }));
  /** where each car was in the last picture */
  private was: (THREE.Vector3 | null)[] = [];
  private nearCars() {
    const cam = this.cameras.camera.position;
    const list = this.motion.cars.map((c, i) => ({ c, i, d: c.shown ? this.field.poses[i].pos.distanceToSquared(cam) : Infinity })).filter((x) => x.d < 200 * 200).sort((a, b) => a.d - b.d).slice(0, 6);
    const out = list.map(({ i }, k) => {
      const n = this.near[k], p = this.field.poses[i], w = this.was[i];
      n.pos.copy(p.pos);
      n.fwd.copy(p.fwd);
      if (w) n.step.subVectors(p.pos, w); else n.step.set(0, 0, 0);
      return n;
    });
    this.motion.cars.forEach((c, i) => { this.was[i] = c.shown ? (this.was[i] ?? new THREE.Vector3()).copy(this.field.poses[i].pos) : null; });
    return out;
  }

  /** Trade resolution for smoothness when the GPU cannot keep up, and give it back when it can. */
  private spent = 0;
  private governor(dt: number) {
    if (dt > 0.4) return;
    this.times.push(dt);
    this.spent += dt;
    if (this.times.length < 45 && this.spent < 0.9) return;
    this.spent = 0;
    const s = [...this.times].sort((a, b) => a - b);
    const mid = s[s.length >> 1];
    this.stats.fps = 1 / mid;
    this.stats.p95 = s[Math.floor(s.length * 0.95)] * 1000;
    this.stats.calls = this.renderer.info.render.calls;
    this.stats.tris = this.renderer.info.render.triangles;
    this.times.length = 0;
    if (!this.autoDpr) return;
    const max = Math.min(this.q.maxDpr, window.devicePixelRatio || 1);
    // built-in graphics chips: a sharper picture at 40 a second beats a blurred one at 60
    const low = this.q.name === "low", want = low ? 1 / 42 : 1 / 57, least = low ? 0.55 : 0.6;
    this.slow = mid > want * 1.1 ? this.slow + 1 : 0;
    this.quick = mid < want * (low ? 0.8 : 0.98) ? this.quick + 1 : 0;
    if (this.slow >= (mid > want * 1.5 ? 1 : 2) && this.dpr > least) {
      // most of the cost is per pixel, so go straight to about the size that fits
      this.dpr = Math.max(least, this.dpr * Math.min(0.92, Math.max(0.6, Math.sqrt(want / mid))));
      this.slow = 0;
      this.quick = -20;
      this.applySize();
    }
    else if (this.quick >= 8 && this.dpr < max) { this.dpr = Math.min(max, this.dpr * 1.1); this.quick = 0; this.applySize(); }
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
        mat.dispose();
      }
    });
    this.W.uNoise.value.dispose();
    this.W.uClass.value?.dispose();
    this.sky.dispose();
    this.scenery.dispose();
    this.post.dispose();
    this.renderer.dispose();
    this.onFrame = this.onTick = null;
    this.painters.clear();
    this.scene.clear();
  }
}
