/**
 * What a car does to the light on the road beneath it: the dark contact patch
 * and, under floodlights, one soft shadow per nearby lamp. Both are worked out
 * from a height picture of the car model itself, in a single patch per car.
 */
import * as THREE from "three";
import { AXLE_F, AXLE_R, TRACK_F, TRACK_R, WHEEL_R, type CarLevel } from "./car";
import type { CarPose } from "./field";
import type { Lamps } from "./lamps";

/** the height picture covers this much ground, metres */
const X = 7.2, Z = 3.6, PW = 192, PH = 96;

/** Top-down picture of the car: R = height of its upper side, G = how closely it hugs the road (blurred). */
function heightPicture(model: CarLevel): THREE.DataTexture {
  const top = new Float32Array(PW * PH), low = new Float32Array(PW * PH).fill(9);
  const add = (g: THREE.BufferGeometry, ox = 0, oy = 0, oz = 0) => {
    const p = g.getAttribute("position"), I = g.getIndex()!;
    const at = (i: number) => [((p.getX(i) + ox) / X + 0.5) * PW - 0.5, ((p.getZ(i) + oz) / Z + 0.5) * PH - 0.5, p.getY(i) + oy];
    for (let i = 0; i < I.count; i += 3) {
      const a = at(I.getX(i)), b = at(I.getX(i + 1)), c = at(I.getX(i + 2));
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(PW - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(PH - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        let h = (a[2] + b[2] + c[2]) / 3;
        if (Math.abs(area) > 1e-4) {
          const u = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / area, v = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / area;
          if (u < -0.15 || v < -0.15 || u + v > 1.15) continue;
          h = a[2] + (b[2] - a[2]) * u + (c[2] - a[2]) * v;
        } else if (x1 - x0 > 1 || y1 - y0 > 1) continue;
        const k = y * PW + x;
        top[k] = Math.max(top[k], h);
        low[k] = Math.min(low[k], h);
      }
    }
  };
  add(model.body);
  add(model.flap);
  for (const s of [-1, 1]) { add(model.wheelF, AXLE_F, WHEEL_R, s * TRACK_F); add(model.wheelR, AXLE_R, WHEEL_R, s * TRACK_R); }
  let hug = low.map((h) => (h > 5 ? 0 : 1 / (1 + (Math.max(0, h) / 0.14) ** 2)));
  for (let pass = 0; pass < 4; pass++) for (const [dx, dy] of [[1, 0], [0, 1]]) {
    const src = hug;
    hug = new Float32Array(PW * PH);
    for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) {
      let s = 0;
      for (let k = -4; k <= 4; k++) {
        const u = x + dx * k, v = y + dy * k;
        if (u >= 0 && v >= 0 && u < PW && v < PH) s += src[v * PW + u];
      }
      hug[y * PW + x] = s / 9;
    }
  }
  const data = new Uint8Array(PW * PH * 4);
  for (let i = 0; i < PW * PH; i++) data.set([Math.min(255, (top[i] / 1.2) * 255), Math.min(255, hug[i] * 330), 0, 255], i * 4);
  const t = new THREE.DataTexture(data, PW, PH);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

const RAYS = 4;

export class CarShade {
  readonly mesh: THREE.InstancedMesh;
  private sway: THREE.InstancedBufferAttribute[];
  private n = 0;
  private lampU = { value: 0 };

  constructor(model: CarLevel, max: number) {
    const g = new THREE.PlaneGeometry(9.4, 5.8).rotateX(-Math.PI / 2);
    this.sway = Array.from({ length: RAYS }, (_, k) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
      g.setAttribute(`iL${k}`, a);
      return a;
    });
    const each = (f: (k: number) => string) => Array.from({ length: RAYS }, (_, k) => f(k)).join(" ");
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
      uniforms: { uPic: { value: heightPicture(model) }, uLamp: this.lampU },
      vertexShader: `${each((k) => `attribute vec3 iL${k}; flat varying vec3 vL${k};`)} varying vec2 vP;
        void main(){ vP = position.xz; ${each((k) => `vL${k} = iL${k};`)} gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform sampler2D uPic; uniform float uLamp; varying vec2 vP; ${each((k) => `flat varying vec3 vL${k};`)}
        vec2 pic(vec2 p, float lod){ return textureLod(uPic, p / vec2(${X}, ${Z}) + 0.5, lod).rg; }
        float shadowOf(vec3 l){ // walk from the road towards the lamp and see how much of the car is in the way
          float s = 0.0, grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); // hides the steps
          for (int i = 0; i < 11; i++) { float h = 0.04 + (float(i) + grain) * 0.095; s = max(s, smoothstep(h - 0.05, h + 0.12, pic(vP + l.xy * h, h * 3.0).x * 1.2)); }
          return l.z * s; }
        void main(){
          float keep = 1.0 - 0.86 * smoothstep(0.02, 0.85, pic(vP, 0.0).y);
          if (uLamp > 0.5) { ${each((k) => `keep *= 1.0 - shadowOf(vL${k});`)} }
          float a = (1.0 - keep) * smoothstep(4.7, 4.2, abs(vP.x)) * smoothstep(2.9, 2.5, abs(vP.y));
          if (a < 0.004) discard;
          gl_FragColor = vec4(0.0, 0.0, 0.0, a); }`,
    });
    this.mesh = new THREE.InstancedMesh(g, m, max);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  begin(lamps: boolean) { this.n = 0; this.lampU.value = lamps ? 1 : 0; }

  add(pose: CarPose, lamps: Lamps | null) {
    if (this.n >= this.mesh.instanceMatrix.count) return;
    const k = this.n++;
    this.mesh.setMatrixAt(k, M.compose(V.copy(pose.pos).addScaledVector(pose.up, 0.03), pose.q, ONE));
    const hits = lamps?.at(pose.pos, 10) ?? [];
    let all = 0;
    for (const h of hits) all += h.e;
    for (let j = 0; j < RAYS; j++) {
      const h = hits[j];
      if (!h || !lamps) { this.sway[j].setXYZ(k, 0, 0, 0); continue; }
      const d = V.copy(lamps.list[h.lamp].p).sub(pose.pos), up = Math.max(4, d.dot(pose.up));
      // drift of the shadow per metre of height, and this lamp's share of the light
      this.sway[j].setXYZ(k, d.dot(pose.fwd) / up, d.dot(pose.right) / up, Math.min(0.62, (h.e / (all + 1e-6)) * 0.92));
    }
  }

  end() {
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    for (const a of this.sway) a.needsUpdate = true;
  }
}
const M = new THREE.Matrix4(), V = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1);
