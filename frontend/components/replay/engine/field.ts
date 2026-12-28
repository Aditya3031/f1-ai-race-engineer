/**
 * Draws all cars from a handful of instanced meshes, at three levels of detail.
 *
 * What moves, and why: position, speed, gear, revs, braking and DRS are recorded.
 * Steering, suspension travel, body lean, tyres pressed flat, the driver's head and the
 * heat of the brakes follow from those by calculation, so they are illustrative. In the game all
 * of them come from its physics instead.
 */
import * as THREE from "three";
import type { CarState, Harm } from "@/lib/replay/motion";
import type { Manifest } from "@/lib/replay/types";
import { BREAKS, twice, type Broken } from "./breaks";
import { AXLE_F, AXLE_R, HINGE, TRACK_F, TRACK_R, WHEEL_R, type CarLevel } from "./car";
import { bodyMaterial, wheelMaterial } from "./carlook";
import { told } from "./dash";
import { COMPOUNDS, type CarPaint } from "./paint";
import type { Quality } from "./quality";
import { carShadow } from "./rig";
import { SafetyCar, type Coupe } from "./safetycar";
import type { WorldUniforms } from "./shared";
import { SHINE } from "./shine";

interface Lod { body: THREE.InstancedMesh; flap: THREE.InstancedMesh; wf: THREE.InstancedMesh; wr: THREE.InstancedMesh; n: number; attrs: Record<string, THREE.InstancedBufferAttribute> }

/** What the drawing has to know beyond a car's state: brake heat 0..1, and the tyre fitted. */
export interface CarFacts { heat(c: CarState, t: number, i: number): number; tyre(c: CarState, t: number, i: number): string }

/** World transform of each car, shared with cameras, audio and effects. */
export interface CarPose { m: THREE.Matrix4; pos: THREE.Vector3; q: THREE.Quaternion; fwd: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3 }

interface Look { layer: number; gloss: number; metal: number; second: number; ink: THREE.Color; number: THREE.Color; helmet: THREE.Color; ring: THREE.Color }

const LOOKS = ["iA", "iB", "iC", "iH", "iK", "iR"];

/** One car drawn from a file of its own instead of the usual model: see components/game/own. */
export interface Other {
  group: THREE.Object3D;
  /** how far its seat is from the usual car's */
  seat: THREE.Vector3;
  place(body: THREE.Matrix4, road: THREE.Matrix4, up: THREE.Vector3, o: { bare?: number; steer: number; lift: ArrayLike<number> | null | undefined; turn: ArrayLike<number> | null | undefined; spin: number; flat: number[]; drag: number; blur: number[]; tyre: string; lamp: number; harm?: Harm }): void;
}

export class Field {
  readonly group = new THREE.Group();
  /** the cars that look different, by their place in the list */
  private others = new Map<number, { car: Other; driver: THREE.InstancedMesh; attrs: Lod["attrs"] }>();
  readonly paintwork: THREE.Material;
  readonly rubber: THREE.Material;
  /** what is told to the shader of each car: more when cars can break */
  readonly keys: string[];
  private shadow: THREE.Material;
  readonly poses: CarPose[];
  /** estimated brake heat of each car, 0..1 */
  readonly heat: Float32Array;
  /** the car whose paint is seen from closest by, or -1, and whether that is a new one */
  watched = -1;
  changed = false;
  private lods: Lod[] = [];
  private body: THREE.BufferGeometry;
  /** the others as they appear in its reflections */
  private echo: Lod | null = null;
  private spin: Float32Array;
  private flapState = new Float32Array(32);
  private looks: Look[];
  /** the last car of all, where there is one */
  readonly safety: SafetyCar | null = null;
  private frustum = new THREE.Frustum();
  private ball = new THREE.Sphere(new THREE.Vector3(), 5);

  constructor(manifest: Manifest, private facts: CarFacts, private cars: CarState[], private q: Quality, W: WorldUniforms, model: CarLevel[] | Broken[], paint: CarPaint, coupe: Coupe | null = null) {
    const N = manifest.drivers.length, breaks = "loose" in model[0];
    this.keys = breaks ? [...LOOKS, "iD"] : LOOKS;
    this.shadow = carShadow(breaks ? BREAKS : "");
    this.spin = new Float32Array(cars.length);
    this.heat = new Float32Array(cars.length);
    this.poses = cars.map(() => ({ m: new THREE.Matrix4(), pos: new THREE.Vector3(), q: new THREE.Quaternion(), fwd: new THREE.Vector3(1, 0, 0), right: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0) }));
    this.looks = manifest.drivers.map((d, i, all) => {
      const layer = paint.teams.findIndex((t) => t.team === d.team), l = paint.teams[layer].look;
      return {
        layer, gloss: l.gloss, metal: l.metal, second: all.findIndex((o) => o.team === d.team) === i ? 0 : 1,
        ink: new THREE.Color(l.ink), number: new THREE.Color(l.number), helmet: new THREE.Color().setHSL(((d.number * 47) % 360) / 360, 0.78, 0.4),
        ring: new THREE.Color(l.sheet === "redbull" ? "#d3142b" : luma(l.primary) > 0.1 ? l.primary : l.accent),
      };
    });
    const bm = (this.paintwork = bodyMaterial(W, paint, breaks ? BREAKS : "")), wm = (this.rubber = wheelMaterial(W, paint));
    this.body = model[0].body;
    for (const g of model) this.lods.push(this.makeLod(g, N, bm, wm));
    if (q.shine[0]) {
      const g = model[2];
      this.echo = this.makeLod({ body: share(g.body), flap: share(g.flap), wheelF: share(g.wheelF), wheelR: share(g.wheelR) }, N, bm, wm);
      for (const m of [this.echo.body, this.echo.flap, this.echo.wf, this.echo.wr]) { m.layers.set(SHINE); m.castShadow = false; }
    }
    if (coupe) {
      this.safety = new SafetyCar(W, coupe);
      this.safety.group.traverse((o) => o.layers.enable(SHINE));
      this.group.add(this.safety.group);
    }
  }

  private makeLod(g: CarLevel, N: number, bm: THREE.Material, wm: THREE.Material): Lod {
    const ia = (n: number) => new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    const attrs: Lod["attrs"] = {};
    for (const k of this.keys) attrs[k] = ia(N);
    for (const k of ["tf", "tr", "vf", "vr", "uf", "ur"]) attrs[k] = ia(N * 2);
    for (const geo of [g.body, g.flap]) for (const k of this.keys) geo.setAttribute(k, attrs[k]);
    for (const [geo, t, v, u] of [[g.wheelF, "tf", "vf", "uf"], [g.wheelR, "tr", "vr", "ur"]] as const) { geo.setAttribute("iT", attrs[t]); geo.setAttribute("iV", attrs[v]); geo.setAttribute("iU", attrs[u]); }
    const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number) => {
      const m = new THREE.InstancedMesh(geo, mat, n);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.castShadow = m.receiveShadow = true;
      m.renderOrder = -5; // nearest first
      if (mat === bm) m.customDepthMaterial = this.shadow;
      m.count = 0;
      this.group.add(m);
      return m;
    };
    return { body: mk(g.body, bm, N), flap: mk(g.flap, bm, N), wf: mk(g.wheelF, wm, N * 2), wr: mk(g.wheelR, wm, N * 2), n: 0, attrs };
  }

  /** Draw one car from its own file. */
  dress(i: number, car: Other | null) {
    const was = this.others.get(i);
    if (was) { this.group.remove(was.car.group, was.driver); was.driver.geometry.dispose(); was.driver.dispose(); this.others.delete(i); }
    if (!car) return;
    // the driver is the one from the usual car, moved to this one's seat
    const g = driverOf(this.body), attrs: Lod["attrs"] = {}, driver = new THREE.InstancedMesh(g, this.paintwork, 1);
    for (const k of this.keys) { attrs[k] = new THREE.InstancedBufferAttribute(new Float32Array(4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute; g.setAttribute(k, attrs[k]); }
    driver.frustumCulled = false;
    driver.castShadow = driver.receiveShadow = true;
    driver.customDepthMaterial = this.shadow;
    driver.renderOrder = -5;
    this.others.set(i, { car, driver, attrs });
    this.group.add(car.group, driver);
  }

  /** Put every car where it is now. Comes before the cameras, which look at these. */
  place() {
    this.cars.forEach((c, i) => { if (c.shown) place(c, this.poses[i]); });
  }

  /** Choose what to draw for this camera and fill in the details of each car. */
  update(t: number, dtRace: number, cam: THREE.PerspectiveCamera, focus: THREE.Vector3, wet: number, hideHelmetOf: number, onboard = hideHelmetOf) {
    const all = this.echo ? [...this.lods, this.echo] : this.lods;
    for (const l of all) l.n = 0;
    this.frustum.setFromProjectionMatrix(M1.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const zoom = 40 / cam.fov;
    if (this.echo) this.watch(cam, zoom, onboard);
    for (const o of this.others.values()) o.car.group.visible = o.driver.visible = false;
    this.cars.forEach((c, i) => {
      const pose = this.poses[i];
      if (!c.shown) return;
      const v = Math.hypot(c.vx, c.vy);
      this.spin[i] = (this.spin[i] + (v * dtRace) / WHEEL_R) % (Math.PI * 2);
      if (!c.d) return;
      const open = c.drs ? 1 : 0;
      this.flapState[i] += (open - this.flapState[i]) * Math.min(1, Math.abs(dtRace) * 9 + (dtRace === 0 ? 1 : 0));
      const far = pose.pos.distanceTo(cam.position), size = far / zoom; // a long lens brings a car closer
      // cars out of view still matter if their shadow or reflection could reach into it
      this.ball.center.copy(pose.pos);
      if (far > 45 && pose.pos.distanceTo(focus) > 40 && !this.frustum.intersectsSphere(this.ball)) return;
      this.heat[i] = size < 90 ? this.facts.heat(c, t, i) : 0;
      if (this.others.has(i)) this.wear(i, t, v, wet, i === hideHelmetOf);
      else this.put(this.lods[size < this.q.carLod[0] || i === hideHelmetOf ? 0 : size < this.q.carLod[1] ? 1 : 2], i, t, v, wet, i === hideHelmetOf);
      if (this.echo && this.watched >= 0 && i !== this.watched && pose.pos.distanceToSquared(this.poses[this.watched].pos) < 50 * 50) this.put(this.echo, i, t, v, wet, false);
    });
    for (const l of all) {
      l.body.count = l.flap.count = l.n;
      l.wf.count = l.wr.count = l.n * 2;
      for (const im of [l.body, l.flap, l.wf, l.wr]) { im.visible = im.count > 0; im.instanceMatrix.needsUpdate = im.visible; }
      if (l.n) for (const a of Object.values(l.attrs)) a.needsUpdate = true;
    }
    const si = this.cars.length - 1, sc = this.cars[si];
    if (!this.safety) return;
    this.safety.group.visible = sc.shown;
    if (sc.shown) { wheelBase(sc, M2); this.safety.place(sc, this.poses[si], M2, t, this.spin[si]); }
  }

  /** Which car is looked at most closely? It changes only when another is clearly nearer. */
  private watch(cam: THREE.PerspectiveCamera, zoom: number, onboard: number) {
    let best = onboard, least = 45 * zoom;
    if (best < 0) {
      const ahead = cam.getWorldDirection(V2);
      this.cars.forEach((c, i) => {
        if (!c.shown || !c.d) return;
        const d = V1.copy(this.poses[i].pos).sub(cam.position), far = d.length() * (i === this.watched ? 0.7 : 1);
        if (far < least && d.dot(ahead) > 0) { least = far; best = i; }
      });
    }
    this.changed = best !== this.watched;
    this.watched = best;
  }

  /** A car that is drawn from its own file moves the way the others do. */
  private wear(i: number, t: number, v: number, wet: number, noHelmet: boolean) {
    const c = this.cars[i], { car, driver, attrs } = this.others.get(i)!, g = clamp(c.latAccel / 9.81, -5, 5);
    wheelBase(c, M2);
    car.group.visible = driver.visible = true;
    this.colours(attrs, 0, i, t, wet, noHelmet);
    for (const k of this.keys) attrs[k].needsUpdate = true;
    driver.setMatrixAt(0, M1.makeTranslation(car.seat).premultiply(this.poses[i].m));
    driver.instanceMatrix.needsUpdate = true;
    car.place(this.poses[i].m, M2, V3.setFromMatrixColumn(M2, 1), {
      bare: c.bare, steer: c.steer, lift: c.lift, turn: c.turn, spin: this.spin[i], flat: [-1, 1, -1, 1].map((s, j) => pressed(c, j, v, g, s)), drag: g * -0.0045, blur: [0, 1, 2, 3].map((j) => smear(c, j, v)), tyre: this.facts.tyre(c, t, i),
      lamp: wet > 0.25 || c.inPit || c.harm?.dead ? (Math.sin(t * 25) > 0 ? 1 : 0.05) : 0, harm: c.harm,
    });
  }

  /** What tells one car from another, and what its driver is doing. */
  colours(A: Lod["attrs"], k: number, i: number, t: number, wet: number, noHelmet: boolean) {
    const c = this.cars[i], P = this.looks[i], rainLight = wet > 0.25 || c.inPit || c.harm?.dead ? (Math.sin(t * 25) > 0 ? 1 : 0.05) : 0, gear = Math.max(0, Math.min(8, c.gear ?? 0));
    A.iA.setXYZW(k, P.layer, P.gloss, P.metal, told(P.second, gear, c.speed, c.charge));
    A.iB.setXYZW(k, P.ink.r, P.ink.g, P.ink.b, rainLight);
    A.iC.setXYZW(k, P.number.r, P.number.g, P.number.b, (noHelmet ? 1 : 0) + 2 * ((c.place ?? 0) + 64 * (c.lap ?? 0)));
    A.iH.setXYZW(k, P.helmet.r, P.helmet.g, P.helmet.b, i);
    A.iR.setXYZW(k, c.steer, clamp(c.steer * 1.6, -0.4, 0.4), (c.latAccel / 9.81) * 0.03, clamp((c.rpm - 9000) / 2800, 0, 1));
    const h = c.harm;
    if (A.iD) { if (h) A.iD.setXYZW(k, h.lost, twice(h.wingL, h.wingR), twice(h.nose, h.tail), twice(h.body, h.power)); else A.iD.setXYZW(k, 0, 100.99, 100.99, 100.99); }
  }
  /** colour of the ring on a car's wheels, and its number among the compounds */
  trim(i: number, t: number) { return { ring: this.looks[i].ring, comp: Math.max(0, COMPOUNDS.indexOf(this.facts.tyre(this.cars[i], t, i) as (typeof COMPOUNDS)[number])) }; }

  /** Add one car to a level of detail. */
  private put(lod: Lod, i: number, t: number, v: number, wet: number, noHelmet: boolean) {
    const c = this.cars[i], pose = this.poses[i], m = M1, w = M2, k = lod.n++;
    lod.body.setMatrixAt(k, pose.m);
    m.makeRotationZ(0.53 * this.flapState[i]).setPosition(HINGE).multiply(M3.makeTranslation(-HINGE.x, -HINGE.y, 0)).premultiply(pose.m);
    lod.flap.setMatrixAt(k, m);
    const A = lod.attrs, P = this.looks[i], g = c.latAccel / 9.81;
    this.colours(A, k, i, t, wet, noHelmet);
    // wheels ride on the road: they take the pose without body pitch and roll
    wheelBase(c, w);
    const comp = this.trim(i, t).comp, h = c.harm;
    // the tyres are pressed flat by weight and downforce, and dragged sideways in a corner
    const drag = clamp(g, -5, 5) * 0.0045, up = V3.setFromMatrixColumn(w, 1);
    for (let j = 0; j < 4; j++) {
      const front = j < 2, side = j % 2 ? 1 : -1, ax = front ? AXLE_F : AXLE_R, tz = side * (front ? TRACK_F : TRACK_R);
      // how far the road has pushed this wheel up into the body
      const lift = c.lift ? c.lift[j] : 0, flat = pressed(c, j, v, g, side) + (h ? h.flat[j] * 0.05 : 0), bent = h ? h.bend[j] : 0, travel = V1.set(ax, lift, tz).applyMatrix4(w).sub(V2.set(ax, 0, tz).applyMatrix4(pose.m)).dot(pose.up), roll = c.turn ? c.turn[j] : this.spin[i];
      // and how far it turns during a 1/700 s exposure
      const blur = smear(c, j, v), turn = Math.min(0.9, (c.whirl ? Math.abs(c.whirl[j]) : v / WHEEL_R) / 700);
      A.iK.setComponent(k, j, travel - flat);
      m.makeRotationY((front ? c.steer : 0) + bent * 0.16 + (side < 0 ? Math.PI : 0));
      m.multiply(M3.makeRotationX((front ? -0.05 : -0.022) - Math.abs(bent) * 0.2)); // camber
      m.multiply(M3.makeRotationZ(side < 0 ? roll : -roll));
      m.setPosition(ax, WHEEL_R - flat + lift, tz).premultiply(w);
      if (h && h.lost & (16 << j)) {
        // gone, or dragged along on its tethers
        if (h.lost & (256 << j)) m.makeRotationY((side < 0 ? Math.PI : 0) + side * 0.7).multiply(M3.makeRotationX(-0.95)).multiply(M3.makeRotationZ(1)).setPosition(ax - 0.34, 0.3, tz * 1.08).premultiply(w); else m.makeScale(0, 0, 0);
      }
      // taken off in the pits; the new ones may be of another kind
      if (c.bare && c.bare & (1 << j)) m.makeScale(0, 0, 0);
      (front ? lod.wf : lod.wr).setMatrixAt(k * 2 + (j % 2), m);
      (front ? A.tf : A.tr).setXYZW(k * 2 + (j % 2), c.fresh && c.fresh[0] & (1 << j) ? c.fresh[1] : comp, blur, this.heat[i] * (front ? 1 : 0.75), turn);
      (front ? A.vf : A.vr).setXYZW(k * 2 + (j % 2), P.ring.r, P.ring.g, P.ring.b, -drag * side);
      (front ? A.uf : A.ur).setXYZW(k * 2 + (j % 2), up.x, up.y, up.z, flat);
    }
  }
}

/**
 * How much of a wheel's pattern is smeared, 0..1. In the game every wheel has a speed of its own: a
 * locked one is sharp at any speed of the car, a spinning one is smeared on the spot, and at full
 * speed a trace of the pattern still flickers through, as it does on television.
 */
const smear = (c: CarState, j: number, v: number) => { if (!c.whirl) return clamp((v - 5) / 16, 0, 1); const x = clamp((Math.abs(c.whirl[j]) - 14) / 100, 0, 1); return 0.93 * x * (2 - x); };
/** how far the load presses a tyre flat, m; `side` + = right */
const pressed = (c: CarState, j: number, v: number, g: number, side: number) => (c.press ? c.press[j] : (0.009 + 0.008 * (v / 90) ** 2) * (1 + clamp(g, -5, 5) * 0.09 * side));

/** Helmet, arms, chest and belts out of the usual car, without the steering wheel between the hands or the legs below it. */
function driverOf(body: THREE.BufferGeometry) {
  const P = body.getAttribute("position").array, D = body.getAttribute("aD").array, I = body.index!.array, keep: number[] = [];
  for (let t = 0; t < I.length; t += 3) {
    const i = I[t], zone = D[i * 4] % 32, kind = D[i * 4] >> 5;
    if (kind === 4 || kind === 7 || ((zone === 12 || zone === 27) && P[i * 3] < 0.4)) keep.push(I[t], I[t + 1], I[t + 2]);
  }
  return share(body).setIndex(keep);
}

/** The same shape for a second set of instances. */
export function share(g: THREE.BufferGeometry) {
  const o = new THREE.BufferGeometry();
  for (const k of ["position", "normal", "aD", "aP"]) if (g.hasAttribute(k)) o.setAttribute(k, g.getAttribute(k));
  return o.setIndex(g.getIndex());
}

const M1 = new THREE.Matrix4(), M2 = new THREE.Matrix4(), M3 = new THREE.Matrix4();
const E1 = new THREE.Euler(), ONE = new THREE.Vector3(1, 1, 1), Q1 = new THREE.Quaternion(), V1 = new THREE.Vector3(), V2 = new THREE.Vector3(), V3 = new THREE.Vector3();
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const luma = (hex: string) => { const c = new THREE.Color(hex); return c.r * 0.3 + c.g * 0.59 + c.b * 0.11; };

/** Circuit frame to world: yaw about up, then the road's slope, then body attitude. */
export function place(c: CarState, out: CarPose) {
  out.pos.set(c.px, c.pz + c.heave, -c.py);
  if (c.quat) out.q.fromArray(c.quat); else out.q.setFromEuler(E1.set(c.roll + (c.bank ?? 0), c.heading, c.grade + c.pitch, "YZX"));
  out.m.compose(out.pos, out.q, ONE);
  out.fwd.set(1, 0, 0).applyQuaternion(out.q);
  out.right.set(0, 0, 1).applyQuaternion(out.q);
  out.up.set(0, 1, 0).applyQuaternion(out.q);
}

function wheelBase(c: CarState, out: THREE.Matrix4) {
  if (c.quat) Q1.fromArray(c.quat); else Q1.setFromEuler(E1.set(c.bank ?? 0, c.heading, c.grade, "YZX"));
  out.compose(V1.set(c.px, c.pz, -c.py), Q1, ONE);
}
