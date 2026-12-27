/**
 * Building kit for everything man-made beside the road. Parts are merged into a
 * few meshes by area; one material draws every finish (concrete, sheet metal,
 * open steel, glazing, lamps, fabric) from metre-based coordinates.
 */
import * as THREE from "three";
import { Builder, worldify, type WorldUniforms } from "./shared";

export const FIN = { paint: 0, concrete: 1, sheet: 2, frame: 3, glass: 4, lamp: 5, terrace: 6, fabric: 7, block: 8, room: 9, tyres: 10, screen: 11, apron: 12 } as const;

export type P3 = [number, number, number];
/** along, up, out: metres in a structure's own frame, to scene coordinates */
export type Frame = (u: number, h: number, d: number) => P3;

/** Frame at circuit point (x, y) and height z; `a` runs along, `n` points out. */
export const frame = (x: number, y: number, z: number, a: [number, number], n: [number, number]): Frame => (u, h, d) => [x + a[0] * u + n[0] * d, z + h, -(y + a[1] * u + n[1] * d)];

export class Works extends Builder {
  private c: number[] = [1, 1, 1];
  private m: number[] = [0, 0.7, 0, 0];
  constructor() { super({ color: 3, aMat: 4 }); }

  /** Set the finish for the parts that follow. */
  use(color: string | number[], finish: number = FIN.paint, rough = 0.6, metal = 0, glow = 0) {
    this.c = typeof color === "string" ? new THREE.Color(color).toArray() : color;
    this.m = [finish, rough, metal, glow];
    return this;
  }

  put(p: ArrayLike<number>, n: ArrayLike<number>, u: number, v: number) { return this.vert(p, n, u, v, { color: this.c, aMat: this.m }); }

  /** Corners counter-clockwise seen from the front. uv defaults to metres. */
  face(a: P3, b: P3, c: P3, d: P3, uv?: [number, number, number, number]) {
    const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], f = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    for (let k = 0; k < 3; k++) n[k] /= l;
    const [u0, v0, u1, v1] = uv ?? [0, 0, Math.hypot(e[0], e[1], e[2]), Math.hypot(f[0], f[1], f[2])];
    const q = this.put(a, n, u0, v0);
    this.put(b, n, u1, v0);
    this.put(c, n, u1, v1);
    this.put(d, n, u0, v1);
    this.quad(q, q + 1, q + 2, q + 3);
  }

  /** Box from its centre and three half-edge vectors. */
  slab(o: P3, X: P3, Y: P3, Z: P3) {
    const k = X[0] * (Y[1] * Z[2] - Y[2] * Z[1]) - X[1] * (Y[0] * Z[2] - Y[2] * Z[0]) + X[2] * (Y[0] * Z[1] - Y[1] * Z[0]) < 0 ? -1 : 1;
    const p = (x: number, y: number, z: number): P3 => [0, 1, 2].map((i) => o[i] + X[i] * x + Y[i] * y + Z[i] * z * k) as P3;
    this.face(p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1));
    this.face(p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1));
    this.face(p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1));
    this.face(p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1));
    this.face(p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1));
    this.face(p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1));
  }

  /** Box in a frame: centre (u, h, d), full sizes. */
  box(f: Frame, u: number, h: number, d: number, su: number, sh: number, sd: number) {
    const o = f(u, h, d), e = (a: P3): P3 => [a[0] - o[0], a[1] - o[1], a[2] - o[2]];
    this.slab(o, e(f(u + su / 2, h, d)), e(f(u, h + sh / 2, d)), e(f(u, h, d + sd / 2)));
  }

  /** Square bar between two points. */
  bar(a: P3, b: P3, w: number, h = w) {
    const t = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), L = t.length() || 1;
    t.divideScalar(L);
    const s = new THREE.Vector3().crossVectors(t, Math.abs(t.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize();
    const v = new THREE.Vector3().crossVectors(s, t);
    this.slab([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], t.multiplyScalar(L / 2).toArray() as P3, v.multiplyScalar(h / 2).toArray() as P3, s.multiplyScalar(w / 2).toArray() as P3);
  }

  /** Round tube between two points. */
  tube(a: P3, b: P3, r: number, sides = 6, r2 = r) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), t = B.clone().sub(A).normalize();
    const s = new THREE.Vector3().crossVectors(t, Math.abs(t.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize(), v = new THREE.Vector3().crossVectors(t, s);
    const L = A.distanceTo(B), base = this.count;
    for (let i = 0; i <= sides; i++) {
      const th = (i / sides) * Math.PI * 2, n = s.clone().multiplyScalar(Math.cos(th)).addScaledVector(v, Math.sin(th));
      this.put(A.clone().addScaledVector(n, r).toArray(), n.toArray(), (i / sides) * 6.28 * r, 0);
      this.put(B.clone().addScaledVector(n, r2).toArray(), n.toArray(), (i / sides) * 6.28 * r, L);
      if (i < sides) this.quad(base + i * 2, base + i * 2 + 2, base + i * 2 + 3, base + i * 2 + 1);
    }
  }

  /** Smooth sheet through a grid of points; uv counts metres along both ways. */
  sheet(rows: P3[][], flip = false) {
    const base = this.count, nu = rows[0].length;
    const at = (i: number, j: number) => rows[Math.min(rows.length - 1, Math.max(0, i))][Math.min(nu - 1, Math.max(0, j))];
    let v = 0;
    rows.forEach((r, i) => {
      if (i) v += Math.hypot(r[0][0] - rows[i - 1][0][0], r[0][1] - rows[i - 1][0][1], r[0][2] - rows[i - 1][0][2]);
      let u = 0;
      r.forEach((p, j) => {
        if (j) u += Math.hypot(p[0] - r[j - 1][0], p[1] - r[j - 1][1], p[2] - r[j - 1][2]);
        const a = at(i, j - 1), b = at(i, j + 1), c = at(i - 1, j), d = at(i + 1, j);
        const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], f = [d[0] - c[0], d[1] - c[1], d[2] - c[2]];
        const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], l = (Math.hypot(n[0], n[1], n[2]) || 1) * (flip ? -1 : 1);
        this.put(p, [n[0] / l, n[1] / l, n[2] / l], u, v);
      });
    });
    for (let i = 0; i + 1 < rows.length; i++) for (let j = 0; j + 1 < nu; j++) {
      const q = base + i * nu + j;
      if (flip) this.quad(q, q + nu, q + nu + 1, q + 1);
      else this.quad(q, q + 1, q + nu + 1, q + nu);
    }
  }
}

/** Splits structures by area so whatever is out of view costs nothing. */
export class Yard {
  private cells = new Map<string, Works>();
  at(x: number, y: number): Works {
    const key = `${Math.floor(x / 320)},${Math.floor(y / 320)}`;
    let w = this.cells.get(key);
    if (!w) this.cells.set(key, (w = new Works()));
    return w;
  }
  build(mat: THREE.Material, name: string): THREE.Group {
    const g = new THREE.Group();
    g.name = name;
    for (const w of this.cells.values()) {
      if (!w.count) continue;
      const m = new THREE.Mesh(w.build(), mat);
      m.receiveShadow = true;
      m.name = name;
      g.add(m);
    }
    this.cells.clear();
    return g;
  }
}

export const WORKS_PARS = /* glsl */ `
  float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  /** soft-edged window between a and b that fades to its average when tiny */
  float box1(float x, float a, float b, float w){ w = min(w, 0.45); float i = smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); return mix(i, b - a, smoothstep(0.25, 0.45, w)); }`;

export function worksMaterial(W: WorldUniforms, night: { value: number }) {
  return worldify(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide }), W, {
    uniforms: { uNight: night },
    vertexPars: `attribute vec4 aMat; varying vec4 vMat; varying vec2 vUvM;`,
    vertex: `vMat = aMat; vUvM = uv;`,
    fragmentPars: `varying vec4 vMat; varying vec2 vUvM; uniform float uNight; float mRough, mMetal, mBump; vec3 mGlow; ${WORKS_PARS}`,
    color: `
      mGlow = vec3(0.0); mRough = vMat.y; mMetal = vMat.z; mBump = 0.0;
      { float k = floor(vMat.x + 0.5); vec2 u = vUvM; vec3 col = diffuseColor.rgb;
        vec4 n = texture2D(uNoise, u * 0.061 + floor(vW.xz * 0.02) * 0.37);
        if (k < 0.5) col *= 0.9 + 0.2 * n.g;
        else if (k < 1.5) {
          float run = texture2D(uNoise, vec2(u.x * 0.31, u.y * 0.021)).g;
          col *= grain(4, u * 0.4) * (0.74 + 0.42 * n.g) * (1.0 - 0.35 * smoothstep(0.52, 0.85, run));
          col *= 1.0 - 0.5 * (1.0 - smoothstep(0.0, 0.004 + fwidth(u.x) * 0.25, abs(fract(u.x / 4.0) - 0.5) * 0.25));
        } else if (k < 2.5) {
          float f = u.x / 0.28, lod = clamp(fwidth(f) * 1.6, 0.0, 1.0);
          col *= (0.88 + 0.2 * n.g) * (1.0 + 0.12 * sin(f * 6.2832) * (1.0 - lod)) * (1.0 - 0.14 * step(0.985, fract(u.y / 3.0)));
          mBump = cos(f * 6.2832) * 0.55 * (1.0 - lod);
        } else if (k < 3.5) {
          vec2 c = vec2(u.x / 6.0, u.y / 3.2), f = fract(c), w = fwidth(c) + 0.004;
          float post = 1.0 - smoothstep(0.026, 0.026 + w.x, min(f.x, 1.0 - f.x));
          float beam = 1.0 - smoothstep(0.036, 0.036 + w.y, min(f.y, 1.0 - f.y));
          float side = mod(floor(c.x) + floor(c.y), 2.0) < 0.5 ? f.x : 1.0 - f.x;
          float diag = (1.0 - smoothstep(0.018, 0.018 + w.y, abs(f.y - side) * 0.7)) * step(0.5, h21(floor(c)));
          col = mix(vec3(0.012, 0.013, 0.015), col, clamp(max(post, max(beam, diag)), 0.0, 1.0));
        } else if (k < 4.5) {
          vec2 g = vec2(u.x / 1.7, u.y / 3.4), f = fract(g), id = floor(vec2(u.x / 5.1, g.y));
          float win = box1(f.x, 0.035, 0.965, fwidth(g.x)) * box1(f.y, 0.06, 0.9, fwidth(g.y));
          float r = h21(id + floor(vW.xz * 0.01));
          // blinds and people-height clutter behind the glass
          vec3 inner = mix(vec3(0.018, 0.022, 0.026), vec3(0.10, 0.095, 0.085), step(0.62, r) * step(0.45, f.y));
          col = mix(col, inner, win);
          mRough = mix(mRough, 0.045, win); mMetal = 0.0;
          mGlow += win * uNight * vec3(1.0, 0.84, 0.62) * (0.10 + 0.85 * step(0.4, r) * (0.35 + 0.65 * smoothstep(0.0, 0.9, f.y))) * 0.9;
        } else if (k < 5.5) { mGlow = col * vMat.w; col *= 0.3; }
        else if (k < 6.5) {
          // stepped seating: yellow edge on each step, bare aisles between blocks
          col *= grain(4, u * 0.5) * (0.78 + 0.36 * n.g);
          float aisle = 1.0 - smoothstep(0.6, 0.7, abs(fract(u.x / 13.0) - 0.5) * 13.0);
          col = mix(col, vec3(0.55, 0.43, 0.05), aisle * (1.0 - smoothstep(0.05, 0.07, u.y)) * (1.0 - clamp(fwidth(u.y) * 4.0, 0.0, 0.8)));
          col *= mix(0.62, 1.15, aisle);
        } else if (k < 7.5) {
          col *= 0.93 + 0.12 * n.g; col *= 1.0 - 0.10 * smoothstep(0.97, 1.0, abs(fract(u.x / 4.0) * 2.0 - 1.0));
          mGlow = col * (0.05 + 0.24 * uNight);
        } else if (k < 8.5) {
          // energy-absorbing blocks strapped together
          float f = fract(u.x / 1.5), w = fwidth(u.x / 1.5);
          float joint = 1.0 - smoothstep(0.012, 0.012 + w, min(f, 1.0 - f));
          float strap = box1(fract(u.y / 0.6), 0.42, 0.52, fwidth(u.y / 0.6));
          col *= 0.86 + 0.24 * n.g; col = mix(col, vec3(0.02), max(joint * 0.85, strap * 0.55));
          col *= 1.0 - 0.45 * smoothstep(0.35, 0.0, u.y) * n.r * 1.7;
        } else if (k < 9.5) {
          // inside a lit garage: its own lamps, dimmer towards the floor and the back
          col *= 0.92 + 0.14 * n.g; mGlow = col * vMat.w * vec3(0.94, 0.98, 1.0);
        } else if (k > 11.5) {
          // concrete apron, darker where cars are turned and worked on
          col *= grain(4, vW.xz * 0.35) * (0.72 + 0.44 * n.g) * (1.0 - 0.3 * texture2D(uNoise, vW.xz * 0.043).r);
          vec2 j = abs(fract(u / 5.0) - 0.5); col *= 1.0 - 0.45 * (1.0 - smoothstep(0.004, 0.004 + fwidth(u.x) * 0.25, 0.5 - max(j.x, j.y)));
          mRough = mix(mRough, 0.3, uWet);
        } else if (k > 10.5) {
          // timing page or telemetry traces
          vec2 q = u / vec2(vMat.w, vMat.w * 0.56); float id = floor(h21(floor(vW.xz * 0.9)) * 3.0), lod = clamp(fwidth(q.y) * 9.0, 0.0, 1.0);
          float rows = step(0.45, fract(q.y * 9.0)) * step(0.06, q.x) * step(q.x, 0.25 + 0.65 * h21(vec2(floor(q.y * 9.0), id)));
          float tr = 1.0 - smoothstep(0.012, 0.045, abs(q.y - 0.5 - 0.22 * sin(q.x * 19.0 + id * 2.0) * sin(q.x * 7.0)));
          vec3 ink = id < 1.5 ? mix(vec3(0.75, 0.8, 0.85), vec3(0.95, 0.75, 0.15), step(0.8, h21(vec2(floor(q.y * 9.0), 3.0)))) * rows : vec3(0.15, 0.9, 0.55) * tr + vec3(0.9, 0.25, 0.2) * (1.0 - smoothstep(0.01, 0.04, abs(q.y - 0.2 - 0.1 * sin(q.x * 31.0))));
          mGlow = vec3(0.012, 0.02, 0.035) + mix(ink, vec3(0.16, 0.2, 0.22), lod) * 0.75; col = vec3(0.01); mRough = 0.12;
        } else {
          float f = fract(u.y / 0.24), a = u.x / 0.62;
          float bulge = sqrt(max(0.0, 1.0 - pow(f * 2.0 - 1.0, 2.0)));
          col *= (0.35 + 0.75 * bulge) * (0.8 + 0.3 * n.g) * (0.55 + 0.45 * smoothstep(0.0, 0.22, abs(fract(a) - 0.5)));
        }
        diffuseColor.rgb = col * mix(1.0, 0.72, uWet * step(0.5, k) * step(k, 1.5)); }`,
    rough: `roughnessFactor = mix(mRough, min(mRough, 0.35), uWet * smoothstep(0.6, 0.95, (vec4(normalize(vNormal), 0.0) * viewMatrix).y)); metalnessFactor = mMetal;`,
    normal: `if (mBump != 0.0) { vec3 al = normalize(dFdx(vW) * dFdy(vUvM.y) - dFdy(vW) * dFdx(vUvM.y) + 1e-6); normal = normalize(normal + (viewMatrix * vec4(al * mBump, 0.0)).xyz); }`,
    emissive: `totalEmissiveRadiance += mGlow;`,
  });
}
