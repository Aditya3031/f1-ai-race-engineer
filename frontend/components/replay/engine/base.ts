/** What every 3D stage does: size, frame loop, resolution control, the lens chain and tidying up. */
import * as THREE from "three";
import type { CarState } from "@/lib/replay/motion";
import type { Effects } from "./effects";
import type { Field } from "./field";
import { Lawn } from "./lawn";
import { JETS, MOVERS, Post, type LensState, type Mover } from "./post";
import type { Quality } from "./quality";
import { Shine } from "./shine";
import { Sky } from "./sky";
import type { World } from "./world";

export interface FrameStats { fps: number; p95: number; dpr: number; calls: number; tris: number }

export abstract class BaseStage {
  readonly scene = new THREE.Scene();
  readonly stats: FrameStats = { fps: 0, p95: 0, dpr: 1, calls: 0, tris: 0 };
  /** things that repaint every frame outside React */
  readonly painters = new Set<() => void>();
  /** lets tests hold the resolution still */
  autoDpr = true;
  readonly renderer: THREE.WebGLRenderer;
  readonly q: Quality;
  protected sky: Sky;
  protected post!: Post;
  protected shine: Shine | null = null;
  protected lawn: Lawn | null = null;
  protected disposed = false;
  private raf = 0;
  private last = 0;
  private times: number[] = [];
  private dpr = 1;
  private dprSet = false;
  private size = { w: 1, h: 1 };
  private slow = 0;
  private quick = 0;
  private spent = 0;

  constructor(protected readonly world: World, startEpoch: number) {
    this.renderer = world.r;
    this.q = world.q;
    this.scene.add(world.group);
    this.sky = new Sky(world.r, this.scene, world.circuit, world.W, world.q, startEpoch, world.scenery.casters);
    if (world.q.shine[0]) this.shine = new Shine(world.r, this.scene, world.W, world.q.shine[0], world.q.shine[1], this.sky.disc);
    if (world.q.lawn[2]) {
      const { circuit: c } = world;
      this.lawn = new Lawn(world.r, this.scene, world.W, world.q, (x, z) => c.ground(x, -z), c.biome !== "desert");
      this.scene.add(this.lawn.group);
    }
  }

  abstract get camera(): THREE.PerspectiveCamera;
  /** one picture; `dt` is the real time since the last one */
  protected abstract frame(dt: number): void;

  /** The lens chain and the first picture, so nothing has to be compiled while driving. */
  protected async finish(first: () => void) {
    this.post = new Post(this.renderer, this.scene, this.camera, this.q, this.world.W);
    first();
    // shaders depend on what they draw into
    this.renderer.setRenderTarget(this.post.target);
    await this.renderer.compileAsync(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
  }

  private fullDpr() { return Math.min(this.q.maxDpr, window.devicePixelRatio || 1); }

  resize(w: number, h: number) {
    this.size = { w, h };
    const max = this.fullDpr();
    if (!this.dprSet) { this.dpr = max; this.dprSet = true; }
    this.dpr = Math.min(this.dpr, max);
    this.applySize();
  }
  private applySize() {
    // the canvas keeps the screen's own sharpness; only the scene behind it is drawn smaller
    const full = this.fullDpr(), c = this.renderer.domElement;
    this.stats.dpr = this.dpr;
    if (this.renderer.getPixelRatio() !== full) this.renderer.setPixelRatio(full);
    if (c.width !== Math.floor(this.size.w * full) || c.height !== Math.floor(this.size.h * full)) this.renderer.setSize(this.size.w, this.size.h, false);
    this.post.resize(c.width, c.height, this.dpr / full);
    this.camera.aspect = this.size.w / Math.max(1, this.size.h);
    this.camera.updateProjectionMatrix();
  }
  setDpr(v: number) { this.dpr = v; this.applySize(); }

  start() {
    this.last = performance.now();
    const loop = () => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      const now = performance.now(), dt = (now - this.last) / 1000;
      this.last = now;
      this.renderer.info.reset();
      this.frame(dt);
      this.governor(dt);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** What the glass and the hot air in front of it do: drops, shimmer over the road, exhaust heat. */
  protected lens(time: number, cars: CarState[], field: Field, fx: Pick<Effects, "heat" | "drops">, onboard: boolean): LensState {
    const s = this.lensState, cam = this.camera, zoom = 40 / cam.fov;
    s.time = time;
    s.heat = fx.heat;
    s.drops = fx.drops;
    s.jets.length = 0;
    if (onboard) return s;
    cars.map((c, i) => ({ c, p: field.poses[i], d: c.shown && c.d ? field.poses[i].pos.distanceTo(cam.position) : Infinity }))
      .filter((x) => x.d < 45 * zoom && x.c.throttle > 20).sort((a, b) => a.d - b.d).slice(0, JETS)
      .forEach(({ c, p, d }) => s.jets.push({ p, d, power: (c.throttle / 100) * (1 - 0.6 * this.world.W.uWet.value) }));
    return s;
  }
  private lensState: LensState = { time: 0, heat: 0, drops: 0, jets: [] };

  private near: Mover[] = Array.from({ length: MOVERS }, () => ({ now: new THREE.Matrix4(), was: new THREE.Matrix4() }));
  /** where each car was in the last picture */
  private was: (THREE.Matrix4 | null)[] = [];
  /** the nearest cars, where they are and where they were: pictures are combined and blurred along that */
  protected nearCars(cars: CarState[], field: Field) {
    const cam = this.camera.position, reach = (200 * 40) / this.camera.fov;
    const list = cars.map((c, i) => ({ i, d: c.shown ? field.poses[i].pos.distanceTo(cam) : Infinity })).filter((x) => x.d < reach).sort((a, b) => a.d - b.d).slice(0, MOVERS);
    const out = list.map(({ i }, k) => {
      const n = this.near[k];
      n.now.copy(field.poses[i].m);
      n.was.copy(this.was[i] ?? n.now);
      return n;
    });
    cars.forEach((c, i) => { this.was[i] = c.shown ? (this.was[i] ?? new THREE.Matrix4()).copy(field.poses[i].m) : null; });
    return out;
  }

  /** 0..1, how close the camera is to a grandstand */
  nearStands() {
    const p = this.camera.position;
    let d = Infinity;
    for (const b of this.world.scenery.stands) d = Math.min(d, Math.hypot(b.x - p.x, -b.y - p.z) - b.r);
    return Math.min(1, Math.max(0, 1 - d / 220));
  }

  /** how far inside a tunnel a car is: 0 outside .. 1 */
  inTunnel(c: { s: number } | undefined) {
    const { centre, file } = this.world.circuit, L = centre.length;
    let d = 0;
    if (c) for (const [from, to] of file.tunnels ?? []) { const n = (((to - from) % L) + L) % L, x = (((c.s - from) % L) + L) % L; if (x < n) d = Math.max(d, Math.min(x, n - x) + 4); }
    return Math.min(1, d / 16);
  }

  /** Trade resolution for smoothness when the GPU cannot keep up, and give it back when it can. */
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
    const max = this.fullDpr();
    // built-in graphics chips: a sharper picture at 40 a second beats a blurred one at 60
    const low = this.q.name === "low", want = low ? 1 / 42 : 1 / 57, least = (low ? 0.5 : 0.55) * max;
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
    const { W, scenery } = this.world;
    W.uNoise.value.dispose();
    W.uClass.value?.dispose();
    this.sky.dispose();
    scenery.dispose();
    this.post?.dispose();
    this.shine?.dispose();
    this.lawn?.dispose();
    this.renderer.dispose();
    this.painters.clear();
    this.scene.clear();
  }
}
