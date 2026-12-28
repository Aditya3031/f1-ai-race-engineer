/** A car from a file, standing in for the usual model of one car on the circuit. */
import * as THREE from "three";
import { BULKHEAD, cut, splinter } from "@/components/replay/engine/breaks";
import { AXLE_F, AXLE_R } from "@/components/replay/engine/car";
import type { WorldUniforms } from "@/components/replay/engine/shared";
import { HANGS, NOSE, partShape, REAR, WHEEL, WING_L, WING_R } from "@/lib/game/damage";
import type { Harm } from "@/lib/replay/motion";
import { HANDS } from "@/components/replay/engine/rig";
import { ownMaterial, type Live } from "./look";
import type { OwnModel, Paint, Piece } from "./read";
import { BODY, HELM, HOLD, SPIN } from "./rig";
import { shade } from "./shade";

const RING: Record<string, string> = { SOFT: "#e02a30", MEDIUM: "#f2c21a", HARD: "#e8eaec", INTERMEDIATE: "#37a844", WET: "#2272d8" };
const ONE = new THREE.Vector3(1, 1, 1), Z = new THREE.Vector3(0, 0, 1), V = new THREE.Vector3(), Q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0);

/** what can break off the body, next to the parts in rig.ts: left and right half of the front wing, nose, rear wing; and the torn end behind the nose */
const OFF = 11, STUMP = 15, BITS = [WING_L, WING_R, NOSE, REAR];
/** as many of each may lie about at the same time */
const LOOSE = 3;

/** everything that hangs together and moves as one: the body, or the turning or the fixed half of a wheel */
interface Part { m: THREE.InstancedBufferAttribute; u: THREE.InstancedBufferAttribute; v: THREE.InstancedBufferAttribute; meshes: THREE.InstancedMesh[]; n: number }
/** a rear wing by its shape: high up, or from the middle out to the side; the little wings on the brakes are neither */
const rearWing = (lo: number[], hi: number[]) => hi[1] > 0.6 || (lo[1] >= 0.34 && Math.max(hi[2], -lo[2]) > 0.4 && Math.max(lo[2], -hi[2]) < 0.2);

export class OwnCar {
  readonly group = new THREE.Group();
  readonly live: Live;
  /** how far this car's seat is from the usual one, and where its cameras stand */
  readonly seat: THREE.Vector3;
  readonly cams: OwnModel["cams"];
  private parts = new Map<number, Part>();
  /** the same parts once more, where they lie after a crash */
  private loose = new Map<number, Part>();
  /** metres this car's axles are from where the usual car has them */
  private readonly ahead: number;
  private readonly behind: number;
  private tilt: THREE.Quaternion[] = [];
  private roll = [0, 0, 0, 0];
  private things: { dispose(): void }[] = [];

  constructor(r: THREE.WebGLRenderer, readonly model: OwnModel, W: WorldUniforms) {
    shade(r, model);
    this.cams = model.cams;
    this.seat = model.helm ? new THREE.Vector3(model.helm.at[0] - 0.4, model.helm.at[1] - 0.578, 0) : new THREE.Vector3(0.24, 0.05, 0);
    const w = model.wheels;
    this.live = { uRing: { value: new THREE.Color(RING.SOFT) }, uLamp: { value: 0 }, uWheel: { value: w ? w[0].r : 0.36 }, uTurned: { value: average(model) }, uCut: { value: 0 } };
    this.things.push(this.live.uTurned.value);
    this.tilt = (w ?? []).map((x) => new THREE.Quaternion().setFromUnitVectors(Z, V.set(...x.axle)));
    this.ahead = w ? (w[0].at[0] + w[1].at[0]) / 2 - AXLE_F : 0;
    this.behind = w ? (w[2].at[0] + w[3].at[0]) / 2 - AXLE_R : 0;
    const looks = new Map<Paint, THREE.Material>(), look = (p: Paint) => { let m = looks.get(p); if (!m) { looks.set(p, (m = ownMaterial(W, p, this.live))); this.things.push(m); } return m; };
    const rim: [number, number][] = [];
    for (const p of model.pieces) {
      if (p.part === BODY && w) this.apart(p, look(p.paint), rim);
      else {
        const g = this.shape(p);
        this.show(p.part, g, look(p.paint), p.paint.blend);
        if (p.part >= SPIN && p.part < HELM) this.show(p.part, g, look(p.paint), p.paint.blend, true);
      }
    }
    if (rim.length > 6) this.close(rim, look(CARBON));
  }

  /** Draw a piece as part of the car, or as one of those lying about. */
  private show(k: number, g: THREE.BufferGeometry, mat: THREE.Material, blend: boolean, loose = false) {
    const of = loose ? this.loose : this.parts, most = loose ? LOOSE : 1;
    let part = of.get(k);
    if (!part) {
      const at = (n: number) => new THREE.InstancedBufferAttribute(new Float32Array(n * most), n).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
      of.set(k, (part = { m: at(16), u: at(4), v: at(4), meshes: [], n: 0 }));
      for (let i = 0; i < most; i++) { part.u.setXYZW(i, 0, 1, 0, 0); part.v.setXYZW(i, 0, 0.25, 0, 0); }
    }
    const own = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(g.attributes)) own.setAttribute(name, a);
    own.setAttribute("iU", part.u);
    own.setAttribute("iV", part.v);
    own.setIndex(g.index);
    const m = new THREE.InstancedMesh(own, mat, most);
    m.instanceMatrix = part.m;
    m.frustumCulled = false;
    m.castShadow = !blend;
    m.receiveShadow = true;
    m.renderOrder = blend ? 2 : -5;
    if (loose) { m.count = 0; m.visible = false; }
    part.meshes.push(m);
    this.group.add(m);
    this.things.push(own);
  }

  /** Bodywork, divided where a car breaks. `rim` collects the outline of the nose where it comes off. */
  private apart(p: Piece, mat: THREE.Material, rim: [number, number][]) {
    const base = this.shape(p), front = BULKHEAD + this.ahead, near: number[] = [], stays: number[] = [], P = p.pos;
    for (let t = 0; t < p.idx.length; t += 3) {
      const [a, b, c] = [p.idx[t], p.idx[t + 1], p.idx[t + 2]], x = P[a * 3], y = P[b * 3], z = P[c * 3];
      (Math.max(x, y, z) > front || Math.min(x, y, z) < -1.2 + this.behind ? near : stays).push(a, b, c);
    }
    const names = ["position", "normal", "uv", "aAo"], of = names.map((k) => base.getAttribute(k) as THREE.BufferAttribute);
    const c = cut({ attrs: of.map((a) => ({ array: a.array as Float32Array, size: a.itemSize })), idx: near }, rearWing, front, -1.75 + this.behind);
    for (const [y, z] of c.rim) if (Math.abs(z) < 0.36) rim.push([y, z]);
    const attrs = c.attrs.map(({ array, size }, i) => new THREE.BufferAttribute(array, size, of[i].normalized));
    c.tris.forEach((tris, k) => {
      const idx = k ? tris : [...stays, ...tris];
      if (!idx.length) return;
      const g = new THREE.BufferGeometry();
      names.forEach((n, i) => g.setAttribute(n, attrs[i]));
      g.setIndex(new THREE.BufferAttribute(c.count > 65535 ? Uint32Array.from(idx) : Uint16Array.from(idx), 1));
      this.show(k ? OFF + k - 1 : BODY, g, mat, p.paint.blend);
      if (k) this.show(OFF + k - 1, g, mat, p.paint.blend, true);
    });
  }

  /** Broken carbon over the open ends in front of the cockpit and at the back of the loose nose. */
  private close(rim: [number, number][], mat: THREE.Material) {
    // the outline round all of it: a nose has no hollows
    const p = [...rim].sort((a, b) => a[1] - b[1] || a[0] - b[0]), side = (o: number[], a: number[], b: number[]) => (a[1] - o[1]) * (b[0] - o[0]) - (a[0] - o[0]) * (b[1] - o[1]), half = (l: [number, number][]) => { const h: [number, number][] = []; for (const q of l) { while (h.length > 1 && side(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
    const hull = [...half(p), ...half([...p].reverse())], x = BULKHEAD + this.ahead;
    let seed = 11;
    const dice = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (const [s, k] of [[1, STUMP], [-1, OFF + 2]]) {
      const pos: number[] = hull.flatMap(([y, z]) => [x - s * 0.004, y, z]), idx: number[] = [];
      for (let i = 2; i < hull.length; i++) idx.push(0, i - 1, i);
      splinter(hull.map(([y, z]) => [x, y, z]), 0, s, pos, idx, dice);
      const n = pos.length / 3, g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(pos), 3));
      g.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(n * 4).map((_, i) => (i % 4 ? 0 : s * 127)), 4, true));
      g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(n * 2), 2));
      g.setAttribute("aAo", new THREE.BufferAttribute(new Uint8Array(n).fill(150), 1, true));
      g.setIndex(idx);
      this.show(k, g, mat, false, k !== STUMP);
    }
  }

  /** The points of a wheel are kept about its hub, with its axle along z, so that it can turn. */
  private shape(p: Piece) {
    const g = new THREE.BufferGeometry(), n = p.pos.length / 3, nor = new Int8Array(n * 4);
    let pos = p.pos, k = p.nor;
    if (p.part === HELM) { pos = new Float32Array(n * 3); for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) pos[i * 3 + c] = p.pos[i * 3 + c] - this.model.helm!.at[c]; }
    else if (p.part !== BODY) {
      const j = (p.part - SPIN) % 4, w = this.model.wheels![j], back = this.tilt[j].clone().invert();
      pos = new Float32Array(n * 3);
      k = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { V.fromArray(p.pos, i * 3).sub(Q3.set(...w.at)).applyQuaternion(back).toArray(pos, i * 3); V.fromArray(p.nor, i * 3).applyQuaternion(back).toArray(k, i * 3); }
    }
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) nor[i * 4 + c] = Math.round(k[i * 3 + c] * 127);
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(nor, 4, true));
    g.setAttribute("uv", new THREE.BufferAttribute(p.uv, 2));
    g.setAttribute("aAo", new THREE.BufferAttribute(p.ao!, 1, true));
    g.setIndex(new THREE.BufferAttribute(n > 65535 ? p.idx : Uint16Array.from(p.idx), 1));
    return g;
  }

  /**
   * @param body where the car is, leaning and pitching; `road` the same without that, which the wheels follow
   * @param o steering angle, how far each wheel is pushed up, turned and pressed flat, sideways drag, blur 0..1
   */
  place(body: THREE.Matrix4, road: THREE.Matrix4, up: THREE.Vector3, o: { bare?: number; steer: number; lift: ArrayLike<number> | null | undefined; turn: ArrayLike<number> | null | undefined; spin: number; flat: number[]; drag: number; blur: number[]; tyre: string; lamp: number; harm?: Harm }) {
    this.live.uRing.value.set(RING[o.tyre] ?? RING.SOFT);
    this.live.uLamp.value = o.lamp;
    this.live.uCut.value = o.tyre === "INTERMEDIATE" ? 1 : o.tyre === "WET" ? 2 : 0;
    const h = o.harm, lost = h?.lost ?? 0;
    for (const [k, p] of this.parts) {
      if (k === BODY) { body.toArray(p.m.array); p.m.needsUpdate = true; continue; }
      if (k >= OFF) {
        const here = k === STUMP ? lost & NOSE : !(lost & BITS[k - OFF]);
        if (!here) M.makeScale(0, 0, 0); else { M.copy(body); if (h && k !== STUMP) this.bend(M, k, h); }
        M.toArray(p.m.array);
        p.m.needsUpdate = true;
        continue;
      }
      if (k === HELM) {
        // as far as the driver's hands turn it: see rig() in carlook.ts
        const { at, axle } = this.model.helm!;
        M.compose(V.set(...at), Q.setFromAxisAngle(Q3.set(...axle), Math.max(-2.4, Math.min(2.4, o.steer * HANDS))), ONE).premultiply(body).toArray(p.m.array);
        p.m.needsUpdate = true;
        continue;
      }
      const j = (k - SPIN) % 4, w = this.model.wheels![j], still = k >= HOLD, flat = o.flat[j] + (h ? h.flat[j] * 0.05 : 0), roll = o.turn ? o.turn[j] : o.spin, bent = h ? h.bend[j] : 0, side = w.at[2] > 0 ? 1 : -1;
      if (!still && o.bare && o.bare & (1 << j)) { M.makeScale(0, 0, 0).toArray(p.m.array); p.m.needsUpdate = true; continue; }
      if (lost & (WHEEL << j)) {
        // gone, or dragged along on its tethers
        if (lost & (HANGS << j)) M.compose(V.set(w.at[0] - 0.34, w.r * 0.84, w.at[2] * 1.08), Q.setFromAxisAngle(Y, side * 0.7).multiply(Q2.setFromAxisAngle(X, -side * 0.95)).multiply(this.tilt[j]), ONE).premultiply(road); else M.makeScale(0, 0, 0);
        M.toArray(p.m.array);
        p.v.setXYZW(0, 0, j < 2 ? 0.25 : 0.75, still ? 0 : 0.6, 0);
        p.m.needsUpdate = p.v.needsUpdate = true;
        continue;
      }
      Q.setFromAxisAngle(Y, (j < 2 ? o.steer : 0) + bent * 0.16);
      if (bent) Q.multiply(Q2.setFromAxisAngle(X, -side * Math.abs(bent) * 0.2));
      Q.multiply(this.tilt[j]);
      if (!still) Q.multiply(Q2.setFromAxisAngle(Z, -roll));
      M.compose(V.set(w.at[0], w.r - flat + (o.lift ? o.lift[j] : 0), w.at[2]), Q, ONE).premultiply(road).toArray(p.m.array);
      p.u.setXYZW(0, up.x, up.y, up.z, flat);
      p.v.setXYZW(0, still ? 0 : o.blur[j], j < 2 ? 0.25 : 0.75, still ? 0 : 0.6, o.drag);
      p.m.needsUpdate = p.u.needsUpdate = p.v.needsUpdate = true;
    }
  }

  /** A damaged wing hangs. */
  private bend(m: THREE.Matrix4, k: number, h: Harm) {
    if (k === OFF + 3) {
      const a = 1 - h.tail;
      if (a > 0.02) m.multiply(T.makeTranslation(-1.95 + this.behind, 0.4, 0)).multiply(R.makeRotationFromEuler(E.set(-0.13 * a, 0, 0.42 * a))).multiply(T.makeTranslation(1.95 - this.behind, -0.4, 0));
      return;
    }
    const s = k === OFF ? -1 : k === OFF + 1 ? 1 : 0, a = s ? 1 - (s < 0 ? h.wingL : h.wingR) : 0, c = 1 - h.nose, x = BULKHEAD + this.ahead;
    // pushed back at the outer end and drooping; a crushed nose points down and to one side
    if (c > 0.02) m.multiply(T.makeTranslation(x, 0.3, 0)).multiply(R.makeRotationFromEuler(E.set(0, -0.12 * c, -0.1 * c))).multiply(T.makeTranslation(-x - 0.12 * c, -0.3, 0));
    if (a > 0.02) m.multiply(T.makeTranslation(x + 0.4, 0.17, s * 0.21)).multiply(R.makeRotationFromEuler(E.set(s * 0.13 * a, -s * 0.3 * a, 0))).multiply(T.makeTranslation(-x - 0.4, -0.17, -s * 0.21));
  }

  /** Show a part that has come off where it lies; without a place: begin again. False if this car has none to show. */
  shed(bit: number, at: THREE.Matrix4 | null): boolean {
    if (!at) { for (const p of this.loose.values()) if (p.n) { p.n = 0; for (const m of p.meshes) { m.count = 0; m.visible = false; } } return true; }
    const put = (k: number, m: THREE.Matrix4) => {
      const p = this.loose.get(k);
      if (!p || p.n >= LOOSE) return false;
      m.toArray(p.m.array, 16 * p.n++);
      p.m.needsUpdate = true;
      for (const q of p.meshes) { q.count = p.n; q.visible = true; }
      return true;
    };
    if (bit >= WHEEL) {
      const j = Math.log2(bit / WHEEL);
      if (!this.model.wheels) return false;
      M.copy(at).multiply(R.makeRotationFromQuaternion(this.tilt[j]));
      put(HOLD + j, M);
      return put(SPIN + j, M);
    }
    const { at: o } = partShape(bit), k = OFF + BITS.indexOf(bit), move = k === OFF + 3 ? this.behind : this.ahead;
    return put(k, M.copy(at).multiply(T.makeTranslation(-o[0] - move, -o[2], o[1])));
  }

  dispose() { for (const t of this.things) t.dispose(); this.group.removeFromParent(); }
}
const M = new THREE.Matrix4(), T = new THREE.Matrix4(), R = new THREE.Matrix4(), E = new THREE.Euler(), X = new THREE.Vector3(1, 0, 0), Q2 = new THREE.Quaternion(), Q3 = new THREE.Vector3();
/** what is seen where something has broken off */
const CARBON: Paint = { name: "broken", map: null, bump: null, mr: null, light: null, tint: new THREE.Color(0.016, 0.016, 0.018), alpha: 1, rough: 0.75, metal: 0, coat: 0, coatRough: 0.5, shine: 0.6, depth: 1, glow: new THREE.Color(0), cut: 0, blend: false, rubber: false, lamp: false };

/**
 * A front and a rear wheel as an eye sees them at speed: the mean colour at every distance
 * from the hub. Coloured paint is counted apart, as the ring follows the compound fitted.
 */
function average(model: OwnModel) {
  const N = 64, out = new Uint8Array(N * 2 * 4), t = new THREE.DataTexture(out, N, 2), seen = new Map<THREE.Texture, { d: Uint8ClampedArray; w: number; h: number }>();
  const pixels = (x: THREE.Texture) => {
    let p = seen.get(x);
    if (!p) {
      const im = x.image as ImageBitmap, w = Math.min(256, im.width), h = Math.min(256, im.height), c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d", { willReadFrequently: true })!;
      g.drawImage(im, 0, 0, w, h);
      seen.set(x, (p = { d: g.getImageData(0, 0, w, h).data, w, h }));
    }
    return p;
  };
  const lin = (v: number) => (v / 255) ** 2.2;
  if (model.wheels) for (const [row, j] of [[0, 1], [1, 3]]) {
    const w = model.wheels[j], sum = new Float32Array(N * 4), area = new Float32Array(N), front = new Float32Array(N).fill(-9), spots: [number, number, number, number, number, number, number][] = [];
    for (const p of model.pieces) if (p.part === SPIN + j) {
      const { paint: q } = p, px = q.map ? pixels(q.map) : null, wrap = (v: number, n: number) => ((Math.floor(v * n) % n) + n) % n;
      for (let i = 0; i < p.idx.length; i += 3) {
        const [a, b, c] = [p.idx[i], p.idx[i + 1], p.idx[i + 2]], at = [0, 1, 2].map((k) => (p.pos[a * 3 + k] + p.pos[b * 3 + k] + p.pos[c * 3 + k]) / 3 - w.at[k]);
        const out2 = at[0] * w.axle[0] + at[1] * w.axle[1] + at[2] * w.axle[2], r = Math.hypot(at[0] - out2 * w.axle[0], at[1] - out2 * w.axle[1], at[2] - out2 * w.axle[2]), bin = Math.min(N - 1, Math.floor((r / w.r) * N));
        const e = [0, 1, 2].map((k) => p.pos[b * 3 + k] - p.pos[a * 3 + k]), f = [0, 1, 2].map((k) => p.pos[c * 3 + k] - p.pos[a * 3 + k]), size = Math.abs(e[0] * f[1] - e[1] * f[0]);
        let col = [q.tint.r, q.tint.g, q.tint.b];
        if (px) { const u = (p.uv[a * 2] + p.uv[b * 2] + p.uv[c * 2]) / 3, v = (p.uv[a * 2 + 1] + p.uv[b * 2 + 1] + p.uv[c * 2 + 1]) / 3, o = (wrap(v, px.h) * px.w + wrap(u, px.w)) * 4; col = col.map((x, k) => x * lin(px.d[o + k])); }
        const hi = Math.max(...col), ring = q.rubber && hi > 0.05 && (hi - Math.min(...col)) / hi > 0.5 ? hi : 0;
        front[bin] = Math.max(front[bin], out2);
        spots.push([bin, out2, size, ring ? 0 : col[0], ring ? 0 : col[1], ring ? 0 : col[2], ring]);
      }
    }
    // only what lies on the outside is seen
    for (const [bin, z, size, x, y, c, ring] of spots) if (z > front[bin] - 0.05) { area[bin] += size; sum[bin * 4] += x * size; sum[bin * 4 + 1] += y * size; sum[bin * 4 + 2] += c * size; sum[bin * 4 + 3] += ring * size; }
    for (let i = 0, last = 0; i < N; i++) { if (area[i] > 0) last = i; for (let k = 0; k < 4; k++) out[(row * N + i) * 4 + k] = Math.min(255, 255 * Math.sqrt(area[last] ? sum[last * 4 + k] / area[last] : 0)); }
  }
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
