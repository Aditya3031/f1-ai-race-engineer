/**
 * People of a pit crew and their tools, modelled by scripts/car/blender/crew.py. This file bends limbs
 * and draws; who stands where and does what when is in stop.ts. All of it is illustrative.
 *
 * A pose is a list of numbers in the space of one stop: metres, +x the way the car faces, +y up,
 * +z to its right, the origin on the ground midway between its axles. Hands and feet are given as
 * places; knees and elbows follow from them.
 */
import * as THREE from "three";
import { gunzip } from "@/lib/replay/codec";
import { decodeParts, type CarLevel } from "./car";
import { carLight } from "./carlook";
import { share } from "./field";
import { TEXT, TEXT_TOP, type CarPaint } from "./paint";
import { liteTier, type WorldUniforms } from "./shared";

export interface CrewKit { person: [THREE.BufferGeometry, THREE.BufferGeometry]; gun: THREE.BufferGeometry; front: THREE.BufferGeometry; rear: THREE.BufferGeometry; skeleton: Skeleton }

let file: Promise<ArrayBuffer> | null = null;

export async function loadCrew(): Promise<CrewKit> {
  file ??= fetch("/replay/car/crew.bin.gz").then(async (r) => {
    if (!r.ok) throw new Error(`The pit crew is missing (${r.status})`);
    return gunzip(await r.arrayBuffer());
  });
  const p = decodeParts(await file.catch((e) => { file = null; throw e; }));
  // the bones begin at the lowest corner of small triangles, one for each
  const at = p.joints.getAttribute("position").array, D = p.joints.getAttribute("aD").array, rest = new Float64Array(48).fill(1e9);
  for (let i = 0; i < at.length / 3; i++) for (let k = 0; k < 3; k++) { const b = (D[i * 4] % 32) * 3 + k; rest[b] = Math.min(rest[b], at[i * 3 + k]); }
  return { person: [p.person0, p.person1], gun: p.gun, front: p.jackF, rear: p.jackR, skeleton: new Skeleton(rest) };
}

// ------------------------------------------------------------------ poses

/** where in a pose: place over the ground (x, z), height of the hips, facing; how far hips and chest lean forward, lean to the right, shoulders turned against the hips; a point looked at */
export const X = 0, Z = 1, Y = 2, YAW = 3, HIP = 4, CHEST = 5, TILT = 6, TWIST = 7, LOOK = 8;
/** left, then right: x, z, facing, heel raised (radians), metres above the ground */
export const FOOT = 11;
/** left, then right: what is gripped, where the fingers point, where the palm faces */
export const HAND = 21;
/** knees turned outwards */
export const SPLAY = 39;
export type Pose = Float64Array;
export const pose = (): Pose => new Float64Array(40);
const YAWS = new Set([YAW, FOOT + 2, FOOT + 7]);
export const ease = (x: number) => { const t = x < 0 ? 0 : x > 1 ? 1 : x; return t * t * (3 - 2 * t); };
export const span = (a: number, b: number, t: number) => ease((t - a) / (b - a));
const near = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export function mix(o: Pose, a: Pose, b: Pose, f: number): Pose {
  for (let i = 0; i < 40; i++) o[i] = a[i] + (YAWS.has(i) ? near(b[i] - a[i]) : b[i] - a[i]) * f;
  return o;
}
/** From one stance to another: the feet are lifted and set down one after the other. */
export function stride(o: Pose, a: Pose, b: Pose, f: number): Pose {
  mix(o, a, b, ease(f));
  for (let k = 0; k < 2; k++) {
    const i = FOOT + k * 5, w = ease(k ? f / 0.62 : (f - 0.38) / 0.62), far = Math.hypot(b[i] - a[i], b[i + 1] - a[i + 1]);
    for (let j = 0; j < 5; j++) o[i + j] = a[i + j] + (j === 2 ? near(b[i + j] - a[i + j]) : b[i + j] - a[i + j]) * w;
    o[i + 4] += Math.min(0.12, far * 0.3) * Math.sin(Math.PI * w);
  }
  return o;
}

// ------------------------------------------------------------------ bones

const PELVIS = 0, BELLY = 1, HEAD = 3, UPPER = 4, FORE = 5, PALM = 6, THIGH = 7, SHIN = 8, ANKLE = 9;
interface Limb { a: number; b: number; d1: Float64Array; d2: Float64Array; n: Float64Array }

/** Sixteen bones: pelvis, belly, chest, head, then upper arm, forearm, hand, thigh, shin and foot of the left and of the right side. */
export class Skeleton {
  private readonly arm: Limb[];
  private readonly leg: Limb[];
  /** the palm of a hand at rest looks this way */
  private readonly palm: Float64Array[];
  /** how far hands and feet were from where they should be in the last pose, m: for tests */
  readonly short = [0, 0];

  constructor(private readonly rest: Float64Array) {
    const dir = (i: number, j: number) => { const v = Float64Array.from([0, 1, 2], (k) => rest[j * 3 + k] - rest[i * 3 + k]); return unit(v); };
    const len = (i: number, j: number) => Math.hypot(rest[j * 3] - rest[i * 3], rest[j * 3 + 1] - rest[i * 3 + 1], rest[j * 3 + 2] - rest[i * 3 + 2]);
    const limb = (i: number) => { const d1 = dir(i, i + 1), d2 = dir(i + 1, i + 2); return { a: len(i, i + 1), b: len(i + 1, i + 2), d1, d2, n: unit(cross(new Float64Array(3), d1, d2)) }; };
    this.arm = [0, 6].map((o) => limb(UPPER + o));
    this.leg = [0, 6].map((o) => limb(THIGH + o));
    this.palm = this.arm.map(({ d2 }, k) => { const s = k ? -1 : 1; return unit(Float64Array.of(-d2[0] * d2[2] * s, -d2[1] * d2[2] * s, s - d2[2] * d2[2] * s)); });
  }

  /** Writes 16 bones of three rows each: how a corner of the resting figure gets to where it is in this pose. */
  solve(p: Pose, out: Float32Array, o: number) {
    const R = this.rest, yaw = p[YAW], hip = p[HIP], chest = p[CHEST], tilt = p[TILT], turn = p[TWIST];
    this.short[0] = this.short[1] = 0;
    orient(A, yaw, hip - 0.21, tilt * 0.6);
    J0[0] = p[X]; J0[1] = p[Y]; J0[2] = p[Z];
    this.put(out, o, PELVIS, A, J0);
    this.next(J1, J0, A, BELLY, PELVIS);
    orient(B, yaw + turn * 0.4, (hip + chest) / 2 - 0.30, tilt * 0.8);
    this.put(out, o, BELLY, B, J1);
    this.next(J2, J1, B, 2, BELLY);
    orient(C, yaw + turn, chest - 0.39, tilt);
    this.put(out, o, 2, C, J2);
    this.next(J1, J2, C, HEAD, 2);
    // the head turns as far as a neck lets it
    const vx = p[LOOK] - J1[0], vy = p[LOOK + 1] - J1[1] - 0.13, vz = p[LOOK + 2] - J1[2], aside = clamp(near(Math.atan2(vz, vx) - yaw - turn), -1.15, 1.15), down = clamp(-Math.atan2(vy, Math.hypot(vx, vz)), -0.6 + chest * 0.5, 0.55 + chest * 0.6);
    orient(B, yaw + turn + aside, down, 0);
    this.put(out, o, HEAD, B, J1);
    for (let k = 0; k < 2; k++) {
      const s = k ? 1 : -1, bone = k * 6, { a, b, d1, d2, n } = this.arm[k], h = HAND + k * 9;
      this.next(S, J2, C, UPPER + bone, 2);
      F[0] = p[h + 3]; F[1] = p[h + 4]; F[2] = p[h + 5]; unit(F);
      P[0] = p[h + 6]; P[1] = p[h + 7]; P[2] = p[h + 8];
      let q = dot(P, F);
      for (let i = 0; i < 3; i++) P[i] -= F[i] * q;
      unit(P);
      for (let i = 0; i < 3; i++) T[i] = p[h + i] - F[i] * 0.085 - P[i] * 0.03;
      // the shoulder comes along a little when it is far
      const far = Math.hypot(T[0] - S[0], T[1] - S[1], T[2] - S[2]), more = Math.min(0.06, Math.max(0, far - (a + b) * 0.97)) / far;
      for (let i = 0; i < 3; i++) S[i] += (T[i] - S[i]) * more;
      this.short[0] = Math.max(this.short[0], far * (1 - more) - (a + b));
      // elbows hang down and out
      for (let i = 0; i < 3; i++) V[i] = C[i * 3 + 2] * s * 0.62 - C[i * 3 + 1] * 0.7 - C[i * 3] * 0.2;
      bend(S, T, a, b, V);
      basis(A, D1, N, d1, n);
      this.put(out, o, UPPER + bone, A, S);
      // the forearm takes half of the hand's twist
      basis(B, D2, N, d2, n);
      apply(V, B, this.palm[k]);
      q = dot(P, D2);
      for (let i = 0; i < 3; i++) W[i] = P[i] - D2[i] * q;
      unit(W);
      cross(U, V, W);
      const twist = Math.atan2(dot(U, D2), dot(V, W)) * 0.5, c = Math.cos(twist), e = Math.sin(twist);
      cross(U, D2, N);
      for (let i = 0; i < 3; i++) N[i] = N[i] * c + U[i] * e;
      basis(B, D2, N, d2, n);
      this.put(out, o, FORE + bone, B, M);
      basis(B, F, P, d2, this.palm[k]);
      this.put(out, o, PALM + bone, B, T);
    }
    orient(A, yaw, hip - 0.21, tilt * 0.6);
    for (let k = 0; k < 2; k++) {
      const s = k ? 1 : -1, bone = k * 6, { a, b, d1, d2, n } = this.leg[k], f = FOOT + k * 5, fy = p[f + 2], up = p[f + 3], c = Math.cos(up), e = Math.sin(up);
      this.next(S, J0, A, THIGH + bone, PELVIS);
      // the ankle when the foot turns about its ball
      const x = 0.125 - 0.125 * c + 0.065 * e;
      T[0] = p[f] + Math.cos(fy) * x; T[1] = p[f + 4] + 0.02 + 0.125 * e + 0.065 * c; T[2] = p[f + 1] + Math.sin(fy) * x;
      this.short[1] = Math.max(this.short[1], Math.hypot(T[0] - S[0], T[1] - S[1], T[2] - S[2]) - (a + b));
      const g = yaw + near(fy - yaw) * 0.6 + s * p[SPLAY];
      V[0] = Math.cos(g); V[1] = 0.05; V[2] = Math.sin(g);
      bend(S, T, a, b, V);
      basis(C, D1, N, d1, n);
      this.put(out, o, THIGH + bone, C, S);
      basis(C, D2, N, d2, n);
      this.put(out, o, SHIN + bone, C, M);
      orient(C, fy, up, 0);
      this.put(out, o, ANKLE + bone, C, T);
    }
  }

  /** where a bone begins that hangs on another */
  private next(o: Float64Array, from: Float64Array, m: Float64Array, bone: number, on: number) {
    const R = this.rest, x = R[bone * 3] - R[on * 3], y = R[bone * 3 + 1] - R[on * 3 + 1], z = R[bone * 3 + 2] - R[on * 3 + 2];
    for (let i = 0; i < 3; i++) o[i] = from[i] + m[i * 3] * x + m[i * 3 + 1] * y + m[i * 3 + 2] * z;
  }
  private put(out: Float32Array, o: number, bone: number, m: Float64Array, at: Float64Array) {
    const R = this.rest, j = bone * 3;
    for (let i = 0, k = o + bone * 12; i < 3; i++, k += 4) {
      const a = m[i * 3], b = m[i * 3 + 1], c = m[i * 3 + 2];
      out[k] = a; out[k + 1] = b; out[k + 2] = c; out[k + 3] = at[i] - a * R[j] - b * R[j + 1] - c * R[j + 2];
    }
  }
}

const v3 = () => new Float64Array(3), m3 = () => new Float64Array(9);
const A = m3(), B = m3(), C = m3(), J0 = v3(), J1 = v3(), J2 = v3(), S = v3(), T = v3(), M = v3(), F = v3(), P = v3(), V = v3(), W = v3(), U = v3(), N = v3(), D1 = v3(), D2 = v3(), E1 = v3(), E2 = v3(), H = v3();
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const dot = (a: Float64Array, b: Float64Array) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function unit(v: Float64Array) { const l = Math.hypot(v[0], v[1], v[2]) || 1; v[0] /= l; v[1] /= l; v[2] /= l; return v; }
function cross(o: Float64Array, a: Float64Array, b: Float64Array) { const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0]; o[0] = x; o[1] = y; o[2] = z; return o; }
function apply(o: Float64Array, m: Float64Array, v: Float64Array) { const x = v[0], y = v[1], z = v[2]; for (let i = 0; i < 3; i++) o[i] = m[i * 3] * x + m[i * 3 + 1] * y + m[i * 3 + 2] * z; return o; }
/** Turned to face `yaw` (0 = +x, a quarter turn = +z), leaning forward, then to the right. */
function orient(o: Float64Array, yaw: number, lean: number, tilt: number) {
  const c = Math.cos(yaw), s = Math.sin(yaw), l = Math.cos(lean), e = Math.sin(lean), t = Math.cos(tilt), u = Math.sin(tilt);
  o[0] = l * c; o[1] = e * t * c - u * s; o[2] = -e * u * c - t * s;
  o[3] = -e; o[4] = l * t; o[5] = -l * u;
  o[6] = l * s; o[7] = e * t * s + u * c; o[8] = -e * u * s + t * c;
}
/** The turn that takes one pair of directions at right angles to another. */
function basis(o: Float64Array, d: Float64Array, n: Float64Array, d0: Float64Array, n0: Float64Array) {
  cross(E1, d, n); cross(E2, d0, n0);
  for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) o[i * 3 + k] = d[i] * d0[k] + n[i] * n0[k] + E1[i] * E2[k];
}
/** A limb of two bones from a to t, its joint towards `pole`: the joint in M, the bones' directions in D1 and D2, the hinge in N. An end out of reach is moved to where the limb ends. */
function bend(a: Float64Array, t: Float64Array, l1: number, l2: number, pole: Float64Array) {
  for (let i = 0; i < 3; i++) H[i] = t[i] - a[i];
  const far = Math.hypot(H[0], H[1], H[2]) || 1e-6, d = clamp(far, Math.abs(l1 - l2) + 0.05, (l1 + l2) * 0.999);
  for (let i = 0; i < 3; i++) { H[i] /= far; t[i] = a[i] + H[i] * d; }
  const q = dot(pole, H);
  for (let i = 0; i < 3; i++) pole[i] -= H[i] * q;
  unit(pole);
  const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d), y = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  for (let i = 0; i < 3; i++) M[i] = a[i] + H[i] * x + pole[i] * y;
  for (let i = 0; i < 3; i++) { D1[i] = (M[i] - a[i]) / l1; D2[i] = (t[i] - M[i]) / l2; }
  unit(D1); unit(D2);
  unit(cross(N, pole, H));
}

// ------------------------------------------------------------------ drawing

/** what tells one team's crew from another's: suit, second colour, lettering, and the row of its name in the paint's lettering */
export interface Strip { suit: THREE.Color; second: THREE.Color; ink: THREE.Color; layer: number }

const slot = (n: number) => new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
interface Bin { mesh: THREE.InstancedMesh; attrs: Record<string, THREE.InstancedBufferAttribute>; most: number; n: number }

export class CrewArt {
  readonly group = new THREE.Group();
  private readonly bones: THREE.DataTexture;
  private readonly rows: Float32Array<ArrayBuffer>;
  private readonly all: Bin[] = [];
  private readonly people: Bin[];
  private readonly guns: Bin;
  private readonly jacks: Bin[];
  private readonly wheels: Bin[][];
  private readonly hoses: Bin;
  private readonly lamps: THREE.InstancedMesh;
  private row = 0;
  private lit = 0;
  readonly skeleton: Skeleton;
  /** draws a nose somebody carries: where, and whether it is the new one */
  nose: ((at: THREE.Matrix4, fresh: boolean) => void) | null = null;

  /** `most`: people drawn at once */
  constructor(W: WorldUniforms, kit: CrewKit, paint: CarPaint, model: CarLevel[], rubber: THREE.Material, readonly most: number) {
    const lite = liteTier(), many = Math.ceil(most / 3) + 4;
    this.skeleton = kit.skeleton;
    this.rows = new Float32Array(most * 48 * 4);
    this.bones = new THREE.DataTexture(this.rows, 48, most, THREE.RGBAFormat, THREE.FloatType);
    const uBones = { value: this.bones }, cloth = figure(W, lite, uBones, paint.text), cast = shadow(uBones), metal = tool(W, lite);
    this.people = kit.person.map((g) => this.bin(share(g), cloth, most, ["iA", "iB", "iC"], cast));
    this.guns = this.bin(share(kit.gun), metal, many, ["iA"]);
    this.jacks = [kit.front, kit.rear].map((g) => this.bin(share(g), metal, 12, ["iA"]));
    this.wheels = model.slice(0, 2).map((m) => [m.wheelF, m.wheelR].map((g) => this.bin(share(g), rubber, many * 2, ["iT", "iV", "iU"])));
    this.hoses = this.bin(pipe(), hose(W, lite), many, ["iA", "iB", "iC"]);
    this.lamps = new THREE.InstancedMesh(new THREE.CircleGeometry(0.075, 16), new THREE.MeshBasicMaterial({ toneMapped: false }), 48);
    this.lamps.frustumCulled = false;
    this.lamps.count = 0;
    this.lamps.setColorAt(0, new THREE.Color());
    this.group.add(this.lamps);
  }

  private bin(g: THREE.BufferGeometry, mat: THREE.Material, most: number, keys: string[], cast: THREE.Material | null = null): Bin {
    const attrs: Bin["attrs"] = {}, mesh = new THREE.InstancedMesh(g, mat, most), b = { mesh, attrs, most, n: 0 };
    for (const k of keys) g.setAttribute(k, (attrs[k] = slot(most)));
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    if (cast) mesh.customDepthMaterial = cast;
    mesh.count = 0;
    mesh.visible = false;
    this.group.add(mesh);
    this.all.push(b);
    return b;
  }

  /** before the first of a picture */
  begin() { for (const b of this.all) b.n = 0; this.row = this.lit = 0; }
  get room() { return this.most - this.row; }

  /** `at`: from the space of the stop to the scene */
  person(at: THREE.Matrix4, p: Pose, s: Strip, fine: boolean) {
    const b = this.people[fine ? 0 : 1], i = b.n;
    if (this.row >= this.most) return;
    b.n++;
    this.skeleton.solve(p, this.rows, this.row * 192);
    b.mesh.setMatrixAt(i, at);
    b.attrs.iA.setXYZW(i, s.suit.r, s.suit.g, s.suit.b, this.row++);
    b.attrs.iB.setXYZW(i, s.second.r, s.second.g, s.second.b, s.layer);
    b.attrs.iC.setXYZW(i, s.ink.r, s.ink.g, s.ink.b, 0);
  }
  private tool(b: Bin, at: THREE.Matrix4, m: THREE.Matrix4, s: Strip) {
    if (b.n >= b.most) return;
    const i = b.n++;
    b.mesh.setMatrixAt(i, M4.multiplyMatrices(at, m));
    b.attrs.iA.setXYZW(i, s.second.r, s.second.g, s.second.b, 0);
  }
  gun(at: THREE.Matrix4, m: THREE.Matrix4, s: Strip) { this.tool(this.guns, at, m, s); }
  jack(rear: boolean, at: THREE.Matrix4, m: THREE.Matrix4, s: Strip) { this.tool(this.jacks[rear ? 1 : 0], at, m, s); }
  wheel(rear: boolean, at: THREE.Matrix4, m: THREE.Matrix4, ring: THREE.Color, compound: number, fine: boolean) {
    const b = this.wheels[fine ? 0 : 1][rear ? 1 : 0];
    if (b.n >= b.most) return;
    const i = b.n++;
    b.mesh.setMatrixAt(i, M4.multiplyMatrices(at, m));
    b.attrs.iT.setXYZW(i, compound, 0, 0, 0);
    b.attrs.iV.setXYZW(i, ring.r, ring.g, ring.b, 0);
    b.attrs.iU.setXYZW(i, 0, 1, 0, 0);
  }
  /** An air line from a place overhead to the end of a gun, leaving that along (dx, dy, dz). */
  hose(at: THREE.Matrix4, ax: number, ay: number, az: number, e: THREE.Vector3, d: THREE.Vector3) {
    const b = this.hoses;
    if (b.n >= b.most) return;
    const i = b.n++;
    b.mesh.setMatrixAt(i, at);
    b.attrs.iA.setXYZW(i, ax, ay, az, 0);
    b.attrs.iB.setXYZW(i, e.x, e.y, e.z, 0);
    b.attrs.iC.setXYZW(i, d.x, d.y, d.z, 0);
  }
  /** One lamp of the light that lets a car go, facing against its direction. */
  lamp(at: THREE.Matrix4, x: number, y: number, z: number, c: THREE.Color) {
    if (this.lit >= 48) return;
    this.lamps.setMatrixAt(this.lit, M4.makeRotationY(-Math.PI / 2).setPosition(x, y, z).premultiply(at));
    this.lamps.setColorAt(this.lit++, c);
  }

  /** after the last of a picture */
  end() {
    for (const b of this.all) {
      b.mesh.count = b.n;
      b.mesh.visible = b.n > 0;
      if (b.n) { b.mesh.instanceMatrix.needsUpdate = true; for (const a of Object.values(b.attrs)) a.needsUpdate = true; }
    }
    if (this.row) this.bones.needsUpdate = true;
    this.lamps.count = this.lit;
    this.lamps.visible = this.lit > 0;
    if (this.lit) { this.lamps.instanceMatrix.needsUpdate = true; this.lamps.instanceColor!.needsUpdate = true; }
  }
  dispose() { this.group.removeFromParent(); for (const b of this.all) { b.mesh.geometry.dispose(); b.mesh.dispose(); } this.lamps.dispose(); this.bones.dispose(); }
}
const M4 = new THREE.Matrix4();

/** a corner follows one or two bones, which lie as three rows each in a row of the table */
const BONES = /* glsl */ `
  uniform highp sampler2D uBones;
  void follow(float b, float w, vec3 p, vec3 n, inout vec3 P, inout vec3 N){
    int x = int(b + 0.5) * 3, y = int(iA.w + 0.5); vec4 a = texelFetch(uBones, ivec2(x, y), 0), c = texelFetch(uBones, ivec2(x + 1, y), 0), d = texelFetch(uBones, ivec2(x + 2, y), 0), q = vec4(p, 1.0);
    P += w * vec3(dot(a, q), dot(c, q), dot(d, q)); N += w * vec3(dot(a.xyz, n), dot(c.xyz, n), dot(d.xyz, n)); }
  void skin(vec3 p, vec3 n, out vec3 P, out vec3 N){
    float one = floor(aD.z / 16.0 + 0.001), two = aD.z - one * 16.0, w = aD.w / 255.0; P = vec3(0.0); N = vec3(0.0);
    if (w < 0.999) follow(one, 1.0 - w, p, n, P, N);
    if (w > 0.001) follow(two, w, p, n, P, N); }`;

function shadow(uBones: THREE.IUniform) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (s) => {
    s.uniforms.uBones = uBones;
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\nattribute vec4 aD, iA;${BONES}`).replace("#include <begin_vertex>", "vec3 transformed, unused; skin(position, vec3(0.0, 1.0, 0.0), transformed, unused);");
  };
  m.customProgramCacheKey = () => "crew-shadow";
  return m;
}

const make = (lite: boolean) => (lite ? new THREE.MeshStandardMaterial({ roughness: 0.6 }) : new THREE.MeshPhysicalMaterial({ roughness: 0.6, clearcoat: 1, clearcoatRoughness: 0.05 }));
const fl = (n: number) => n.toFixed(1);

/** Materials in the order of crew.py: suit, accent, dark, glove, boot, sole, shell, shell2, visor, trim, steel, black, tool, rubber. */
function figure(W: WorldUniforms, lite: boolean, uBones: THREE.IUniform, text: THREE.Texture) {
  const m = make(lite), [w, h] = TEXT.word;
  m.onBeforeCompile = (s) => {
    s.uniforms.uBones = uBones;
    s.uniforms.uText = { value: text };
    carLight(s, W, lite);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>\nattribute vec4 aD, iA, iB, iC; flat varying vec4 vA, vB, vC; varying vec3 vR, vM; varying float vAo;${BONES}`)
      .replace("#include <beginnormal_vertex>", "#include <beginnormal_vertex>\nvec3 rigged, turned; skin(position, objectNormal, rigged, turned); objectNormal = turned; vA = vec4(iA.rgb, aD.x); vB = iB; vC = iC; vR = position; vM = normal; vAo = aD.y / 255.0;")
      .replace("#include <begin_vertex>", "vec3 transformed = rigged;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nflat varying vec4 vA, vB, vC; varying vec3 vR, vM; varying float vAo; uniform sampler2D uText;")
      .replace("#include <color_fragment>", /* glsl */ `
        zone = floor(vA.w + 0.5); glow = vec3(0.0); bumpH = 0.0; selfAo = 0.25 + 0.75 * vAo; cc = 0.0; ccr = 0.05; mtl = 0.0; sheen = 0.55;
        px = max(1e-5, max(length(dFdx(vR)), length(dFdy(vR))));
        pc = vec3(0.013); rgh = 0.86;
        if (zone < 2.5) {
          // cloth: matt, with a little light caught at its edges, and creases too small for the model
          pc = zone < 0.5 ? vA.rgb : zone < 1.5 ? vB.rgb : vec3(0.014);
          pc = max(pc, vec3(0.009)) * (0.92 + 0.08 * sin(vR.y * 31.0 + 5.0 * sin(vR.z * 19.0 + vR.x * 13.0)));
          float rim = pow(1.0 - saturate(dot(normalize(vNormal), normalize(vViewPosition))), 3.0); pc += (0.02 + 0.16 * pc) * rim;
          #ifndef LITE
            vec3 q = vR * vec3(24.0, 34.0, 24.0); float n = sin(q.x + 1.7 * sin(q.z * 0.8)) + sin(q.z * 1.3 + 2.1 * sin(q.y * 0.45));
            bumpH = 0.0011 * (abs(sin(q.y + 1.3 * n)) + 0.6 * abs(sin(q.y * 1.9 - q.x * 0.7 + n))) * (1.0 - smoothstep(0.002, 0.008, px));
          #endif
          // the team's name on back and chest, laid on as the figure stands at rest
          float up = dot(vR - vec3(0.0825, 1.0746, 0.0), vec3(0.4067, 0.9135, 0.0)), to = dot(vM, vec3(0.9135, -0.4067, 0.0));
          bool behind = to < -0.35; vec2 size = behind ? vec2(0.29, 0.0453) : vec2(0.185, 0.0289), t = vec2((behind ? vR.z : -vR.z) / size.x + 0.5, (behind ? 0.128 - up : 0.098 - up) / size.y);
          if (abs(to) > 0.35 && zone < 1.5 && t.x > 0.0 && t.x < 1.0 && t.y > 0.0 && t.y < 1.0) {
            vec2 cell = vec2(mod(vB.w, 2.0) * ${fl(w)}, ${fl(TEXT_TOP.word)} + floor(vB.w * 0.5) * ${fl(h)});
            pc = mix(pc, vC.rgb, textureLod(uText, (cell + t * vec2(${fl(w)}, ${fl(h)})) / vec2(${fl(TEXT.w)}, ${fl(TEXT.h)}), log2(max(1.0, px * ${fl(w)} / size.x))).r);
          }
        }
        else if (zone < 3.5) { pc = vec3(0.017); rgh = 0.78; }
        else if (zone < 4.5) { pc = vec3(0.012); rgh = 0.55; }
        else if (zone < 5.5) { pc = vec3(0.32); rgh = 0.8; }
        else if (zone < 7.5) { pc = max(zone < 6.5 ? vA.rgb : vB.rgb, vec3(0.012)); rgh = 0.35; cc = 1.0; ccr = 0.06; sheen = 1.0; }
        else if (zone < 8.5) { pc = vec3(0.006, 0.008, 0.012); rgh = 0.08; cc = 1.0; ccr = 0.02; sheen = 1.0; }
        else { pc = vec3(0.01); rgh = 0.6; }
        float film = uWet * 0.7; pc *= 1.0 - 0.3 * film; rgh = mix(rgh, 0.35, film * 0.6);
        diffuseColor.rgb = pc;`);
  };
  m.customProgramCacheKey = () => `crew-${lite}`;
  return m;
}

function tool(W: WorldUniforms, lite: boolean) {
  const m = make(lite);
  m.onBeforeCompile = (s) => {
    carLight(s, W, lite);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 aD, iA; flat varying vec4 vA; varying float vAo;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvA = vec4(iA.rgb, aD.x); vAo = aD.y / 255.0;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nflat varying vec4 vA; varying float vAo;")
      .replace("#include <color_fragment>", /* glsl */ `
        zone = floor(vA.w + 0.5); glow = vec3(0.0); bumpH = 0.0; selfAo = 0.3 + 0.7 * vAo; cc = 0.0; ccr = 0.08; mtl = 0.0; px = 1e-3;
        if (zone < 10.5) { pc = vec3(0.42, 0.43, 0.45); rgh = 0.32; mtl = 1.0; }
        else if (zone < 11.5) { pc = vec3(0.014); rgh = 0.5; }
        else if (zone < 12.5) { pc = max(vA.rgb, vec3(0.012)); rgh = 0.4; cc = 1.0; }
        else { pc = vec3(0.012); rgh = 0.8; }
        diffuseColor.rgb = pc;`);
  };
  m.customProgramCacheKey = () => `crew-tool-${lite}`;
  return m;
}

/** along the pipe 0..1, and round it */
function pipe() {
  const n = 18, k = 6, at: number[] = [], idx: number[] = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j < k; j++) {
    at.push(i / n, Math.cos((j / k) * 6.2832), Math.sin((j / k) * 6.2832));
    if (i < n) { const a = i * k + j, b = i * k + ((j + 1) % k); idx.push(a, b, b + k, a, b + k, a + k); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(at, 3));
  return g.setIndex(idx);
}

function hose(W: WorldUniforms, lite: boolean) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.5, side: THREE.DoubleSide }), lay = /* glsl */ `
    vec3 lineAt(float t, out vec3 along){
      float far = distance(iA.xyz, iB.xyz); vec3 a = iA.xyz, d = iB.xyz, b = a - vec3(0.0, far * 0.4, 0.0), c = d + iC.xyz * far * 0.36; float u = 1.0 - t;
      along = normalize(3.0 * u * u * (b - a) + 6.0 * u * t * (c - b) + 3.0 * t * t * (d - c)); return u * u * u * a + 3.0 * u * u * t * b + 3.0 * u * t * t * c + t * t * t * d; }`;
  m.onBeforeCompile = (s) => {
    carLight(s, W, lite);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>\nattribute vec4 iA, iB, iC;${lay}`)
      .replace("#include <beginnormal_vertex>", "vec3 along, mid = lineAt(position.x, along), one = normalize(cross(along, vec3(0.31, 0.12, 0.94))), two = cross(along, one), objectNormal = one * position.y + two * position.z;")
      .replace("#include <begin_vertex>", "vec3 transformed = mid + objectNormal * 0.0125;");
    s.fragmentShader = s.fragmentShader.replace("#include <color_fragment>", "zone = 0.0; glow = vec3(0.0); bumpH = 0.0; selfAo = 1.0; cc = 0.0; ccr = 0.1; mtl = 0.0; px = 1e-3; sheen = 0.7; pc = vec3(0.016); rgh = 0.45; diffuseColor.rgb = pc;");
  };
  m.customProgramCacheKey = () => `crew-hose-${lite}`;
  return m;
}
