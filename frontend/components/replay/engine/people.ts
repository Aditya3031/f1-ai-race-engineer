/**
 * Spectators and team crew: small modelled figures baked into a sheet whose channels
 * mean shirt, skin and dark (hair, trousers), so every figure can be dressed
 * differently in the shader. A second sheet says which way each point faces, so they
 * take the same light as everything else. Nobody recorded where people sat or stood;
 * they are illustrative.
 */
import * as THREE from "three";
import { rng } from "@/lib/replay/circuit";
import { Builder, worldify, type WorldUniforms } from "./shared";

/** The sheets hold 16 seated figures above 16 standing ones (scripts/bake_people.py). The first ten of each wear long trousers. */
const N = 16, WIDE = 0.8;

let sheet: { c: THREE.Texture; n: THREE.Texture } | null = null;

export async function loadPeople() {
  const read = async (name: string) => {
    const r = await fetch(`/replay/people/${name}.webp`);
    if (!r.ok) throw new Error(`Crowd sheet ${name} is missing (${r.status})`);
    const t = new THREE.Texture(await createImageBitmap(await r.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none", imageOrientation: "flipY" }));
    t.flipY = false; // already turned over
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  };
  const [c, n] = await Promise.all([read("people_c"), read("people_n")]);
  sheet = { c, n };
}
const people = () => sheet!;
/** The sheets are shared by crowd materials; let go of them with the scene. */
export const dropPeople = () => { sheet?.c.dispose(); sheet?.n.dispose(); sheet = null; };

/** What the crowd tends to wear, by circuit. Judged by eye from what fans usually bring. */
const WEAR: Record<number, string[]> = {
  7: ["#f07818", "#f07818", "#ec6a10", "#c81e28", "#1d2a4c", "#f2f2ef", "#22252b", "#6d7580", "#dfe3e8", "#15695f", "#3b6fb4", "#d9d2bd"],
  14: ["#f3cf2a", "#f3cf2a", "#2e8f4b", "#f4f3ee", "#c81e28", "#1b1d22", "#2f62ad", "#e9e9e6", "#ee7d1c", "#7c858f", "#f0dc8a", "#26406f"],
  63: ["#f6f5f1", "#f6f5f1", "#eceae2", "#17181b", "#17181b", "#c5202b", "#ee7d1c", "#dcd6c6", "#2a4a80", "#8f8a7e", "#f0f0ee", "#b9b2a2"],
  0: ["#f07818", "#c81e28", "#1d2a4c", "#f2f2ef", "#22252b", "#6d7580", "#dfe3e8", "#15695f", "#3b6fb4", "#d9d2bd", "#f3cf2a", "#e9e9e6"],
};
const shirts = (key: number) => (WEAR[key] ?? WEAR[0]).map((c) => new THREE.Color(c));

const DRESS = /* glsl */ `
  uniform sampler2D uPeople, uFacing; uniform vec3 uShirts[12];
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
      uniforms: { uPeople: { value: people().c }, uFacing: { value: people().n }, uShirts: { value: shirts(key) } },
      vertexPars: `attribute float aSeed; varying float vSeed; varying vec2 vUvM;`,
      vertex: `vSeed = aSeed; vUvM = uv;`,
      fragmentPars: `varying float vSeed; varying vec2 vUvM; float pX, pLod; vec2 pUv; vec4 pD; ${DRESS}`,
      color: `
        { float cu = vUvM.x, id = floor(cu), h = ph(vec2(id, vSeed * 97.0)), h2 = ph(vec2(id + 17.3, vSeed * 31.0)), h3 = ph(vec2(id * 1.7, vSeed * 13.0 + 3.1));
          float aisle = abs(fract(cu * 0.5 / 13.0) - 0.5) * 13.0;
          if (aisle < 0.75) discard;
          float sway = sin(uTime * (0.8 + h) + h2 * 40.0) * 0.025 * h3;
          pX = clamp(fract(cu) + (h3 - 0.5) * 0.12 + sway * vUvM.y, 0.01, 0.99);
          float vy = vUvM.y + (h - 0.5) * 0.08;
          vec2 k = vec2(1.0 / ${N}.0, 0.5);
          pUv = vec2((floor(h2 * ${N}.0) + pX) * k.x, 0.5 + clamp(vy, 0.004, 0.99) * k.y); pD = vec4(dFdx(vUvM) * k, dFdy(vUvM) * k);
          vec4 t = textureGrad(uPeople, pUv, pD.xy, pD.zw);
          float lod = pLod = clamp(fwidth(cu) * 1.4 - 0.35, 0.0, 1.0);
          vec3 c = dress(t, h, vy, uShirts[int(h3 * 11.99)]);
          // when people shrink below a pixel, keep the mix of colours instead of flicker
          float g = texture2D(uNoise, vec2(cu * 0.031, vSeed * 7.0)).g;
          vec3 far = mix(uShirts[int(fract(vSeed * 5.3) * 11.99)], (uShirts[0] + uShirts[3] + uShirts[5] + uShirts[8]) * 0.25, 0.72) * (0.22 + 0.62 * g);
          float a = t.a;
          if (h < 0.14) { // nobody here: the chair shows
            c = diffuseColor.rgb * (0.7 + 0.5 * vUvM.y); a = box2(pX, 0.1, 0.9) * box2(vUvM.y, 0.2, 0.6); }
          diffuseColor = vec4(mix(c, far, lod), mix(a, step(vUvM.y, 0.8), lod)); }`,
      normal: `{ vec3 al = normalize(dFdx(vW) * dFdy(vUvM.y) - dFdy(vW) * dFdx(vUvM.y) + 1e-6); vec3 e = (viewMatrix * vec4(al, 0.0)).xyz; if (e.x < 0.0) e = -e;
        vec3 k = textureGrad(uFacing, pUv, pD.xy, pD.zw).xyz * 2.0 - 1.0, up = cross(normal, e);
        normal = normalize(mix(e * k.x + up * k.y + normal * max(k.z, 0.15), normal, pLod)); }`,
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
    this.k.push(Math.floor(seed * (color ? 10 : N)) % N, seed); // crews wear full overalls
    this.c.push(...(color ? [color.r, color.g, color.b] : [-1, 0, 0]));
  }
  get count() { return this.k.length / 2; }
  each(f: (x: number, y: number, z: number) => void) { for (let i = 0; i < this.p.length; i += 4) f(this.p[i], -this.p[i + 2], this.p[i + 1]); }
  build(key: number, W: WorldUniforms, msaa: boolean): THREE.Group {
    const out = new THREE.Group();
    out.name = "figures";
    if (!this.count) return out;
    const mat = worldify(new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide, alphaToCoverage: msaa }), W, {
      uniforms: { uPeople: { value: people().c }, uFacing: { value: people().n }, uShirts: { value: shirts(key) } },
      vertexPars: `attribute vec4 iP; attribute vec2 iK; attribute vec3 iC; varying vec2 vUvM; varying vec2 vK; varying vec3 vC, vRt, vFw;`,
      vertex: `
        vK = iK; vC = iC; vUvM = vec2(position.x + 0.5, position.y);
        { vec3 f = vec3(cameraPosition.x - iP.x, 0.0, cameraPosition.z - iP.z); f = normalize(f + vec3(1e-4, 0.0, 0.0)); vFw = f; vRt = vec3(f.z, 0.0, -f.x);
          float s = iP.w * (0.94 + 0.12 * fract(iK.y * 7.7));
          transformed = iP.xyz + vRt * position.x * ${WIDE} * s + vec3(0.0, position.y * 2.0 * s, 0.0); }`,
      fragmentPars: `varying vec2 vUvM; varying vec2 vK; varying vec3 vC, vRt, vFw; vec2 fUv; float fSide; ${DRESS}`,
      color: `
        { fSide = fract(vK.y * 13.7) < 0.5 ? 1.0 : -1.0; // half of them are mirrored
          fUv = vec2((vK.x + 0.5 + fSide * (clamp(vUvM.x, 0.02, 0.98) - 0.5)) / ${N}.0, clamp(vUvM.y, 0.004, 0.996) * 0.5);
          vec4 t = texture2D(uPeople, fUv);
          float a = clamp((t.a - 0.4) / max(fwidth(t.a), 1e-4) + 0.5, 0.0, 1.0); if (a < 0.1) discard;
          vec3 shirt = vC.r < 0.0 ? uShirts[int(fract(vK.y * 31.7) * 11.99)] : vC;
          vec3 c = dress(t, vK.y, vUvM.y, shirt);
          if (vC.r >= 0.0) c = mix(c, shirt * 0.55 * (t.b + t.r), step(vUvM.y, 0.55) * step(0.05, t.b)); // one-piece overalls
          diffuseColor = vec4(c * (0.7 + 0.3 * smoothstep(0.0, 0.35, vUvM.y)), a); }`,
      normal: `{ vec3 k = texture2D(uFacing, fUv).xyz * 2.0 - 1.0; normal = normalize((viewMatrix * vec4(vRt * k.x * fSide + vec3(0.0, k.y, 0.0) + vFw * max(k.z, 0.1), 0.0)).xyz); }`,
    });
    // the same outline laid on the ground, away from the sun
    const shade = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, side: THREE.DoubleSide,
      uniforms: { uPeople: { value: people().c }, uSunDir: W.uSunDir, uSunK: W.uSunK },
      vertexShader: `attribute vec4 iP; attribute vec2 iK; uniform vec3 uSunDir; varying vec2 vU; varying float vF;
        void main(){ vec2 a = normalize(uSunDir.xz + vec2(1e-4, 0.0)), r = vec2(a.y, -a.x); float s = iP.w * (0.94 + 0.12 * fract(iK.y * 7.7)), len = min(length(uSunDir.xz) / max(uSunDir.y, 0.05), 3.2);
          vU = vec2((iK.x + 0.5 + position.x * 0.96) / ${N}.0, position.y * 0.498); vF = 1.0 - 0.6 * position.y;
          vec3 p = iP.xyz + vec3(r.x, 0.0, r.y) * position.x * ${WIDE} * s - vec3(a.x, 0.0, a.y) * (position.y * 2.0 * s * len - 0.05); p.y += 0.07;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: `uniform sampler2D uPeople; uniform float uSunK; varying vec2 vU; varying float vF; void main(){ float a = texture2D(uPeople, vU, 1.0).a * uSunK * 0.62 * vF; if (a < 0.02) discard; gl_FragColor = vec4(0.0, 0.0, 0.0, a); }`,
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
      const d = new THREE.Mesh(g, shade);
      d.userData.noShadow = true;
      d.renderOrder = 4;
      out.add(m, d);
    }
    return out;
  }
}
