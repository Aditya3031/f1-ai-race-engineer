/**
 * Air and contact effects. Every one is a visual approximation set off by recorded
 * data; nobody measured the spray, smoke or sparks themselves:
 *
 *   spray        wet road and speed, drifting with the recorded wind
 *   rain         the feed's rain flag
 *   sparks       top speed, compressions in the road, fuel still on board
 *   wheelspin    throttle and speed when pulling away from the grid or the pit box
 *   brake dust   braking and speed
 *   dust         speed, and a recorded path that runs off the tarmac
 *
 * Lock-ups, punctures and contact are not in the feed, so none are shown. In the game the
 * physics knows what every tyre does, and `felt` shows that instead.
 */
import * as THREE from "three";
import type { CircuitModel } from "@/lib/replay/circuit";
import { rng, smoothstep } from "@/lib/replay/circuit";
import type { CarState } from "@/lib/replay/motion";
import { AXLE_F, AXLE_R, TRACK_F, TRACK_R, type CarLevel } from "./car";
import { CarShade } from "./carshade";
import { place, type CarPose, type Field } from "./field";
import type { Lamps } from "./lamps";
import { BEHIND, Puffs, Streaks, TAILS, type Recipe } from "./particles";
import type { Quality } from "./quality";
import { TRAILS, type WorldUniforms } from "./shared";
import type { Sky } from "./sky";

const WATER: [number, number, number] = [0.8, 0.82, 0.85];
/** thrown up by a rear tyre */
const PLUME: Recipe = { span: 2.1, from: 0.45, to: 3.9, alpha: 0.2, drag: 1.7, lift: -0.7, stretch: 1.5, colour: WATER };
/** lifted by the floor and rear wing */
const TAIL: Recipe = { span: 2.7, from: 0.7, to: 5.2, alpha: 0.13, drag: 1.5, lift: -0.5, stretch: 1.2, colour: WATER };
/** off a front tyre, sideways */
const FAN: Recipe = { span: 0.42, from: 0.22, to: 1.3, alpha: 0.2, drag: 3, lift: -5, stretch: 1.6, colour: WATER };
/** what stays hanging over the road */
const MIST: Recipe = { span: 6, from: 3, to: 9.5, alpha: 0.05, drag: 0.8, lift: 0.02, stretch: 0.3, colour: WATER };
const WHEELSPIN: Recipe = { span: 1.5, from: 0.35, to: 3, alpha: 0.24, drag: 2.2, lift: 0.7, stretch: 0.6, colour: [0.66, 0.67, 0.7] };
const CARBON: Recipe = { span: 0.5, from: 0.14, to: 0.95, alpha: 0.13, drag: 4, lift: 0.2, stretch: 1.4, colour: [0.06, 0.055, 0.05] };
const dust = (colour: [number, number, number], alpha: number, to: number): Recipe => ({ span: 2.4, from: 0.7, to, alpha, drag: 1.6, lift: 0.1, stretch: 1, colour });

/** loose stones and clods of earth: small, heavy and quickly gone */
const STONES: Recipe = { span: 0.9, from: 0.05, to: 0.05, alpha: 0.95, drag: 0.25, lift: -9.8, stretch: 0.25, colour: [0.46, 0.41, 0.34] };
const EARTH: Recipe = { span: 0.8, from: 0.06, to: 0.05, alpha: 0.95, drag: 0.35, lift: -9.8, stretch: 0.2, colour: [0.13, 0.12, 0.06] };
/** what lies in splinters after a knock */
const CHIPS: Recipe = { span: 1.6, from: 0.09, to: 0.09, alpha: 1, drag: 0.7, lift: -9, stretch: 0.3, colour: [0.03, 0.03, 0.034] };

/** an engine that is dying, and rubber torn off a flat tyre */
const SMOKE: Recipe = { span: 3.6, from: 0.4, to: 3.8, alpha: 0.34, drag: 1.3, lift: 1.5, stretch: 0.5, colour: [0.2, 0.2, 0.21] };
const SHREDS: Recipe = { span: 0.9, from: 0.07, to: 0.07, alpha: 1, drag: 0.5, lift: -9, stretch: 0.4, colour: [0.02, 0.02, 0.02] };

/** seconds of air played through before a shot opens */
const LEAD = 2.6;

/** The cars, and in a replay also the way to look at another moment. */
export interface Actors { cars: CarState[]; update?(t: number): void }

export class Effects {
  readonly group = new THREE.Group();
  /** thin, fast and bright: drawn last, see post.ts */
  readonly late = new THREE.Group();
  /** for the lens: heat over the road (0..1), and drops on the glass (0..1) */
  heat = 0;
  drops = 0;
  private puffs: Puffs;
  private sparks: Streaks;
  private rain: Rain;
  private shade: CarShade;
  private carry = Array.from({ length: 32 }, () => new Float32Array(16));
  private seed = 1;
  private thin: Recipe;
  private thick: Recipe;
  private wind = new THREE.Vector3();
  private lastCam = new THREE.Vector3(1e9, 0, 0);
  private camV = new THREE.Vector3();
  private pose: CarPose = { m: new THREE.Matrix4(), pos: new THREE.Vector3(), q: new THREE.Quaternion(), fwd: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3() };

  constructor(private q: Quality, private W: WorldUniforms, model: CarLevel, private lamps: Lamps | null, private c: CircuitModel, private race: { air: (t: number) => { track: number; east: number; north: number }; length: number }) {
    this.puffs = new Puffs(q.particles, W);
    this.sparks = new Streaks(Math.round(q.particles * 0.5), W);
    this.rain = new Rain(Math.round(q.particles * 1.6), q.name === "low" ? 0 : Math.round(q.particles * 1.4), W);
    this.shade = new CarShade(model, 24);
    this.group.add(this.puffs.mesh, this.shade.mesh);
    this.late.add(this.sparks.mesh, this.rain.mesh);
    const sand = c.biome === "desert";
    this.thin = dust(sand ? [0.62, 0.52, 0.4] : [0.42, 0.4, 0.36], sand ? 0.045 : 0.018, 3.6);
    this.thick = dust(sand ? [0.66, 0.55, 0.42] : [0.5, 0.45, 0.36], 0.24, 5);
  }

  private rand() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647; }

  update(t: number, dtReal: number, dtRace: number, motion: Actors, field: Field, cam: THREE.PerspectiveCamera, w: { wet: number; rain: number }, sky: Sky, onboard: boolean, focus: THREE.Vector3) {
    const air = this.race.air(t);
    this.wind.set(air.east * 0.5, 0, -air.north * 0.5); // slower near the ground than at the weather mast
    this.puffs.light.uAir.value.copy(sky.air);
    this.puffs.light.uBeam.value.copy(sky.sun.color).multiplyScalar(sky.sun.intensity / Math.PI);

    const cut = this.lastCam.distanceToSquared(cam.position) > 60 * 60, jumped = Math.abs(dtRace) > 2 || dtRace < 0;
    this.camV.subVectors(cam.position, this.lastCam).divideScalar(Math.max(dtReal, 0.004));
    if (cut || this.camV.lengthSq() > 120 * 120) this.camV.set(0, 0, 0);
    this.lastCam.copy(cam.position);

    this.shade.begin(sky.night && !!this.lamps);
    motion.cars.forEach((c, i) => {
      if (c.shown && field.poses[i].pos.distanceToSquared(cam.position) < 700 * 700) this.shade.add(field.poses[i], sky.night ? this.lamps : null);
    });
    this.shade.end();

    if ((cut || jumped) && motion.update) this.lead(t, motion, cam, w.wet);
    else if (dtRace > 0) {
      const dt = Math.min(dtRace, 0.25);
      motion.cars.forEach((c, i) => { if (c.shown) this.emit(t, dt, c, i, field.poses[i], cam, w.wet); });
      this.puffs.step(dt, this.wind);
      this.sparks.step(dt);
    } else if (dtRace < 0) { this.puffs.step(dtRace, this.wind); this.sparks.step(dtRace); }
    this.sparks.view.uCamV.value.copy(this.camV);
    this.sparks.view.uPix.value = Math.tan((cam.fov * Math.PI) / 360) / 540;
    this.tails(t, motion, field, cam, w.wet);
    this.tracks(motion, field, focus, w.wet);

    this.rain.update(t, cam.position, this.camV, w.rain, sky.air, Math.min(0.1, Math.max(0, dtRace)));
    // hot tarmac shimmers in the dry; how hot it was is recorded
    this.heat = smoothstep(26, 46, air.track) * (1 - smoothstep(0, 0.2, w.wet));
    this.drops = onboard ? w.rain : 0;
  }

  /** Nothing hangs in the air any more. */
  clear() { this.puffs.clear(); this.sparks.clear(); for (const c of this.carry) c.fill(0); }

  /** Play the seconds before this moment through, so the air is already right when a picture starts. */
  private lead(t: number, motion: Actors, cam: THREE.PerspectiveCamera, wet: number) {
    this.clear();
    const h = 0.1;
    for (let u = t - LEAD; u < t - h / 2; u += h) {
      motion.update!(u);
      motion.cars.forEach((c, i) => {
        if (!c.shown) return;
        place(c, this.pose);
        this.emit(u, h, c, i, this.pose, cam, wet);
      });
      this.puffs.step(h, this.wind);
      this.sparks.step(h);
    }
    motion.update!(t);
  }

  /** How many puffs of one kind are due: `per` a second, carried over between pictures. */
  private due(car: number, kind: number, per: number, dt: number) {
    const c = this.carry[car], n = (c[kind] += Math.max(0, per) * dt), whole = Math.min(40, Math.floor(n));
    c[kind] = n - Math.floor(n);
    return whole;
  }

  private emit(t: number, dt: number, c: CarState, i: number, pose: CarPose, cam: THREE.PerspectiveCamera, wet: number) {
    const d = pose.pos.distanceTo(cam.position), seen = (d * cam.fov) / 40;
    if (d > 520) return;
    const v = Math.hypot(c.vx, c.vy), g = c.pz, r = () => this.rand();
    // cars that fill less of the picture get fewer, larger puffs
    const share = (seen < 45 ? 1 : seen < 110 ? 0.6 : 0.3) * Math.min(1, this.q.particles / 2500), dense = share ** -0.6, big = share ** -0.25;
    /** a point on the car as it was at a random moment of this step */
    const at = (x: number, y: number, z: number) => { P.copy(pose.pos).addScaledVector(pose.fwd, x - r() * v * dt).addScaledVector(pose.right, z); P.y += y; };
    const go = (fwd: number, up: number, side: number) => { V.copy(pose.fwd).multiplyScalar(fwd).addScaledVector(pose.right, side); V.y += up; };
    const soak = smoothstep(0.08, 0.7, wet), quick = smoothstep(9, 62, v);

    if (soak > 0) {
      const k = soak * (0.35 + 0.65 * quick) * dense;
      for (let n = this.due(i, 0, v * 1.5 * share * smoothstep(5, 14, v), dt); n > 0; n--) {
        const s = r() < 0.5 ? 1 : -1;
        at(AXLE_R - 0.35, 0.12 + r() * 0.42, s * (TRACK_R + (r() - 0.5) * 0.36));
        go(v * (0.34 + r() * 0.26), (1.4 + r() * 3.4) * quick, s * (0.2 + r() * 1.7) + (r() - 0.5));
        this.puffs.emit(P, V, g, PLUME, k, big, r(), r());
      }
      for (let n = this.due(i, 1, v * 0.6 * share * smoothstep(14, 30, v), dt); n > 0; n--) {
        at(-2.45, 0.3 + r() * 0.5, (r() - 0.5) * 0.9);
        go(v * (0.42 + r() * 0.22), (3 + r() * 4.4) * quick, (r() - 0.5) * 1.6);
        this.puffs.emit(P, V, g, TAIL, k, big, r(), r());
      }
      if (seen < 60) for (let n = this.due(i, 2, v * 0.55 * share, dt); n > 0; n--) {
        const s = r() < 0.5 ? 1 : -1;
        at(AXLE_F - 0.3, 0.08 + r() * 0.2, s * (TRACK_F + 0.15));
        go(v * (0.55 + r() * 0.25), 1.2 + r() * 2.2 * quick, s * (1.5 + r() * 2.6));
        this.puffs.emit(P, V, g, FAN, k, 1, r(), r());
      }
      for (let n = this.due(i, 3, v * 0.09 * share * quick, dt); n > 0; n--) {
        at(-4 - r() * 6, 0.9 + r() * 0.9, (r() - 0.5) * 3);
        go(v * 0.12, 0.3, (r() - 0.5) * 1.2);
        this.puffs.emit(P, V, g, MIST, k, big, r(), r());
      }
      if (wet > 0.3) { if (c.slip) this.felt(dt, c, i, pose, v, 0, share, dense, big, at, go); return; }
    }

    const dry = 1 - soak;
    if (c.slip) { this.felt(dt, c, i, pose, v, dry, share, dense, big, at, go); return; }
    if (c.d && v > 0.8 && v < 30 && c.throttle > 25 && c.accel > 2.5) {
      const slip = (0.45 + 0.55 * (c.throttle / 100)) * (1 - v / 30) * dry;
      for (let n = this.due(i, 2, 70 * slip * share, dt); n > 0; n--) {
        const s = r() < 0.5 ? 1 : -1;
        at(AXLE_R - 0.3, 0.06 + r() * 0.12, s * (TRACK_R + (r() - 0.5) * 0.3));
        go(v * 0.25 - 1 - r() * 2.4, 0.3 + r() * 0.8, (r() - 0.5) * 1.8);
        this.puffs.emit(P, V, g, WHEELSPIN, slip * dense, big, r(), r());
      }
    }
    if (c.d && c.brake && v > 45 && c.accel < -22 && seen < 70) {
      for (let n = this.due(i, 4, 26 * share, dt); n > 0; n--) {
        const s = r() < 0.5 ? 1 : -1;
        at(AXLE_F - 0.15, 0.25 + r() * 0.2, s * (TRACK_F - 0.05));
        go(v * 0.7, 0.4 + r() * 0.8, s * (0.5 + r()));
        this.puffs.emit(P, V, g, CARBON, dry, 1, r(), r());
      }
    }
    // the feed itself has to put a moving car well beyond the edge before it raises a cloud
    const beyond = c.inPit ? 0 : Math.abs(c.lat) - (c.lat > 0 ? this.c.left[c.i] : this.c.right[c.i]);
    const off = smoothstep(1.6, 3.2, beyond) * smoothstep(6, 18, v);
    if (off > 0) for (let n = this.due(i, 5, v * 1.3 * share, dt); n > 0; n--) {
      const s = r() < 0.5 ? 1 : -1;
      at(AXLE_R - 0.3, 0.1 + r() * 0.3, s * TRACK_R);
      go(v * (0.25 + r() * 0.2), 0.8 + r() * 2.2, s * r() * 1.6);
      this.puffs.emit(P, V, g, this.thick, off * dry * dense, big, r(), r());
    } else if (v > 30 && !c.inPit) for (let n = this.due(i, 5, v * 0.16 * share, dt); n > 0; n--) {
      at(-2.6 - r() * 2, 0.15 + r() * 0.35, (r() - 0.5) * 1.8);
      go(v * 0.22, 0.5 + r() * 0.8, (r() - 0.5) * 2);
      this.puffs.emit(P, V, g, this.thin, dry * smoothstep(30, 60, v) * dense, big, r(), r());
    }

    if (c.d && v > 58 && d < 260) this.skid(t, dt, c, v, g, at, go);
  }

  /** From the game's physics: smoke where a tyre slides, dirt where it leaves the road, sparks where the floor or a wall touches. */
  private felt(dt: number, c: CarState, i: number, pose: CarPose, v: number, dry: number, share: number, dense: number, big: number, at: (x: number, y: number, z: number) => void, go: (f: number, u: number, s: number) => void) {
    const r = () => this.rand(), g = c.quat ? this.c.ground(c.px, c.py) : c.pz, h = c.harm, lively = Math.min(1, this.q.particles / 2500);
    if (h && h.power < 0.7) for (let n = this.due(i, 15, 34 * (0.75 - h.power) * share, dt); n > 0; n--) {
      P.copy(pose.pos).addScaledVector(pose.fwd, -1.3 - r() * 0.8 - r() * v * dt).addScaledVector(pose.up, 0.55 + r() * 0.2).addScaledVector(pose.right, (r() - 0.5) * 0.5);
      go(v * 0.45, 0.8 + r() * 1.4, (r() - 0.5) * 0.8);
      this.puffs.emit(P, V, g, SMOKE, (1 - h.power) * dense, big, r(), r());
    }
    if (c.quat) {
      // sliding on its side or roof: sparks and dust from wherever it touches
      const rub = (c.scrape ?? 0) * smoothstep(3, 22, v), soft = c.under![0] >= 3;
      for (let n = this.due(i, 14, (soft ? 90 : 620) * rub * lively, dt); n > 0; n--) {
        P.copy(pose.pos).addScaledVector(pose.fwd, (r() - 0.5) * 4.4 - r() * v * dt).addScaledVector(pose.up, 0.45).addScaledVector(pose.right, (r() - 0.5) * 1.1);
        P.y = g + 0.04;
        V.set(c.vx, 0, -c.vy).multiplyScalar(0.35 + r() * 0.5);
        V.x += (r() - 0.5) * 6; V.z += (r() - 0.5) * 6; V.y = 0.5 + r() * r() * 6;
        if (soft) this.puffs.emit(P, V, g, this.thick, 0.9 * dense, big, r(), r()); else this.sparks.emit(P, V, g + 0.012, 0.15 + r() * r() * 0.8);
      }
    }
    for (let w = 0; w < 4; w++) {
      if (h && h.lost & (16 << w)) {
        // the bare corner drags over the road
        if (!c.quat && c.under![w] < 3) for (let n = this.due(i, 10 + w, 520 * smoothstep(2, 24, v) * lively, dt); n > 0; n--) {
          at((w < 2 ? AXLE_F : AXLE_R) - 0.2, 0.02, (w % 2 ? 1 : -1) * (0.5 + r() * 0.25));
          go(v * (0.35 + r() * 0.5), 0.4 + r() * r() * 5, (r() - 0.5) * 7);
          this.sparks.emit(P, V, g + 0.012, 0.12 + r() * r() * 0.7);
        }
        continue;
      }
      if (h && h.flat[w] > 0.3 && c.under![w] < 3 && v > 12) for (let n = this.due(i, 10 + w, 16 * h.flat[w] * share, dt); n > 0; n--) {
        at((w < 2 ? AXLE_F : AXLE_R) - 0.3, 0.1 + r() * 0.3, (w % 2 ? 1 : -1) * (TRACK_F + (r() - 0.5) * 0.3));
        go(v * (0.2 + r() * 0.5), 1 + r() * 4, (r() - 0.5) * 5);
        this.puffs.emit(P, V, g, SHREDS, 1, 0.5 + r() * 1.5, r(), r());
      }
      const front = w < 2, s = w % 2 ? 1 : -1, x = front ? AXLE_F : AXLE_R, z = s * (front ? TRACK_F : TRACK_R), kind = c.under![w], slide = c.slip![w] * 0.11 * Math.max(3.2, v);
      if (kind >= 3) {
        const k = smoothstep(3, 24, Math.max(v, slide)), gravel = kind === 4;
        for (let n = this.due(i, 6 + w, (gravel ? 26 : 9) * k * share, dt); n > 0; n--) {
          at(x - 0.3, 0.1 + r() * 0.25, z + (r() - 0.5) * 0.3);
          go(v * (0.3 + r() * 0.25), 0.7 + r() * 1.8, s * r() * 1.5);
          this.puffs.emit(P, V, g, this.thick, k * dense * (gravel ? 1 : 0.35) * (0.25 + 0.75 * dry), big, r(), r());
        }
        for (let n = this.due(i, 10 + w, (gravel ? 90 : 34) * k * share, dt); n > 0; n--) {
          at(x - 0.34, 0.06, z + (r() - 0.5) * 0.34);
          go(v * (0.1 + r() * 0.6), 1.5 + r() * r() * 7, (r() - 0.5) * 5);
          this.puffs.emit(P, V, g, gravel ? STONES : EARTH, 1, 0.6 + r(), r(), r());
        }
        continue;
      }
      const k = smoothstep(3.6, 15, slide) * dry;
      for (let n = this.due(i, 6 + w, 46 * k * share, dt); n > 0; n--) {
        at(x - 0.25, 0.06 + r() * 0.14, z + (r() - 0.5) * 0.3);
        go(v * (0.2 + r() * 0.15), 0.4 + r(), (r() - 0.5) * 1.6);
        this.puffs.emit(P, V, g, WHEELSPIN, (0.45 + 0.75 * k) * dense, big, r(), r());
      }
    }
    if (c.brake && v > 45 && c.accel < -22 && dry > 0.5) for (let n = this.due(i, 4, 26 * share, dt); n > 0; n--) {
      const s = r() < 0.5 ? 1 : -1;
      at(AXLE_F - 0.15, 0.25 + r() * 0.2, s * (TRACK_F - 0.05));
      go(v * 0.7, 0.4 + r() * 0.8, s * (0.5 + r()));
      this.puffs.emit(P, V, g, CARBON, dry, 1, r(), r());
    }
    if (v > 30 && !c.inPit && dry > 0.5) for (let n = this.due(i, 5, v * 0.16 * share, dt); n > 0; n--) {
      at(-2.6 - r() * 2, 0.15 + r() * 0.35, (r() - 0.5) * 1.8);
      go(v * 0.22, 0.5 + r() * 0.8, (r() - 0.5) * 2);
      this.puffs.emit(P, V, g, this.thin, dry * smoothstep(30, 60, v) * dense, big, r(), r());
    }
    const rub = c.quat ? 0 : (c.scrape ?? 0) * smoothstep(18, 50, v) * (0.35 + 0.65 * dry);
    for (let n = this.due(i, 14, 700 * rub * Math.min(1, this.q.particles / 2500), dt); n > 0; n--) {
      const side = (r() < 0.5 ? 1 : -1) * (0.12 + r() * 0.2);
      at(-0.7 - r() * 1.3, 0.02, side);
      go(v * (0.4 + r() * 0.52), 0.4 + r() * r() * 7.5, side * 3 + (r() - 0.5) * 7);
      this.sparks.emit(P, V, g + 0.012, 0.12 + r() * r() * 0.85);
      if (n % 7 === 0) { P.y = g + 0.1; V.y = 0; this.sparks.emit(P, V, g, 0.18, 1); }
    }
    const hard = c.knock ?? 0;
    if (hard > 1) {
      const n = Math.min(110, 8 * hard) * lively;
      for (let k = 0; k < n; k++) {
        at(c.knockX ?? 0, 0.2 + r() * 0.4, -(c.knockY ?? 0));
        go(v * (0.5 + r() * 0.4) + (r() - 0.5) * 6, r() * 5, (r() - 0.5) * 9);
        this.sparks.emit(P, V, g + 0.012, 0.15 + r() * 0.6);
        if (k % 4 === 0 && hard > 4) { go(v * (0.3 + r() * 0.5), 1 + r() * 4, (r() - 0.5) * 7); this.puffs.emit(P, V, g, CHIPS, 1, 0.6 + r() * 1.4, r(), r()); }
      }
    }
  }

  /** Titanium blocks under the floor meet the road where a car is pressed down hardest: at speed, in dips, on full tanks. */
  private skid(t: number, dt: number, c: CarState, v: number, g: number, at: (x: number, y: number, z: number) => void, go: (f: number, u: number, s: number) => void) {
    const z = this.c.centre, h = 14, dip = (z.lerp(z.z, c.s + h) - 2 * z.lerp(z.z, c.s) + z.lerp(z.z, c.s - h)) / (h * h), push = v * v * dip;
    const bump = smoothstep(0.62, 0.95, fract(Math.sin(Math.floor(c.s / 11) * 127.1) * 43758.5)), full = 1 - t / this.race.length;
    const down = smoothstep(68, 90, v) * (0.5 + 0.35 * full) + 0.75 * smoothstep(6, 34, push) + 0.2 * smoothstep(15, 45, Math.max(0, -c.accel));
    const hit = Math.max(0, down * (0.25 + 0.75 * bump) - 0.3);
    if (hit <= 0) return;
    const r = () => this.rand(), i = c.d!.grid ?? 0;
    for (let n = this.due(i % 32, 4, 620 * hit * Math.min(1, this.q.particles / 2500), dt); n > 0; n--) {
      const side = (r() < 0.5 ? 1 : -1) * (0.12 + r() * 0.2);
      at(-0.7 - r() * 1.3, 0.02, side);
      go(v * (0.4 + r() * 0.52), 0.4 + r() * r() * 7.5, side * 3 + (r() - 0.5) * 7);
      this.sparks.emit(P, V, g + 0.012, 0.12 + r() * r() * 0.85);
      if (n % 7 === 0) { P.y = g + 0.1; V.y = 0; this.sparks.emit(P, V, g, 0.18, 1); }
    }
  }

  /** Which cars have just parted the water on the road, for the road's own material. */
  private tracks(motion: Actors, field: Field, focus: THREE.Vector3, wet: number) {
    const { uTrail: { value: at }, uTrailK: { value: how } } = this.W;
    for (const x of how) x.y = 0;
    if (wet < 0.05) return;
    motion.cars.map((c, i) => ({ c, p: field.poses[i], d: c.shown ? field.poses[i].pos.distanceToSquared(focus) : Infinity })).filter((x) => x.d < 180 * 180).sort((a, b) => a.d - b.d).slice(0, TRAILS)
      .forEach(({ c, p }, k) => {
        const v = Math.hypot(c.vx, c.vy);
        at[k].set(p.pos.x, p.pos.z, Math.cos(c.heading), -Math.sin(c.heading));
        how[k].set(c.latAccel / Math.max(64, v * v), smoothstep(2, 14, v) * (4 + 0.32 * v));
      });
  }

  /** Rain lamps of the nearest cars glow in the spray behind them. */
  private tails(t: number, motion: Actors, field: Field, cam: THREE.Camera, wet: number) {
    const u = this.puffs.light.uTail.value;
    for (const x of u) x.w = 0;
    if (wet < 0.25) return;
    const near = motion.cars.map((c, i) => ({ c, p: field.poses[i], d: c.shown && c.d ? field.poses[i].pos.distanceToSquared(cam.position) : Infinity })).filter((x) => x.d < 160 * 160).sort((a, b) => a.d - b.d).slice(0, TAILS);
    near.forEach(({ p }, k) => {
      P.copy(p.pos).addScaledVector(p.fwd, -2.75);
      u[k].set(P.x, P.y + 0.36, P.z, Math.sin(t * 25) > 0 ? 0.3 : 0.012);
    });
  }
}

/** A strip of streaks that tiles: each is as long as a drop falls while a shutter is open. */
function streakSheet() {
  const S = 256, d = new Uint8Array(S * S), rand = rng(77);
  for (let k = 0; k < 420; k++) {
    const x = Math.floor(rand() * S), y0 = Math.floor(rand() * S), len = 14 + Math.floor(rand() * 34), p = 70 + rand() * 185;
    for (let i = 0; i < len; i++) { const q = ((y0 + i) % S) * S + x, v = p * Math.sin((Math.PI * (i + 0.5)) / len) ** 0.6; d[q] = Math.max(d[q], v); }
  }
  const t = new THREE.DataTexture(d, S, S, THREE.RedFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/**
 * Falling rain: sheets of fine streaks at four distances around the camera, leaning
 * into the direction it moves (after S. Lagarde's rain study), and single drops close by.
 */
class Rain {
  readonly mesh = new THREE.Group();
  private u: Record<string, THREE.IUniform> = { uT: { value: 0 }, uCam: { value: new THREE.Vector3() }, uA: { value: 0 }, uVel: { value: new THREE.Vector3() }, uL: { value: new THREE.Color() }, uSheet: { value: null }, uFall: { value: 0 } };
  private fall = 0;

  constructor(n: number, splashes: number, W: WorldUniforms) {
    Object.assign(this.u, { uSolid: W.uSolid, uSolidK: W.uSolidK, uNoise: W.uNoise });
    const p = new Float32Array(n * 6), e = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const x = Math.random(), y = Math.random(), z = Math.random();
      p.set([x, y, z, x, y, z], i * 6);
      e.set([0, 1], i * 2);
    }
    const g = new THREE.BufferGeometry(), flat = { transparent: true, depthWrite: false, depthTest: false, uniforms: this.u };
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    g.setAttribute("aEnd", new THREE.BufferAttribute(e, 1));
    const drops = new THREE.LineSegments(g, new THREE.ShaderMaterial({
      ...flat,
      vertexShader: /* glsl */ `attribute float aEnd; uniform float uT; uniform vec3 uCam, uVel; varying float vA;
        void main(){
          vec3 box = vec3(14.0, 9.0, 14.0), fall = vec3(1.2, -8.6 - 1.4 * fract(position.z * 53.0), 0.6);
          vec3 w = mod(position * box + fall * uT - uCam, box) - box * 0.5;
          vec3 path = (fall - uVel) * 0.012; w += uCam - path * aEnd;
          float d = length(w - uCam);
          // the longer the line a drop is smeared over, the fainter it gets
          vA = min(1.0, 0.16 / length(path)) * smoothstep(0.7, 2.0, d) * min(1.0, 3.5 / d) * smoothstep(7.0, 4.5, d) * (0.5 + 0.5 * aEnd);
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }`,
      fragmentShader: /* glsl */ `${BEHIND} uniform float uA; uniform vec3 uL; varying float vA; void main(){ if (behind()) discard; gl_FragColor = vec4(uL, vA * uA); }`,
    }));
    // a spindle whose ends point where the drops come from and go to
    const spindle = new THREE.CylinderGeometry(1, 1, 2, 40, 1, true);
    this.u.uSheet.value = streakSheet();
    const sheets = new THREE.Mesh(spindle, new THREE.ShaderMaterial({
      ...flat, side: THREE.BackSide,
      vertexShader: /* glsl */ `uniform vec3 uCam, uVel; varying vec3 vD; varying vec2 vS;
        void main(){
          vec3 fall = normalize(vec3(1.2, -9.3, 0.6) - uVel * 0.55), up = -fall, side = normalize(cross(abs(up.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0), up)), out_ = cross(up, side);
          vD = side * position.x + out_ * position.z + up * position.y * 6.0; vS = vec2(uv.x, position.y * 6.0);
          gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vD, 1.0); gl_Position.z = 0.0; }`,
      fragmentShader: /* glsl */ `uniform sampler2D uSheet, uSolid, uNoise; uniform vec4 uSolidK; uniform float uA, uFall; uniform vec3 uL, uVel; varying vec3 vD; varying vec2 vS;
        void main(){
          float raw = texture2D(uSolid, gl_FragCoord.xy * uSolidK.zw).r, z = uSolidK.x * uSolidK.y / (uSolidK.y - raw * (uSolidK.y - uSolidK.x)), a = 0.0, r = 3.0;
          // every sheet twice as far as the one before, with streaks half as big
          for (int i = 0; i < 4; i++) {
            float k = float(i); vec2 q = vec2(vS.x * (5.0 + 5.0 * k) + k * 0.37, vS.y * r / 9.0 * (0.35 + 0.1 * k) + uFall / (9.0 + 5.0 * k) + k * 0.21);
            float s = texture2D(uSheet, q).r; a += s * s * smoothstep(r * 0.8, r * 1.3, z) * (0.5 - 0.06 * k); r *= 2.2;
          }
          // it comes down in gusts: curtains of it drift past
          a *= 0.55 + 0.9 * texture2D(uNoise, vec2(vS.x * 2.0 + uFall * 0.004, vS.y * 0.03 + uFall * 0.011)).r;
          gl_FragColor = vec4(uL, min(0.6, a * uA * smoothstep(5.6, 2.0, abs(vS.y)))); }`,
    }));
    for (const [m, o] of [[sheets, 7], [drops, 8], [this.splashes(splashes), 6]] as const) { m.frustumCulled = false; m.renderOrder = o; this.mesh.add(m); }
    this.mesh.visible = false;
    this.mesh.name = "rain";
  }

  /**
   * Drops bursting on whatever they hit. Each one takes a random spot of the picture, reads
   * from its depth where that is, and shows for a twentieth of a second if it faces the sky.
   */
  private splashes(n: number) {
    const g = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(2, 2), r = new Float32Array(n * 4);
    for (let i = 0; i < r.length; i++) r[i] = Math.random();
    g.setIndex(quad.getIndex());
    g.setAttribute("position", quad.getAttribute("position"));
    g.setAttribute("iR", new THREE.InstancedBufferAttribute(r, 4));
    g.instanceCount = n;
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false, uniforms: this.u,
      vertexShader: /* glsl */ `attribute vec4 iR; uniform float uT; uniform sampler2D uSolid; uniform vec4 uSolidK; uniform vec3 uVel; varying vec2 vQ; varying float vA, vLife;
        vec3 at(vec2 u){ float d = textureLod(uSolid, u, 0.0).r; return vec3((u * 2.0 - 1.0) / vec2(projectionMatrix[0][0], projectionMatrix[1][1]), -1.0) * uSolidK.x * uSolidK.y / (uSolidK.y - d * (uSolidK.y - uSolidK.x)); }
        void main(){
          float beat = uT * 19.0 + iR.z, n = floor(beat); vLife = fract(beat);
          vec2 u = fract(iR.xy + vec2(n * 0.7548777, n * 0.5698403)), o = uSolidK.zw * 2.0;
          vec3 p = at(u), side = normalize(cross(at(u + vec2(o.x, 0.0)) - p, at(u + vec2(0.0, o.y)) - p)), up = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
          float z = -p.z, big = (0.006 + 0.016 * iR.w * iR.w) * (0.45 + 0.9 * vLife), px = uSolidK.w * z / projectionMatrix[1][1] * 1.2, w = max(big, px);
          vQ = position.xy; vA = step(0.78, dot(side, up)) * smoothstep(0.8, 4.5, z) * smoothstep(42.0, 22.0, z) * (0.35 + 0.65 * iR.z) * min(1.0, big / w) / (1.0 + 0.09 * length(uVel) / 0.3);
          vec3 v = p + (vec3(1.0, 0.0, 0.0) * position.x + up * (position.y * 0.75 + 0.6)) * w;
          gl_Position = vA > 0.004 ? projectionMatrix * vec4(v, 1.0) : vec4(2.0, 2.0, 2.0, 1.0); }`,
      fragmentShader: /* glsl */ `uniform float uA; uniform vec3 uL; varying vec2 vQ; varying float vA, vLife;
        void main(){
          // a spray of fine drops over a small ring of light on the water
          float ring = exp(-pow((length(vec2(vQ.x, (vQ.y + 0.75) * 3.2)) - 0.3 - 0.5 * vLife) * 4.0, 2.0)), mist = exp(-(vQ.x * vQ.x * (3.4 - 1.6 * vLife) + (vQ.y + 0.35) * (vQ.y + 0.35) * 2.6));
          gl_FragColor = vec4(uL * 1.05, min(1.0, ring * 0.35 + mist * 0.55) * vA * uA * (1.0 - vLife * vLife) * smoothstep(1.0, 0.75, max(abs(vQ.x), abs(vQ.y)))); }`,
    }));
    m.name = "splashes";
    return m;
  }

  update(t: number, cam: THREE.Vector3, camV: THREE.Vector3, rain: number, light: THREE.Color, dt: number) {
    this.mesh.visible = rain > 0.05;
    if (!this.mesh.visible) return;
    this.u.uT.value = t % 500;
    this.u.uCam.value.copy(cam);
    this.u.uVel.value.lerp(camV, 0.3);
    this.fall = (this.fall + dt * (9.3 + 0.55 * this.u.uVel.value.length())) % 1260;
    this.u.uFall.value = this.fall;
    this.u.uA.value = 0.45 + 0.55 * rain;
    this.u.uL.value.copy(light).multiplyScalar(2.1);
  }
}

const P = new THREE.Vector3(), V = new THREE.Vector3();
const fract = (v: number) => v - Math.floor(v);
