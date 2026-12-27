/**
 * Spectators and team crew: small figures drawn once into a sheet whose channels
 * mean shirt, skin and dark (hair, trousers), so every figure can be dressed
 * differently in the shader. Nobody recorded where people sat or stood; they are
 * illustrative.
 */
import * as THREE from "three";
import { rng } from "@/lib/replay/circuit";
import { Builder, worldify, type WorldUniforms } from "./shared";

const CELL = 64, SIT = 160, STAND = 256, N = 16;
const HT = SIT + STAND;

let sheet: THREE.CanvasTexture | null = null;

function peopleSheet() {
  const el = document.createElement("canvas");
  el.width = CELL * N;
  el.height = HT;
  const g = el.getContext("2d")!;
  const rand = rng(99);
  const ink = (ch: 0 | 1 | 2, v: number) => `rgb(${[0, 1, 2].map((k) => (k === ch ? Math.round(v * 255) : 0)).join(",")})`;
  const fill = (ch: 0 | 1 | 2, x: number, w: number, a = 0.95, b = 0.55) => {
    const l = g.createLinearGradient(x, 0, x + w, 0);
    l.addColorStop(0, ink(ch, b));
    l.addColorStop(0.4, ink(ch, a));
    l.addColorStop(1, ink(ch, b * 0.9));
    g.fillStyle = l;
  };
  const limb = (ch: 0 | 1 | 2, pts: number[], w: number, v = 0.8) => {
    g.strokeStyle = ink(ch, v);
    g.lineWidth = w;
    g.lineCap = g.lineJoin = "round";
    g.beginPath();
    for (let i = 0; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.stroke();
  };
  const head = (x: number, y: number, k: number) => {
    limb(1, [x, y + 14, x, y + 22], 9, 0.6);
    fill(1, x - 10, 20, 0.98, 0.7);
    g.beginPath();
    g.ellipse(x, y + 4, 9.2, 12.4, 0, 0, 7);
    g.fill();
    // hair, or a cap in the shirt colour with a peak
    const cap = k % 3 === 0;
    g.fillStyle = cap ? ink(0, 0.95) : ink(2, 0.75);
    g.beginPath();
    g.ellipse(x, y + 0.5, 10.4, 10.6, 0, Math.PI * (cap ? 1.02 : 0.94), Math.PI * (cap ? 1.98 : 2.06));
    g.fill();
    if (cap) g.fillRect(x - 11, y - 1.5, 22, 3.4);
    if (k % 4 === 1) { g.fillStyle = ink(2, 0.22); g.fillRect(x - 7.5, y + 2, 15, 4.2); }
  };
  for (let i = 0; i < N; i++) {
    const x = (i + 0.5) * CELL + (rand() - 0.5) * 3;
    // seated, seen from the front: knees hidden by the row ahead
    g.save();
    g.beginPath();
    g.rect(i * CELL + 1, 0, CELL - 2, SIT);
    g.clip();
    let y = 26 + rand() * 13;
    fill(2, x - 22, 44, 0.75, 0.4);
    g.beginPath();
    g.roundRect(x - 21, y + 82, 42, 70, 10);
    g.fill();
    fill(0, x - 24, 48);
    g.beginPath();
    g.moveTo(x - 9, y + 19);
    g.quadraticCurveTo(x - 24, y + 22, x - 25, y + 40);
    g.lineTo(x - 21, y + 92);
    g.lineTo(x + 21, y + 92);
    g.lineTo(x + 25, y + 40);
    g.quadraticCurveTo(x + 24, y + 22, x + 9, y + 19);
    g.fill();
    if (i % 5 === 2) { limb(0, [x - 20, y + 32, x - 26, y + 14], 10, 0.8); limb(1, [x - 26, y + 14, x - 20, y - 8], 7); limb(0, [x + 20, y + 32, x + 26, y + 14], 10, 0.7); limb(1, [x + 26, y + 14, x + 20, y - 8], 7); }
    else if (i % 5 === 4) { limb(0, [x + 20, y + 34, x + 24, y + 58], 10, 0.7); limb(1, [x + 24, y + 58, x + 8, y + 22], 7); limb(1, [x - 22, y + 62, x - 4, y + 72], 7, 0.7); }
    else { limb(0, [x - 21, y + 36, x - 23, y + 62], 10, 0.66); limb(1, [x - 23, y + 64, x - 6, y + 80], 7, 0.8); limb(0, [x + 21, y + 36, x + 23, y + 62], 10, 0.6); limb(1, [x + 23, y + 64, x + 6, y + 80], 7, 0.75); }
    head(x, y, i);
    g.restore();
    // standing
    g.save();
    g.beginPath();
    g.rect(i * CELL + 1, SIT, CELL - 2, STAND);
    g.clip();
    y = SIT + 38 + rand() * 14;
    const foot = SIT + STAND - 2, hip = y + 98;
    limb(2, [x - 8, hip - 4, x - 10, foot - 6], 15, 0.62);
    limb(2, [x + 8, hip - 4, x + 9 + (i % 3), foot - 6], 15, 0.5);
    limb(2, [x - 10, foot - 3, x - 13, foot - 3], 8, 0.2);
    limb(2, [x + 10, foot - 3, x + 13, foot - 3], 8, 0.2);
    fill(0, x - 22, 44);
    g.beginPath();
    g.moveTo(x - 9, y + 19);
    g.quadraticCurveTo(x - 23, y + 22, x - 23, y + 42);
    g.lineTo(x - 17, hip + 4);
    g.lineTo(x + 17, hip + 4);
    g.lineTo(x + 23, y + 42);
    g.quadraticCurveTo(x + 23, y + 22, x + 9, y + 19);
    g.fill();
    if (i % 4 === 1) { limb(0, [x + 20, y + 32, x + 26, y + 50], 10, 0.7); limb(1, [x + 26, y + 50, x + 12, y + 18], 7); } else limb(0, [x + 20, y + 32, x + 24, y + 62], 10, 0.62), limb(1, [x + 24, y + 64, x + 22, y + 92], 7, 0.7);
    if (i % 4 === 2) { limb(0, [x - 20, y + 32, x - 26, y + 52], 10, 0.8); limb(1, [x - 26, y + 52, x - 6, y + 58], 7); } else limb(0, [x - 20, y + 32, x - 24, y + 62], 10, 0.74), limb(1, [x - 24, y + 64, x - 21, y + 92], 7, 0.8);
    head(x, y, i + 1);
    g.restore();
  }
  const t = new THREE.CanvasTexture(el);
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 4;
  return t;
}
export const people = () => (sheet ??= peopleSheet());
/** The sheet is shared by crowd materials; let go of it with the scene. */
export const dropPeople = () => { sheet?.dispose(); sheet = null; };

/** What the crowd tends to wear, by circuit. Judged by eye from what fans usually bring. */
const WEAR: Record<number, string[]> = {
  7: ["#f07818", "#f07818", "#ec6a10", "#c81e28", "#1d2a4c", "#f2f2ef", "#22252b", "#6d7580", "#dfe3e8", "#15695f", "#3b6fb4", "#d9d2bd"],
  14: ["#f3cf2a", "#f3cf2a", "#2e8f4b", "#f4f3ee", "#c81e28", "#1b1d22", "#2f62ad", "#e9e9e6", "#ee7d1c", "#7c858f", "#f0dc8a", "#26406f"],
  63: ["#f6f5f1", "#f6f5f1", "#eceae2", "#17181b", "#17181b", "#c5202b", "#ee7d1c", "#dcd6c6", "#2a4a80", "#8f8a7e", "#f0f0ee", "#b9b2a2"],
  0: ["#f07818", "#c81e28", "#1d2a4c", "#f2f2ef", "#22252b", "#6d7580", "#dfe3e8", "#15695f", "#3b6fb4", "#d9d2bd", "#f3cf2a", "#e9e9e6"],
};
const shirts = (key: number) => (WEAR[key] ?? WEAR[0]).map((c) => new THREE.Color(c));

const DRESS = /* glsl */ `
  uniform sampler2D uPeople; uniform vec3 uShirts[12];
  float box2(float x, float a, float b){ return step(a, x) * step(x, b); }
  float ph(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  vec3 dress(vec4 t, float h, float top, vec3 shirt){
    float s = fract(h * 91.7);
    vec3 skin = s < 0.55 ? vec3(0.62, 0.38, 0.27) : s < 0.8 ? vec3(0.42, 0.23, 0.15) : vec3(0.16, 0.08, 0.05);
    float d = fract(h * 53.3);
    vec3 dark = top > 0.62 ? mix(vec3(0.02, 0.014, 0.01), vec3(0.22, 0.13, 0.06), step(0.72, d)) : d < 0.5 ? vec3(0.03, 0.04, 0.075) : d < 0.8 ? vec3(0.05) : vec3(0.22, 0.18, 0.12);
    return (shirt * t.r + skin * t.g + dark * t.b) * 1.15; }`;

/** Seated rows: one quad per row, the shader seats a different person every half metre. */
export class Rows {
  private b = new Builder({ aSeed: 1, color: 3 });
  /** `seat` is the colour of the empty chairs */
  add(p: ArrayLike<number>[], n: ArrayLike<number>, u0: number, u1: number, seed: number, seat: number[]) {
    const e = { aSeed: [seed], color: seat };
    const q = this.b.vert(p[0], n, u0 / 0.5, 0, e);
    this.b.vert(p[1], n, u1 / 0.5, 0, e);
    this.b.vert(p[2], n, u1 / 0.5, 1, e);
    this.b.vert(p[3], n, u0 / 0.5, 1, e);
    this.b.quad(q, q + 1, q + 2, q + 3);
  }
  build(key: number, W: WorldUniforms): THREE.Mesh | null {
    if (!this.b.count) return null;
    const mat = worldify(new THREE.MeshStandardMaterial({ roughness: 0.92, side: THREE.DoubleSide, alphaTest: 0.5, vertexColors: true }), W, {
      uniforms: { uPeople: { value: people() }, uShirts: { value: shirts(key) } },
      vertexPars: `attribute float aSeed; varying float vSeed; varying vec2 vUvM;`,
      vertex: `vSeed = aSeed; vUvM = uv;`,
      fragmentPars: `varying float vSeed; varying vec2 vUvM; float pX; ${DRESS}`,
      color: `
        { float cu = vUvM.x, id = floor(cu), h = ph(vec2(id, vSeed * 97.0)), h2 = ph(vec2(id + 17.3, vSeed * 31.0)), h3 = ph(vec2(id * 1.7, vSeed * 13.0 + 3.1));
          float aisle = abs(fract(cu * 0.5 / 13.0) - 0.5) * 13.0;
          if (aisle < 0.75) discard;
          float sway = sin(uTime * (0.8 + h) + h2 * 40.0) * 0.025 * h3;
          pX = clamp(fract(cu) + (h3 - 0.5) * 0.12 + sway * vUvM.y, 0.01, 0.99);
          float vy = vUvM.y + (h - 0.5) * 0.08;
          vec2 k = vec2(1.0 / ${N}.0, ${(SIT / HT).toFixed(5)});
          vec4 t = textureGrad(uPeople, vec2((floor(h2 * ${N}.0) + pX) * k.x, 1.0 - k.y + clamp(vy, 0.004, 0.99) * k.y), dFdx(vUvM) * k, dFdy(vUvM) * k);
          float lod = clamp(fwidth(cu) * 1.4 - 0.35, 0.0, 1.0);
          vec3 c = dress(t, h, vy, uShirts[int(h3 * 11.99)]);
          // when people shrink below a pixel, keep the mix of colours instead of flicker
          float g = texture2D(uNoise, vec2(cu * 0.031, vSeed * 7.0)).g;
          vec3 far = mix(uShirts[int(fract(vSeed * 5.3) * 11.99)], (uShirts[0] + uShirts[3] + uShirts[5] + uShirts[8]) * 0.25, 0.72) * (0.22 + 0.62 * g);
          float a = t.a;
          if (h < 0.14) { // nobody here: the chair shows
            c = diffuseColor.rgb * (0.7 + 0.5 * vUvM.y); a = box2(pX, 0.1, 0.9) * box2(vUvM.y, 0.2, 0.6); }
          diffuseColor = vec4(mix(c, far, lod), mix(a, step(vUvM.y, 0.8), lod)); }`,
      normal: `{ float a = (pX * 2.0 - 1.0) * 0.85; vec3 al = normalize(dFdx(vW) * dFdy(vUvM.y) - dFdy(vW) * dFdx(vUvM.y) + 1e-6); if (dot((viewMatrix * vec4(al, 0.0)).xyz, vec3(1.0, 0.0, 0.0)) < 0.0) al = -al; normal = normalize(normal + (viewMatrix * vec4(al * a, 0.0)).xyz); }`,
    });
    const m = new THREE.Mesh(this.b.build(), mat);
    m.receiveShadow = true;
    m.name = "crowd";
    m.userData.noShadow = true;
    return m;
  }
}

/** Free-standing figures that turn to the camera: marshals, crew, fans on the banks. */
export class Figures {
  private p: number[] = [];
  private k: number[] = [];
  private c: number[] = [];
  /** colour null = dressed as a fan */
  add(x: number, y: number, z: number, seed: number, color: THREE.Color | null = null, size = 1) {
    this.p.push(x, z, -y, size);
    this.k.push(Math.floor(seed * N) % N, seed);
    this.c.push(...(color ? [color.r, color.g, color.b] : [-1, 0, 0]));
  }
  get count() { return this.k.length / 2; }
  each(f: (x: number, y: number, z: number) => void) { for (let i = 0; i < this.p.length; i += 4) f(this.p[i], -this.p[i + 2], this.p[i + 1]); }
  build(key: number, W: WorldUniforms, msaa: boolean): THREE.Group {
    const out = new THREE.Group();
    out.name = "figures";
    if (!this.count) return out;
    const mat = worldify(new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide, alphaToCoverage: msaa }), W, {
      uniforms: { uPeople: { value: people() }, uShirts: { value: shirts(key) } },
      vertexPars: `attribute vec4 iP; attribute vec2 iK; attribute vec3 iC; varying vec2 vUvM; varying vec2 vK; varying vec3 vC, vRt, vFw;`,
      vertex: `
        vK = iK; vC = iC; vUvM = vec2(position.x + 0.5, position.y);
        { vec3 f = vec3(cameraPosition.x - iP.x, 0.0, cameraPosition.z - iP.z); f = normalize(f + vec3(1e-4, 0.0, 0.0)); vFw = f; vRt = vec3(f.z, 0.0, -f.x);
          float s = iP.w * (0.94 + 0.12 * fract(iK.y * 7.7));
          transformed = iP.xyz + vRt * position.x * 0.5 * s + vec3(0.0, position.y * 2.0 * s, 0.0); }`,
      fragmentPars: `varying vec2 vUvM; varying vec2 vK; varying vec3 vC, vRt, vFw; ${DRESS}`,
      color: `
        { vec2 k = vec2(1.0 / ${N}.0, ${(STAND / HT).toFixed(5)});
          vec4 t = texture2D(uPeople, vec2((vK.x + clamp(vUvM.x, 0.02, 0.98)) * k.x, clamp(vUvM.y, 0.004, 0.996) * k.y));
          float a = clamp((t.a - 0.4) / max(fwidth(t.a), 1e-4) + 0.5, 0.0, 1.0); if (a < 0.1) discard;
          vec3 shirt = vC.r < 0.0 ? uShirts[int(fract(vK.y * 31.7) * 11.99)] : vC;
          vec3 c = dress(t, vK.y, vUvM.y, shirt);
          if (vC.r >= 0.0) c = mix(c, shirt * 0.55 * (t.b + t.r), step(vUvM.y, 0.55) * step(0.05, t.b)); // one-piece overalls
          diffuseColor = vec4(c * (0.55 + 0.45 * smoothstep(0.0, 0.5, vUvM.y)), a); }`,
      normal: `normal = normalize((viewMatrix * vec4(vRt * (vUvM.x * 2.0 - 1.0) * 0.9 + vFw * 0.7 + vec3(0.0, 0.35, 0.0), 0.0)).xyz);`,
    });
    // by area, so banks behind the camera are skipped
    const cells = new Map<string, number[]>();
    for (let i = 0; i < this.count; i++) {
      const id = `${Math.floor(this.p[i * 4] / 260)},${Math.floor(this.p[i * 4 + 2] / 260)}`, l = cells.get(id);
      if (l) l.push(i);
      else cells.set(id, [i]);
    }
    for (const ids of cells.values()) {
      const g = new THREE.InstancedBufferGeometry(), box = new THREE.Box3();
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3));
      g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      const pick = (a: number[], n: number) => Float32Array.from(ids.flatMap((i) => a.slice(i * n, i * n + n)));
      g.setAttribute("iP", new THREE.InstancedBufferAttribute(pick(this.p, 4), 4));
      g.setAttribute("iK", new THREE.InstancedBufferAttribute(pick(this.k, 2), 2));
      g.setAttribute("iC", new THREE.InstancedBufferAttribute(pick(this.c, 3), 3));
      g.instanceCount = ids.length;
      for (const i of ids) box.expandByPoint(new THREE.Vector3(this.p[i * 4], this.p[i * 4 + 1], this.p[i * 4 + 2]));
      g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      g.boundingSphere.radius += 3;
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      m.userData.noShadow = true;
      m.name = "figures";
      out.add(m);
    }
    return out;
  }
}
