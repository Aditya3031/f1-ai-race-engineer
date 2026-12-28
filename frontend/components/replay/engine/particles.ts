/**
 * Soft clouds (spray, smoke, dust) and glowing streaks (sparks). They live in
 * race time, so a pause freezes them in the air.
 */
import * as THREE from "three";
import { rng, smoothstep } from "@/lib/replay/circuit";
import type { WorldUniforms } from "./shared";

/** What a kind of cloud is made of. Sizes in metres, times in seconds. */
export interface Recipe {
  span: number;
  from: number;
  to: number;
  alpha: number;
  /** how fast it takes on the speed of the air around it, 1/s */
  drag: number;
  /** m/s²: spray settles, smoke rises */
  lift: number;
  /** how far a fresh puff is drawn out along its path */
  stretch: number;
  colour: [number, number, number];
}

/** Four wisps. R: how dense, G: how brightly the upper side is lit. */
function puffSheet(): THREE.DataTexture {
  const T = 128, S = T * 2, data = new Uint8Array(S * S * 4), rand = rng(41), cells = Float32Array.from({ length: 4096 }, () => rand());
  const at = (i: number, j: number) => cells[((j & 63) << 6) | (i & 63)];
  const noise = (x: number, y: number) => {
    const i = Math.floor(x), j = Math.floor(y), a = smoothstep(0, 1, x - i), b = smoothstep(0, 1, y - j);
    return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
  };
  const fbm = (x: number, y: number) => noise(x, y) * 0.48 + noise(x * 2.1 + 7, y * 2.1) * 0.27 + noise(x * 4.3, y * 4.3 + 3) * 0.16 + noise(x * 8.9 + 5, y * 8.9) * 0.09;
  const dense = (k: number, x: number, y: number) => {
    const o = 9 + k * 11.3, wx = fbm(x * 1.5 + o, y * 1.5 + 22) - 0.5, wy = fbm(x * 1.5 + 35, y * 1.5 + o) - 0.5;
    const n = fbm(x * 2.2 + wx * 2.4 + o, y * 2.2 + wy * 2.4 + 40);
    return smoothstep(1.02, 0.05, Math.hypot(x + wx * 0.7, y + wy * 0.7)) * Math.min(1, 0.2 + n * 1.35) * smoothstep(1, 0.72, Math.hypot(x, y));
  };
  for (let k = 0; k < 4; k++) for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const u = (x + 0.5) / 64 - 1, v = (y + 0.5) / 64 - 1, d = dense(k, u, v), i = ((y + (k >> 1) * T) * S + x + (k & 1) * T) * 4;
    data[i] = d * 255;
    data[i + 1] = Math.min(255, Math.max(0, (0.5 + (d - dense(k, u, v + 0.2)) * 1.1) * 255));
    data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, S, S);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

const dynamic = (n: number, size: number) => new THREE.InstancedBufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;

export const TAILS = 4;

/** For things drawn after the scene: is something solid in front of this pixel? */
export const BEHIND = /* glsl */ `uniform sampler2D uSolid; uniform vec4 uSolidK;
  bool behind(){ float d = texture2D(uSolid, gl_FragCoord.xy * uSolidK.zw).r; return uSolidK.x * uSolidK.y / (uSolidK.y - d * (uSolidK.y - uSolidK.x)) < 1.0 / gl_FragCoord.w - 0.03; }`;

export class Puffs {
  readonly mesh: THREE.InstancedMesh;
  /** light of the sky, light of the sun or floodlights, and the nearest cars' rain lamps (position, strength) */
  readonly light = { uAir: { value: new THREE.Color() }, uBeam: { value: new THREE.Color() }, uTail: { value: Array.from({ length: TAILS }, () => new THREE.Vector4()) } };
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array; // age, span, ground height, seed
  private look: Float32Array; // from, to, alpha, stretch
  private col: Float32Array;
  private push: Float32Array; // drag, lift
  private a: THREE.InstancedBufferAttribute[];
  private next = 0;

  constructor(private n: number, W: WorldUniforms) {
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n * 4);
    this.look = new Float32Array(n * 4);
    this.col = new Float32Array(n * 3);
    this.push = new Float32Array(n * 2);
    const g = new THREE.PlaneGeometry(2, 2);
    this.a = [dynamic(n, 4), dynamic(n, 4), dynamic(n, 4), dynamic(n, 2)];
    ["iP", "iC", "iV", "iS"].forEach((k, i) => g.setAttribute(k, this.a[i]));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, toneMapped: false,
      uniforms: { uSheet: { value: puffSheet() }, uFlood: W.uFlood, uFloodMap: W.uFloodMap, uClassRect: W.uClassRect, uSunDir: W.uSunDir, ...this.light },
      vertexShader: /* glsl */ `
        attribute vec4 iP, iC, iV; attribute vec2 iS;
        uniform vec3 uAir, uBeam, uSunDir; uniform float uFlood; uniform sampler2D uFloodMap; uniform vec4 uClassRect, uTail[${TAILS}];
        varying vec2 vQ, vT; varying vec4 vC; varying float vUp, vH;
        void main(){
          vec4 c = viewMatrix * vec4(iP.xyz, 1.0);
          float near = smoothstep(1.4, 7.5, -c.z) * smoothstep(0.35, 1.5, -c.z / iP.w);
          if (iC.a * near < 0.002) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          // drawn out along its path, but never turned upside down, so it stays lit from above
          vec3 v = (viewMatrix * vec4(iV.xyz, 0.0)).xyz; float speed = length(iV.xyz) + 0.01, seen = length(v.xy) / speed;
          vec2 a = v.xy / (length(v.xy) + 0.001) * (v.x < 0.0 ? -1.0 : 1.0);
          a = normalize(mix(vec2(1.0, 0.0), a, smoothstep(0.08, 0.4, seen)) + vec2(1e-4, 0.0));
          vec2 o = (a * position.x * (1.0 + iV.w * seen) + vec2(-a.y, a.x) * position.y) * iP.w;
          c.xy += o;
          float tile = floor(iS.x * 4.0);
          vQ = position.xy;
          vT = (vec2(mod(tile, 2.0), floor(tile * 0.5)) + vec2(fract(iS.x * 37.0) < 0.5 ? position.x : -position.x, position.y) * 0.5 + 0.5) * 0.5;
          vec3 east = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vH = (iP.y + east.y * o.x + up.y * o.y - iS.y) / max(0.3, iP.w * 0.35);
          vUp = position.y * up.y;
          // light: sky all round, plus the sun shining through it or the floodlights above it
          vec3 look = normalize(iP.xyz - cameraPosition);
          float flood = uFlood > 0.5 ? 0.8 * texture2D(uFloodMap, (iP.xz - uClassRect.xy) * uClassRect.zw).z : 0.3 + 0.9 * pow(max(dot(look, uSunDir), 0.0), 5.0);
          vec3 light = uAir + uBeam * flood;
          for (int i = 0; i < ${TAILS}; i++) { vec3 d = iP.xyz - uTail[i].xyz; light += vec3(1.0, 0.018, 0.012) * uTail[i].w / (0.35 + dot(d, d)); }
          vC = vec4(iC.rgb * light, iC.a * near);
          gl_Position = projectionMatrix * c;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uSheet; varying vec2 vQ, vT; varying vec4 vC; varying float vUp, vH;
        void main(){
          vec2 s = texture2D(uSheet, vT).rg;
          float a = vC.a * s.r * smoothstep(0.0, 1.0, vH);
          if (a < 0.002 || dot(vQ, vQ) > 1.0) discard;
          gl_FragColor = vec4(vC.rgb * (0.55 + 0.75 * s.g + 0.2 * vUp), a);
        }`,
    });
    this.mesh = new THREE.InstancedMesh(g, m, n);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.count = 0;
    this.mesh.name = "puffs";
  }

  /** `r1`, `r2` are random numbers; `k` scales the density, `big` the size. */
  emit(p: THREE.Vector3, v: THREE.Vector3, ground: number, r: Recipe, k: number, big: number, r1: number, r2: number) {
    const i = this.next;
    this.next = (i + 1) % this.n;
    this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
    this.vel[i * 3] = v.x; this.vel[i * 3 + 1] = v.y; this.vel[i * 3 + 2] = v.z;
    this.life[i * 4] = 0; this.life[i * 4 + 1] = r.span * (0.65 + 0.7 * r1); this.life[i * 4 + 2] = ground; this.life[i * 4 + 3] = r2;
    this.look[i * 4] = r.from * big; this.look[i * 4 + 1] = r.to * big * (0.75 + 0.5 * r2); this.look[i * 4 + 2] = r.alpha * k; this.look[i * 4 + 3] = r.stretch;
    this.col.set(r.colour, i * 3);
    this.push[i * 2] = r.drag; this.push[i * 2 + 1] = r.lift;
  }

  clear() { this.life.fill(0); }

  step(dt: number, wind: THREE.Vector3) {
    let k = 0;
    const [P, C, V, S] = this.a.map((x) => x.array as Float32Array), { pos, vel, life, look, col, push } = this;
    for (let i = 0; i < this.n; i++) {
      const span = life[i * 4 + 1];
      if (!span) continue;
      const age = (life[i * 4] += dt);
      // time can run backwards: then smoke draws together again and is gone
      if (age >= span || age < 0) { life[i * 4 + 1] = 0; continue; }
      const f = dt < 0 ? 1 : Math.exp(-push[i * 2] * dt), x = i * 3, u = age / span;
      vel[x] = wind.x + (vel[x] - wind.x) * f;
      vel[x + 1] = vel[x + 1] * f + push[i * 2 + 1] * Math.max(0, dt);
      vel[x + 2] = wind.z + (vel[x + 2] - wind.z) * f;
      for (let j = 0; j < 3; j++) { pos[x + j] += vel[x + j] * dt; P[k * 4 + j] = pos[x + j]; V[k * 4 + j] = vel[x + j]; C[k * 4 + j] = col[x + j]; }
      P[k * 4 + 3] = (look[i * 4] + (look[i * 4 + 1] - look[i * 4]) * Math.sqrt(u)) * 0.5;
      C[k * 4 + 3] = look[i * 4 + 2] * Math.pow(1 - u, 1.5) * Math.min(1, u * 14);
      V[k * 4 + 3] = look[i * 4 + 3] * (1 - u);
      S[k * 2] = life[i * 4 + 3];
      S[k * 2 + 1] = life[i * 4 + 2];
      k++;
    }
    this.mesh.count = k;
    this.mesh.visible = k > 0;
    if (k) for (const a of this.a) a.needsUpdate = true;
  }
}

/** Sparks: short bright lines as long as a shutter leaves them, cooling from white to red. */
export class Streaks {
  readonly mesh: THREE.InstancedMesh;
  /** camera velocity, and how wide one pixel is a metre away */
  readonly view = { uCamV: { value: new THREE.Vector3() }, uPix: { value: 0.001 } };
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array; // age, span, ground, glow (0 = spark, 1 = its light on the road)
  private a: THREE.InstancedBufferAttribute[];
  private next = 0;

  constructor(private n: number, W: WorldUniforms) {
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n * 4);
    const g = new THREE.PlaneGeometry(2, 2);
    this.a = [dynamic(n, 4), dynamic(n, 3), dynamic(n, 3)];
    ["iP", "iV", "iC"].forEach((k, i) => g.setAttribute(k, this.a[i]));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false, blending: THREE.AdditiveBlending, uniforms: { ...this.view, uSolid: W.uSolid, uSolidK: W.uSolidK },
      vertexShader: /* glsl */ `
        attribute vec4 iP; attribute vec3 iV, iC; uniform vec3 uCamV; uniform float uPix; varying vec2 vQ; varying vec3 vC;
        void main(){
          vQ = position.xy;
          vec4 c = viewMatrix * vec4(iP.xyz, 1.0);
          vec2 d = (viewMatrix * vec4(iV - uCamV, 0.0)).xy * 0.0085; float l = length(d);
          vec2 a = l > 1e-4 ? d / l : vec2(1.0, 0.0);
          // never thinner than a pixel: a distant spark gets fainter instead of flickering
          float w = max(iP.w, uPix * -c.z * 0.9);
          vC = iC * max(0.2, iP.w / w) * smoothstep(0.4, 2.0, -c.z);
          c.xy += a * position.y * (l + w) + vec2(a.y, -a.x) * position.x * w;
          gl_Position = projectionMatrix * c;
        }`,
      fragmentShader: /* glsl */ `${BEHIND} varying vec2 vQ; varying vec3 vC; void main(){ if (behind()) discard; float a = (1.0 - abs(vQ.x)) * (1.0 - vQ.y * vQ.y); gl_FragColor = vec4(vC * a * a, 1.0); }`,
    });
    this.mesh = new THREE.InstancedMesh(g, m, n);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.count = 0;
    this.mesh.name = "sparks";
  }

  emit(p: THREE.Vector3, v: THREE.Vector3, ground: number, span: number, glow = 0) {
    const i = this.next;
    this.next = (i + 1) % this.n;
    this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
    this.vel[i * 3] = v.x; this.vel[i * 3 + 1] = v.y; this.vel[i * 3 + 2] = v.z;
    this.life[i * 4] = 0; this.life[i * 4 + 1] = span; this.life[i * 4 + 2] = ground; this.life[i * 4 + 3] = glow;
  }

  clear() { this.life.fill(0); }

  step(dt: number) {
    let k = 0;
    const [P, V, C] = this.a.map((x) => x.array as Float32Array), { pos, vel, life } = this, f = Math.exp(-1.3 * dt);
    for (let i = 0; i < this.n; i++) {
      const span = life[i * 4 + 1];
      if (!span) continue;
      const age = (life[i * 4] += dt);
      if (age >= span || age < 0) { life[i * 4 + 1] = 0; continue; }
      const x = i * 3, u = age / span, glow = life[i * 4 + 3];
      if (!glow) vel[x + 1] -= 9.81 * dt;
      for (let j = 0; j < 3; j++) { vel[x + j] *= f; pos[x + j] += vel[x + j] * dt; }
      // they skip along the road
      if (pos[x + 1] < life[i * 4 + 2]) { pos[x + 1] = life[i * 4 + 2]; vel[x + 1] = Math.abs(vel[x + 1]) * 0.42; }
      for (let j = 0; j < 3; j++) { P[k * 4 + j] = pos[x + j]; V[k * 3 + j] = vel[x + j]; }
      P[k * 4 + 3] = glow ? 1.1 : 0.013;
      const e = (1 - u) * (1 - u), p = glow ? 0.32 * e : 46 * e;
      C[k * 3] = p; C[k * 3 + 1] = p * (glow ? 0.42 : 0.2 + 0.42 * (1 - u)); C[k * 3 + 2] = p * (glow ? 0.12 : 0.03 + 0.24 * (1 - u) ** 3);
      k++;
    }
    this.mesh.count = k;
    this.mesh.visible = k > 0;
    if (k) for (const a of this.a) a.needsUpdate = true;
  }
}
