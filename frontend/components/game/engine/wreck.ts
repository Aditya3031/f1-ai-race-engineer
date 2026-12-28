/**
 * What crashes leave behind: wings, noses and wheels that have come off cars, drawn where
 * the simulation says they lie, and the splinters around them. The splinters are only for
 * the eye: they fly, land and stay on the road, and nobody's race depends on them.
 */
import * as THREE from "three";
import { BREAKS, twice, type Broken } from "@/components/replay/engine/breaks";
import { carLight } from "@/components/replay/engine/carlook";
import { share, type Field } from "@/components/replay/engine/field";
import { carShadow } from "@/components/replay/engine/rig";
import { liteTier, type WorldUniforms } from "@/components/replay/engine/shared";
import { NOSE, partShape, REAR, WHEEL, WING_L, WING_R } from "@/lib/game/damage";
import type { Loose, Session } from "@/lib/game/session";
import { touch, type Track } from "@/lib/game/track";
import type { CarState } from "@/lib/replay/motion";
import type { OwnCar } from "../own/car";

const SLOTS = 24;
type Attrs = Record<string, THREE.InstancedBufferAttribute>;
interface Bin { mesh: THREE.InstancedMesh; attrs: Attrs; n: number }
/** where a part was at the last two ticks */
interface Trace { a: Float64Array; b: Float64Array }

const slot = (n: number) => new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
/** order of the parts in breakable() */
const KIND = new Map([[WING_L, 1], [WING_R, 2], [NOSE, 3], [REAR, 4]]);

/** a front wing with its nose in somebody's hands */
export interface Carried { at: THREE.Matrix4; car: number; fresh: boolean }

export class Wreck {
  readonly group = new THREE.Group();
  readonly shards: Shards;
  private parts: Bin[][];
  private wheels: Bin[][];
  private paths = new Map<number, Trace>();

  constructor(private field: Field, model: Broken[], W: WorldUniforms, track: Track, many: number) {
    const shadow = carShadow(BREAKS), bin = (g: THREE.BufferGeometry, mat: THREE.Material, keys: string[], cast: THREE.Material | null): Bin => {
      const attrs: Attrs = {}, mesh = new THREE.InstancedMesh(g, mat, SLOTS);
      for (const k of keys) g.setAttribute(k, (attrs[k] = slot(SLOTS)));
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = true;
      if (cast) mesh.customDepthMaterial = cast;
      mesh.count = 0;
      mesh.visible = false;
      this.group.add(mesh);
      return { mesh, attrs, n: 0 };
    };
    this.parts = model.map((m) => m.loose.slice(1).map((g) => bin(g!, field.paintwork, field.keys, shadow)));
    this.wheels = model.map((m) => [m.wheelF, m.wheelR].map((g) => bin(share(g), field.rubber, ["iT", "iV", "iU"], null)));
    this.shards = new Shards(W, track, many);
    this.group.add(this.shards.mesh);
  }

  /** after every tick */
  take(s: Session) {
    const { paths } = this;
    for (const { id, body: b } of s.loose) {
      let p = paths.get(id);
      if (!p) { paths.set(id, (p = { a: new Float64Array(7), b: new Float64Array(7) })); note(b, p.b); p.a.set(p.b); continue; }
      const t = p.a;
      p.a = p.b;
      p.b = t;
      note(b, t);
    }
    if (paths.size > s.loose.length) for (const id of paths.keys()) if (!s.loose.some((l) => l.id === id)) paths.delete(id);
  }

  /** The race is suddenly at another moment. */
  jump(s: Session) { this.paths.clear(); this.take(s); this.shards.back(s.t); this.shards.update(0, []); }

  /** f: how far this picture is between the last two ticks; `own`: cars with a model of their own, whose parts look like it */
  update(s: Session, cars: CarState[], t: number, dt: number, back: boolean, f: number, wet: number, cam: THREE.PerspectiveCamera, own: ReadonlyMap<number, OwnCar>, noses: Carried[] = []) {
    const all = [...this.parts.flat(), ...this.wheels.flat()];
    for (const b of all) b.n = 0;
    for (const c of own.values()) c.shed(0, null);
    for (const l of s.loose) {
      const p = this.paths.get(l.id);
      if (!p) continue;
      pose(p, f, AT, TURN);
      if (own.get(l.car)?.shed(l.part, M.compose(AT, TURN, ONE))) continue;
      const near = AT.distanceTo(cam.position) * (cam.fov / 40), level = near < 14 ? 0 : near < 60 ? 1 : 2;
      if (l.part >= WHEEL) this.wheel(l, level, t); else this.part(l, level, t, wet);
    }
    // noses on their way from a car or to it
    for (const { at, car, fresh } of noses) {
      const h = cars[car].harm;
      for (const part of [NOSE, WING_L, WING_R]) {
        if (!fresh && h && h.lost & part) continue;
        const o = partShape(part).at;
        if (own.get(car)?.shed(part, M.copy(at).multiply(MOVE.makeTranslation(o[0], o[2], -o[1])))) continue;
        AT.setFromMatrixPosition(at);
        const near = AT.distanceTo(cam.position) * (cam.fov / 40), b = this.parts[Math.min(near < 14 ? 0 : near < 60 ? 1 : 2, this.parts.length - 1)][KIND.get(part)! - 1];
        if (b.n >= SLOTS) continue;
        const i = b.n++, A = b.attrs;
        b.mesh.setMatrixAt(i, at);
        this.field.colours(A, i, car, t, wet, false);
        A.iK.setXYZW(i, 0, 0, 0, 0);
        A.iR.setXYZW(i, 0, 0, 0, 0);
        if (fresh || !h) A.iD.setXYZW(i, 0, 100.99, 100.99, 100.99); else A.iD.setXYZW(i, h.lost & 3, twice(h.wingL, h.wingR), twice(h.nose, 1), 100.99);
      }
    }
    for (const b of all) {
      b.mesh.count = b.n;
      b.mesh.visible = b.n > 0;
      if (b.n) { b.mesh.instanceMatrix.needsUpdate = true; for (const a of Object.values(b.attrs)) a.needsUpdate = true; }
    }
    if (back) this.shards.back(t); else this.shards.update(dt, cars);
  }

  private part(l: Loose, level: number, t: number, wet: number) {
    const k = KIND.get(l.part)! - 1, b = this.parts[Math.min(level, this.parts.length - 1)][k];
    if (b.n >= SLOTS) return;
    const { at } = partShape(l.part), i = b.n++, A = b.attrs, r = (l.id * 0.618) % 1;
    b.mesh.setMatrixAt(i, M.compose(AT, TURN, ONE).multiply(MOVE.makeTranslation(-at[0], -at[2], at[1])));
    this.field.colours(A, i, l.car, t, wet, false);
    A.iK.setXYZW(i, 0, 0, 0, 0);
    A.iR.setXYZW(i, 0, 0, 0, 0);
    A.iD.setXYZW(i, l.part === NOSE ? WING_L | WING_R : 0, twice(0.35 + 0.4 * r, 0.3 + 0.4 * r), twice(l.part === NOSE ? 0.45 + 0.35 * r : 1, 0.45 + 0.35 * r), 100.99);
  }
  private wheel(l: Loose, level: number, t: number) {
    const j = Math.log2(l.part / WHEEL), b = this.wheels[Math.min(level, this.wheels.length - 1)][j < 2 ? 0 : 1];
    if (b.n >= SLOTS) return;
    const { ring, comp } = this.field.trim(l.car, t), i = b.n++, o = l.body.o, turns = Math.hypot(o[0], o[1], o[2]);
    M.compose(AT, TURN, ONE);
    if (j % 2 === 0) M.multiply(MOVE.makeRotationY(Math.PI));
    b.mesh.setMatrixAt(i, M);
    b.attrs.iT.setXYZW(i, comp, Math.min(1, Math.max(0, turns * 0.36 - 5) / 16), 0, Math.min(0.9, turns / 700));
    b.attrs.iV.setXYZW(i, ring.r, ring.g, ring.b, 0);
    b.attrs.iU.setXYZW(i, 0, 1, 0, 0);
  }

  /** Everything a blow scatters: v is how hard it was, m/s. */
  burst(c: CarState, p: { pos: THREE.Vector3; fwd: THREE.Vector3; right: THREE.Vector3 }, v: number, paint: THREE.Color, t: number) {
    const n = Math.min(70, Math.round((v - 1.6) * 5));
    AT.copy(p.pos).addScaledVector(p.fwd, c.knockX ?? 0).addScaledVector(p.right, -(c.knockY ?? 0));
    AT.y += 0.25;
    this.shards.throw(AT, c.vx, -c.vy, v, n, paint, t);
  }

  dispose() { this.group.removeFromParent(); for (const b of [...this.parts.flat(), ...this.wheels.flat()]) { b.mesh.geometry.dispose(); b.mesh.dispose(); } this.shards.dispose(); }
}

/** place and attitude in the scene's axes */
function note(b: Loose["body"], o: Float64Array) { o[0] = b.x; o[1] = b.z; o[2] = -b.y; o[3] = b.q[0]; o[4] = b.q[2]; o[5] = -b.q[1]; o[6] = b.q[3]; }
function pose(p: Trace, f: number, at: THREE.Vector3, turn: THREE.Quaternion) {
  const { a, b } = p;
  at.set(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f);
  turn.set(a[3], a[4], a[5], a[6]).slerp(Q.set(b[3], b[4], b[5], b[6]), f);
}

/** Splinters of carbon, some with paint on one side. They stay on the road until newer ones need their place. */
class Shards {
  readonly mesh: THREE.InstancedMesh;
  private at: Float32Array;
  private v: Float32Array;
  private q: Float32Array;
  private o: Float32Array;
  private size: Float32Array;
  /** 0 unused, 1 in the air, 2 lying */
  private how: Uint8Array;
  private ink: THREE.InstancedBufferAttribute;
  private next = 0;
  private used = 0;
  private hit = touch();
  /** when each came off and where; for turning back the clock, where it was when that began, and when that was */
  private born: Float64Array;
  private from: Float32Array;
  private rest: Float32Array;
  private since = -1;

  constructor(W: WorldUniforms, private track: Track, readonly most: number) {
    this.at = new Float32Array(most * 3); this.v = new Float32Array(most * 3); this.q = new Float32Array(most * 4); this.o = new Float32Array(most * 3); this.size = new Float32Array(most * 2); this.how = new Uint8Array(most);
    this.born = new Float64Array(most); this.from = new Float32Array(most * 3); this.rest = new Float32Array(most * 3);
    const g = new THREE.ExtrudeGeometry(new THREE.Shape([[-0.5, -0.32], [0.22, -0.5], [0.5, 0.02], [0.12, 0.5], [-0.36, 0.3]].map(([x, y]) => new THREE.Vector2(x, y))), { depth: 0.03, bevelEnabled: false }).rotateX(-Math.PI / 2);
    this.ink = new THREE.InstancedBufferAttribute(new Float32Array(most * 3), 3);
    g.setAttribute("iC", this.ink);
    const lite = liteTier(), m = new THREE.MeshStandardMaterial({ roughness: 0.5, side: THREE.DoubleSide });
    m.onBeforeCompile = (s) => {
      carLight(s, W, lite);
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec3 iC; flat varying vec3 vC; varying vec3 vN2;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvC = iC; vN2 = normal;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nflat varying vec3 vC; varying vec3 vN2;").replace("#include <color_fragment>", `
        zone = 1.0; glow = vec3(0.0); bumpH = 0.0; selfAo = 1.0; cc = 0.0; ccr = 0.2; mtl = 0.0; px = 0.001; sheen = 0.7;
        pc = vN2.y > 0.5 ? vC : vec3(0.017); rgh = vN2.y > 0.5 ? 0.35 : 0.6; diffuseColor.rgb = pc;`);
    };
    m.customProgramCacheKey = () => `shards-${lite}`;
    this.mesh = new THREE.InstancedMesh(g, m, most);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  /** `from` in the scene; vx, vz the car's speed there */
  throw(from: THREE.Vector3, vx: number, vz: number, hard: number, n: number, paint: THREE.Color, t: number) {
    const r = () => Math.random() * 2 - 1, wild = 1.5 + hard * 0.35;
    for (let k = 0; k < n; k++) {
      const i = this.next, big = Math.random() ** 3;
      this.next = (i + 1) % this.most;
      this.used = Math.min(this.most, Math.max(this.used, i + 1));
      this.at.set([from.x + r() * 0.35, from.y + r() * 0.15, from.z + r() * 0.35], i * 3);
      this.from.set(this.at.subarray(i * 3, i * 3 + 3), i * 3);
      this.born[i] = t;
      const keep = 0.35 + 0.5 * Math.random();
      this.v.set([vx * keep + r() * wild, 1 + Math.random() * wild * 0.9, vz * keep + r() * wild], i * 3);
      this.o.set([r() * 16, r() * 16, r() * 16], i * 3);
      Q.set(r(), r(), r(), r()).normalize().toArray(this.q, i * 4);
      this.size.set([0.025 + 0.2 * big + 0.03 * Math.random(), 0.02 + 0.1 * big + 0.02 * Math.random()], i * 2);
      this.how[i] = 1;
      const c = Math.random() < 0.4 ? paint : BLACK;
      this.ink.setXYZ(i, c.r, c.g, c.b);
    }
    this.ink.needsUpdate = true;
  }

  /** Time runs backwards, and `t` is what the clock shows: what has come off flies back to where it came from. */
  back(t: number) {
    const { at, from, rest, born, how, size, q, mesh } = this;
    if (!this.used) return;
    if (this.since < 0) { rest.set(at); this.since = t; }
    let moved = false;
    for (let i = 0; i < this.used; i++) {
      const age = t - born[i], long = Math.min(FLY, this.since - born[i]), j = i * 3;
      if (!how[i] || age >= long) continue;
      moved = true;
      if (age <= 0) { how[i] = 0; mesh.setMatrixAt(i, M.makeScale(0, 0, 0)); continue; }
      const u = age / long;
      how[i] = 1;
      for (let k = 0; k < 3; k++) { at[j + k] = from[j + k] + (rest[j + k] - from[j + k]) * u; this.v[j + k] = (rest[j + k] - from[j + k]) / long; }
      at[j + 1] += 2.4 * u * (1 - u) * Math.min(1, long);
      Q.fromArray(q, i * 4).premultiply(Q2.setFromAxisAngle(V.set(0.6, 0.64, 0.48), -0.16)).normalize().toArray(q, i * 4);
      mesh.setMatrixAt(i, M.compose(V.fromArray(at, j), Q, S.set(size[i * 2], 0.05, size[i * 2 + 1])));
    }
    if (moved) mesh.instanceMatrix.needsUpdate = true;
  }

  update(dt: number, cars: CarState[]) {
    const { at, v, q, o, how, size, mesh } = this;
    this.since = -1;
    if (!this.used) return;
    let moved = false;
    if (dt > 0) for (const c of cars) {
      // driven over: they are blown about again
      const s = Math.hypot(c.vx, c.vy);
      if (!c.shown || s < 6) continue;
      for (let i = 0; i < this.used; i++) if (how[i] === 2) {
        const x = at[i * 3] - c.px, y = -at[i * 3 + 2] - c.py;
        if (x * x + y * y > 3.4 || Math.random() < 0.55) continue;
        const k = 0.12 + 0.25 * Math.random(), up = Math.min(5, s * 0.06);
        v[i * 3] = c.vx * k + (Math.random() - 0.5) * 3; v[i * 3 + 1] = up * (0.4 + Math.random()); v[i * 3 + 2] = -c.vy * k + (Math.random() - 0.5) * 3;
        for (let j = 0; j < 3; j++) o[i * 3 + j] = (Math.random() - 0.5) * 24;
        how[i] = 1;
      }
    }
    for (let i = 0; i < this.used; i++) {
      if (how[i] !== 1) continue;
      moved = true;
      const j = i * 3, drag = Math.exp(-dt * 0.9);
      v[j] *= drag; v[j + 2] *= drag; v[j + 1] = v[j + 1] * drag - 9.81 * dt;
      for (let k = 0; k < 3; k++) at[j + k] += v[j + k] * dt;
      Q.fromArray(q, i * 4);
      const w = Math.hypot(o[j], o[j + 1], o[j + 2]);
      if (w > 0.01) Q.premultiply(Q2.setFromAxisAngle(V.set(o[j] / w, o[j + 1] / w, o[j + 2] / w), w * dt));
      const t = this.track.probe(at[j], -at[j + 2], this.hit);
      if (at[j + 1] < t.z + 0.012) {
        at[j + 1] = t.z + 0.012;
        const flat = Math.hypot(v[j], v[j + 2]), rub = Math.max(0, flat - 5.5 * dt) / Math.max(flat, 1e-4);
        if (v[j + 1] < -1.4) { v[j + 1] *= -0.3; v[j] *= 0.7; v[j + 2] *= 0.7; for (let k = 0; k < 3; k++) o[j + k] *= 0.7; }
        else {
          // slides on its face and stops
          v[j + 1] = 0; v[j] *= rub; v[j + 2] *= rub;
          V.set(0, 1, 0).applyQuaternion(Q);
          Q2.setFromUnitVectors(V, UP.set(-t.gx, 1, t.gy).multiplyScalar(V.y < 0 ? -1 : 1).normalize());
          Q.premultiply(Q3.identity().slerp(Q2, Math.min(1, dt * 14)));
          o[j] = o[j + 2] = 0; o[j + 1] *= rub;
          if (flat < 0.15 && Math.abs(V.y) > 0.995) how[i] = 2;
        }
      }
      Q.normalize().toArray(q, i * 4);
      mesh.setMatrixAt(i, M.compose(V.fromArray(at, j), Q, S.set(size[i * 2], 0.05, size[i * 2 + 1])));
    }
    mesh.count = this.used;
    mesh.visible = true;
    if (moved) mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); this.mesh.dispose(); }
}

/** seconds a splinter is on its way */
const FLY = 1.3;
const M = new THREE.Matrix4(), MOVE = new THREE.Matrix4(), AT = new THREE.Vector3(), TURN = new THREE.Quaternion(), ONE = new THREE.Vector3(1, 1, 1), Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), Q3 = new THREE.Quaternion(), V = new THREE.Vector3(), S = new THREE.Vector3(), UP = new THREE.Vector3(), BLACK = new THREE.Color(0.02, 0.02, 0.022);
