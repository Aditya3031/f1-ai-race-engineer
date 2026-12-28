/** A car from a file, standing in for the usual model of one car on the circuit. */
import * as THREE from "three";
import type { WorldUniforms } from "@/components/replay/engine/shared";
import { ownMaterial, type Live } from "./look";
import type { OwnModel, Paint, Piece } from "./read";
import { BODY, HELM, HOLD, SPIN } from "./rig";
import { shade } from "./shade";

const RING: Record<string, string> = { SOFT: "#e02a30", MEDIUM: "#f2c21a", HARD: "#e8eaec", INTERMEDIATE: "#37a844", WET: "#2272d8" };
const ONE = new THREE.Vector3(1, 1, 1), Z = new THREE.Vector3(0, 0, 1), V = new THREE.Vector3(), Q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0);

/** everything that hangs together and moves as one: the body, or the turning or the fixed half of a wheel */
interface Part { m: THREE.InstancedBufferAttribute; u: THREE.InstancedBufferAttribute; v: THREE.InstancedBufferAttribute }

export class OwnCar {
  readonly group = new THREE.Group();
  readonly live: Live;
  /** how far this car's seat is from the usual one, and where its cameras stand */
  readonly seat: THREE.Vector3;
  readonly cams: OwnModel["cams"];
  private parts = new Map<number, Part>();
  private tilt: THREE.Quaternion[] = [];
  private roll = [0, 0, 0, 0];
  private things: { dispose(): void }[] = [];

  constructor(r: THREE.WebGLRenderer, readonly model: OwnModel, W: WorldUniforms) {
    shade(r, model);
    this.cams = model.cams;
    this.seat = model.helm ? new THREE.Vector3(model.helm.at[0] - 0.4, model.helm.at[1] - 0.578, 0) : new THREE.Vector3(0.24, 0.05, 0);
    const w = model.wheels;
    this.live = { uRing: { value: new THREE.Color(RING.SOFT) }, uLamp: { value: 0 }, uWheel: { value: w ? w[0].r : 0.36 }, uTurned: { value: average(model) } };
    this.things.push(this.live.uTurned.value);
    this.tilt = (w ?? []).map((x) => new THREE.Quaternion().setFromUnitVectors(Z, V.set(...x.axle)));
    const looks = new Map<Paint, THREE.Material>();
    for (const p of model.pieces) {
      let mat = looks.get(p.paint), part = this.parts.get(p.part);
      if (!mat) { looks.set(p.paint, (mat = ownMaterial(W, p.paint, this.live))); this.things.push(mat); }
      if (!part) {
        const at = (n: number) => new THREE.InstancedBufferAttribute(new Float32Array(n), n).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
        this.parts.set(p.part, (part = { m: at(16), u: at(4), v: at(4) }));
        part.u.setXYZW(0, 0, 1, 0, 0);
      }
      const g = this.shape(p), m = new THREE.InstancedMesh(g, mat, 1);
      m.instanceMatrix = part.m;
      m.frustumCulled = false;
      m.castShadow = !p.paint.blend;
      m.receiveShadow = true;
      m.renderOrder = p.paint.blend ? 2 : -5;
      this.group.add(m);
      this.things.push(g);
    }
  }

  /** The points of a wheel are kept about its hub, with its axle along z, so that it can turn. */
  private shape(p: Piece) {
    const g = new THREE.BufferGeometry(), part = this.parts.get(p.part)!, n = p.pos.length / 3, nor = new Int8Array(n * 4);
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
    g.setAttribute("iU", part.u);
    g.setAttribute("iV", part.v);
    g.setIndex(new THREE.BufferAttribute(n > 65535 ? p.idx : Uint16Array.from(p.idx), 1));
    return g;
  }

  /**
   * @param body where the car is, leaning and pitching; `road` the same without that, which the wheels follow
   * @param o steering angle, how far each wheel is pushed up, turned and pressed flat, sideways drag, blur 0..1
   */
  place(body: THREE.Matrix4, road: THREE.Matrix4, up: THREE.Vector3, o: { steer: number; lift: ArrayLike<number> | null | undefined; turn: ArrayLike<number> | null | undefined; spin: number; flat: number[]; drag: number; blur: number; tyre: string; lamp: number }) {
    this.live.uRing.value.set(RING[o.tyre] ?? RING.SOFT);
    this.live.uLamp.value = o.lamp;
    for (const [k, p] of this.parts) {
      if (k === BODY) { body.toArray(p.m.array); p.m.needsUpdate = true; continue; }
      if (k === HELM) {
        // as far as the driver's hands turn it: see rig() in carlook.ts
        const { at, axle } = this.model.helm!;
        M.compose(V.set(...at), Q.setFromAxisAngle(Q3.set(...axle), Math.max(-2.4, Math.min(2.4, o.steer * 5.5))), ONE).premultiply(body).toArray(p.m.array);
        p.m.needsUpdate = true;
        continue;
      }
      const j = (k - SPIN) % 4, w = this.model.wheels![j], still = k >= HOLD, flat = o.flat[j], roll = o.turn ? o.turn[j] : o.spin;
      Q.setFromAxisAngle(Y, j < 2 ? o.steer : 0).multiply(this.tilt[j]);
      if (!still) Q.multiply(Q2.setFromAxisAngle(Z, -roll));
      M.compose(V.set(w.at[0], w.r - flat + (o.lift ? o.lift[j] : 0), w.at[2]), Q, ONE).premultiply(road).toArray(p.m.array);
      p.u.setXYZW(0, up.x, up.y, up.z, flat);
      p.v.setXYZW(0, still ? 0 : o.blur, j < 2 ? 0.25 : 0.75, still ? 0 : 0.6, o.drag);
      p.m.needsUpdate = p.u.needsUpdate = p.v.needsUpdate = true;
    }
  }

  dispose() { for (const t of this.things) t.dispose(); this.group.removeFromParent(); }
}
const M = new THREE.Matrix4(), Q2 = new THREE.Quaternion(), Q3 = new THREE.Vector3();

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
