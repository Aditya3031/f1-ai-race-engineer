/**
 * The road: tarmac, painted lines, rubber, kerbs, verges and pit lane.
 *
 * Where the road goes, how wide it is and where the racing line runs are data.
 * Surface detail (grain, seams, rubber shading, kerb positions) is modelled:
 * rubber follows the recorded line and braking, kerbs sit where the recorded
 * line reaches the road's edge.
 */
import * as THREE from "three";
import type { ReplayData } from "@/lib/replay/data";
import { emptySample } from "@/lib/replay/data";
import { smoothLoop, type CircuitModel, type LinePoint } from "@/lib/replay/circuit";
import { Builder, worldify, type WorldUniforms } from "./shared";

export interface TrackInfo {
  /** share of cars braking / on power at each centre station, from telemetry */
  braking: Float32Array;
  power: Float32Array;
  /** distance along the lap of the front grid slot, and which side pole is (+1 left) */
  gridS: number;
  poleSide: 1 | -1;
  kerbL: Float32Array;
  kerbR: Float32Array;
}

/** Read braking zones and the grid out of the recorded race itself. */
export function analyseTrack(c: CircuitModel, data: ReplayData): TrackInfo {
  const n = c.centre.n;
  let braking = new Float32Array(n), power = new Float32Array(n);
  const seen = new Float32Array(n);
  const s = emptySample();
  const p: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
  const cars = data.carsAt(0).filter((k) => k < 200);
  const m = data.manifest;
  const until = m.t_min + m.chunk_s - 1;
  for (const car of cars.slice(0, 10)) {
    let hint = -1;
    for (let t = 25; t < until; t += 0.1) {
      if (!data.sample(car, t, s).ok) continue;
      c.centre.project(s.x, s.y, p, hint, 60);
      if (p.dist > 25) { hint = -1; continue; }
      hint = p.i;
      seen[p.i]++;
      if (s.brake) braking[p.i]++;
      if (s.throttle > 90) power[p.i]++;
    }
  }
  const wSeen = smoothLoop(seen, 5);
  braking = smoothLoop(braking, 5).map((v, i) => (wSeen[i] ? v / wSeen[i] : 0));
  power = smoothLoop(power, 5).map((v, i) => (wSeen[i] ? v / wSeen[i] : 0));

  // The pole car's position while the grid waits gives the front slot.
  let gridS = -8, front = -Infinity;
  for (const car of cars) {
    const d = m.drivers.find((k) => k.number === car);
    if (!d?.grid || !data.sample(car, -1.5, s).ok) continue;
    c.centre.project(s.x, s.y, p);
    const rel = p.s > c.centre.length / 2 ? p.s - c.centre.length : p.s;
    const est = rel + (d.grid - 1) * 8;
    if (Math.abs(rel) < 400 && d.grid === 1) front = est;
    else if (front === -Infinity && d.grid < 6 && Math.abs(rel) < 400) gridS = est;
  }
  if (front > -Infinity) gridS = front;
  const gi = c.centre.index(Math.round((gridS + c.centre.length) / c.centre.step));

  const kerb = (w: Float32Array, side: 1 | -1) => {
    const k = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const gap = w[i] - c.lineLat[i] * side;
      if (gap < 2.7 && Math.abs(c.centre.k[i]) > 0.0008) k[i] = 1;
    }
    const grown = k.slice();
    for (let i = 0; i < n; i++) if (k[i]) for (let j = -7; j <= 7; j++) grown[(i + j + n) % n] = 1;
    return smoothLoop(grown, 3);
  };
  return { braking, power, gridS, poleSide: c.lineLat[gi] >= 0 ? 1 : -1, kerbL: kerb(c.left, 1), kerbR: kerb(c.right, -1) };
}

/** Surface height at a point on or beside the road. */
export function roadHeight(c: CircuitModel, s: number) {
  return c.centre.lerp(c.centre.z, s);
}

const ROAD_LIFT = 0.02;

export function buildRoad(c: CircuitModel, info: TrackInfo, W: WorldUniforms): THREE.Mesh {
  const p = c.centre, n = p.n, CROSS = 8;
  const b = new Builder({ aRoad: 4, aUse: 4 });
  for (let i = 0; i <= n; i++) {
    const k = i % n;
    const a = (k - 1 + n) % n, d = (k + 1) % n;
    const grade = (p.z[d] - p.z[a]) / (2 * p.step);
    const l = Math.hypot(grade, 1);
    const nor = [(-p.tx[k] * grade) / l, 1 / l, (p.ty[k] * grade) / l];
    for (let j = 0; j <= CROSS; j++) {
      const f = j / CROSS;
      const lat = c.left[k] - f * (c.left[k] + c.right[k]);
      b.vert([p.x[k] - p.ty[k] * lat, p.z[k] + ROAD_LIFT, -(p.y[k] + p.tx[k] * lat)], nor, 0, 0, {
        aRoad: [i * p.step, lat, c.left[k], c.right[k]],
        aUse: [c.lineLat[k], info.braking[k], info.power[k], Math.abs(p.k[k])],
      });
      if (i < n && j < CROSS) {
        const q = i * (CROSS + 1) + j;
        b.quad(q, q + 1, q + CROSS + 2, q + CROSS + 1);
      }
    }
  }
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
  worldify(mat, W, {
    uniforms: { uGridS: { value: info.gridS }, uPole: { value: info.poleSide }, uLen: { value: p.length } },
    vertexPars: `attribute vec4 aRoad; attribute vec4 aUse; varying vec4 vRoad; varying vec4 vUse;`,
    vertex: `vRoad = aRoad; vUse = aUse;`,
    fragmentPars: `
      varying vec4 vRoad; varying vec4 vUse; uniform float uGridS, uPole, uLen;
      float rPaint, rRubber, rPuddle, rGrain;
      float band(float x, float a, float b){ float w = fwidth(x) * 0.75; return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }
      float h11(float x){ return fract(sin(x * 91.17) * 43758.5); }`,
    color: `
      float s = vRoad.x, lat = vRoad.y;
      vec2 q = vW.xz;
      vec4 n1 = texture2D(uNoise, q * 0.011), n2 = texture2D(uNoise, q * 0.11), n3 = texture2D(uNoise, q * 1.3);
      vec4 st = texture2D(uNoise, vec2(s * 0.004, lat * 0.21));
      rGrain = n3.b;
      float seg = floor(s / 73.0);
      float tone = mix(0.088, 0.128, n1.r) * (0.94 + 0.12 * h11(seg));
      tone *= 0.9 + 0.2 * n2.g;
      tone *= 0.82 + 0.36 * mix(0.5, n3.b, 1.0 - smoothstep(12.0, 70.0, length(vW - cameraPosition)));
      vec3 col = tone * vec3(1.0, 0.995, 0.98);
      // paving seams along and across the road
      float seam = band(abs(lat - 0.4), 0.0, 0.012) * 0.6 + band(abs(fract(s / 73.0) * 73.0 - 0.1), 0.0, 0.05) * 0.8;
      col *= 1.0 - 0.35 * clamp(seam, 0.0, 1.0);
      // rubber follows the recorded line, heavier where the field brakes or turns
      float off = lat - vUse.x;
      float load = 0.45 + 0.55 * clamp(vUse.y * 1.2 + vUse.z * 0.15 + vUse.w * 45.0, 0.0, 1.0);
      rRubber = (exp(-off * off / 3.4) * 0.72 + 0.28 * exp(-pow(abs(off) - 0.85, 2.0) / 0.16)) * load;
      rRubber *= 0.72 + 0.56 * st.g;
      float marks = smoothstep(0.62, 0.8, texture2D(uNoise, vec2(s * 0.0035, lat * 0.9 + 0.13)).g) * smoothstep(0.25, 0.7, vUse.y) * exp(-pow(abs(off) - 0.8, 2.0) / 0.3);
      col *= 1.0 - 0.66 * clamp(rRubber, 0.0, 1.0);
      col *= 1.0 - 0.5 * marks;
      // marbles and dust collect off line
      col = mix(col, col * 1.18 + 0.006, smoothstep(2.6, 5.0, abs(off)) * n2.r);
      float wear = smoothstep(0.18, 0.5, n2.g * 0.65 + n3.g * 0.35);
      rPaint = band(vRoad.z - lat, 0.05, 0.2) + band(lat + vRoad.w, 0.05, 0.2);
      // finish line
      float sc = s > uLen * 0.5 ? s - uLen : s;
      rPaint += band(sc, -0.6, 0.0) * step(0.25, vRoad.z - lat) * step(0.25, lat + vRoad.w);
      // grid slots: 8 m apart, alternating sides, open at the back
      float back = uGridS + 0.35 - sc;
      if (back > -0.5 && back < 160.0) {
        float slot = floor((back + 0.5) / 8.0), u = (back + 0.5) - slot * 8.0 - 0.5;
        float side = mod(slot, 2.0) < 0.5 ? uPole : -uPole;
        float x = lat - side * 3.2;
        if (slot < 20.0) {
          rPaint += band(u, 0.0, 0.12) * step(abs(x), 1.25);
          rPaint += band(abs(x), 1.13, 1.25) * band(u, 0.0, 2.2);
        }
      }
      rPaint = clamp(rPaint, 0.0, 1.0) * mix(0.55, 0.94, wear) * (1.0 - 0.45 * clamp(rRubber, 0.0, 1.0));
      col = mix(col, vec3(0.62), rPaint);
      // water: darker everywhere, standing in the low spots, thinner on the driven line
      rPuddle = uWet * smoothstep(0.42, 0.72, n1.g * 0.5 + n2.r * 0.3 + n1.a * 0.12 - 0.12 * exp(-off * off / 3.0) + uWet * 0.12);
      col *= mix(1.0, 0.46, uWet);
      diffuseColor.rgb = col;`,
    rough: `
      roughnessFactor = 0.84 - 0.14 * clamp(rRubber, 0.0, 1.0) + 0.1 * (rGrain - 0.5) - 0.2 * rPaint;
      roughnessFactor = mix(roughnessFactor, 0.4 + 0.12 * rGrain, uWet);
      roughnessFactor = mix(roughnessFactor, 0.13, rPuddle);`,
    normal: `
      { float dist = length(vW - cameraPosition);
        float fade = (1.0 - smoothstep(6.0, 45.0, dist)) * (1.0 - rPuddle) * (1.0 - 0.55 * uWet);
        if (fade > 0.0) {
          vec2 e = vec2(1.0 / 512.0, 0.0); vec2 u = vW.xz * 2.1;
          float h0 = texture2D(uNoise, u).b, hx = texture2D(uNoise, u + e.xy).b, hy = texture2D(uNoise, u + e.yx).b;
          normal = normalize(normal + (viewMatrix * vec4(vec3(h0 - hx, 0.0, h0 - hy) * 0.34 * fade, 0.0)).xyz);
        }
        if (uRain > 0.0) {
          float r = texture2D(uNoise, vW.xz * 1.7 + floor(uTime * 14.0) * 0.137).b;
          normal = normalize(normal + (viewMatrix * vec4(vec3(r - 0.5, 0.0, 0.5 - r) * 0.12 * uRain * rPuddle, 0.0)).xyz);
        } }`,
  });
  const mesh = new THREE.Mesh(b.build(), mat);
  mesh.receiveShadow = true;
  mesh.name = "road";
  return mesh;
}

const KERB_W = 1.35;

/** Verge ribbons that join road and terrain, with kerbs raised out of them. */
export function buildVerge(c: CircuitModel, info: TrackInfo, ground: THREE.Material, W: WorldUniforms): THREE.Group {
  const p = c.centre, n = p.n;
  const out = new THREE.Group();
  const kerbs = new Builder({ aKerb: 2 });
  for (const side of [1, -1] as const) {
    const w = side > 0 ? c.left : c.right, room = side > 0 ? c.roomL : c.roomR, kerb = side > 0 ? info.kerbL : info.kerbR;
    const verge = new Builder();
    const cols = 6;
    for (let i = 0; i <= n; i++) {
      const k = i % n;
      const reach = Math.max(1.4, Math.min(20, room[k]));
      for (let j = 0; j <= cols; j++) {
        const f = j / cols;
        const d = f * f * reach;
        const lat = side * (w[k] + d);
        const x = p.x[k] - p.ty[k] * lat, y = p.y[k] + p.tx[k] * lat;
        const g = c.ground(x, y);
        const near = p.z[k] - 0.015 - 0.05 * Math.min(1, d / 2);
        const t = Math.min(1, Math.max(0, (d - 5) / 14));
        const z = j === cols ? Math.min(near, g) - 0.35 : near * (1 - t) + Math.max(near * 0.0 + g, g) * t;
        verge.vert([x, z, -y], [0, 1, 0]);
        if (i < n && j < cols) {
          const q = i * (cols + 1) + j;
          if (side > 0) verge.quad(q, q + cols + 1, q + cols + 2, q + 1);
          else verge.quad(q, q + 1, q + cols + 2, q + cols + 1);
        }
      }
      const h = kerb[k];
      const nxt = kerb[(k + 1) % n];
      const cs = [0, 0.12, KERB_W - 0.25, KERB_W];
      const hs = [0.0, 0.028, 0.06, -0.06];
      const base = kerbs.count;
      if (h > 0.02 || nxt > 0.02 || kerb[(k - 1 + n) % n] > 0.02) {
        for (let j = 0; j < 4; j++) {
          const lat = side * (w[k] - 0.02 + cs[j] * Math.max(0.02, h));
          kerbs.vert([p.x[k] - p.ty[k] * lat, p.z[k] + ROAD_LIFT + hs[j] * h - (1 - h) * 0.06, -(p.y[k] + p.tx[k] * lat)], [0, 1, 0], 0, 0, { aKerb: [i * p.step, cs[j]] });
          if (i < n && j < 3 && (nxt > 0.02 || h > 0.02)) {
            if (side > 0) kerbs.quad(base + j, base + j + 4, base + j + 5, base + j + 1);
            else kerbs.quad(base + j, base + j + 1, base + j + 5, base + j + 4);
          }
        }
        // pad so the last quad always has a partner row
        if (i < n && !(nxt > 0.02 || h > 0.02 || kerb[(k + 2) % n] > 0.02)) kerbs.idx.length -= 0;
      }
    }
    const g = verge.build();
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, ground);
    mesh.receiveShadow = true;
    out.add(mesh);
  }
  // Drop quads that would bridge two separate kerbs.
  const idx: number[] = [];
  const P = kerbs.pos;
  for (let i = 0; i < kerbs.idx.length; i += 3) {
    const t = [kerbs.idx[i], kerbs.idx[i + 1], kerbs.idx[i + 2]];
    if (t.some((v) => v >= kerbs.count)) continue;
    const far = t.some((v, j) => Math.hypot(P[v * 3] - P[t[(j + 1) % 3] * 3], P[v * 3 + 2] - P[t[(j + 1) % 3] * 3 + 2]) > 6);
    if (!far) idx.push(...t);
  }
  kerbs.idx = idx;
  const kg = kerbs.build();
  kg.computeVertexNormals();
  const [ca, cb] = kerbColours(c.file.key);
  const kmat = worldify(new THREE.MeshStandardMaterial({ roughness: 0.6 }), W, {
    uniforms: { uKa: { value: new THREE.Color(ca) }, uKb: { value: new THREE.Color(cb) } },
    vertexPars: `attribute vec2 aKerb; varying vec2 vKerb;`,
    vertex: `vKerb = aKerb;`,
    fragmentPars: `varying vec2 vKerb; uniform vec3 uKa, uKb;`,
    color: `
      { vec4 n = texture2D(uNoise, vW.xz * 0.35);
        float x = vKerb.x / 1.5; float w = fwidth(x);
        float tri = abs(fract(x) - 0.5); float alt = smoothstep(0.25 - w, 0.25 + w, tri);
        vec3 col = mix(uKa, uKb, mix(alt, 0.5, clamp(w * 1.2 - 0.3, 0.0, 1.0)));
        col *= 0.72 + 0.36 * n.g;
        col = mix(col, vec3(0.035), 0.5 * smoothstep(0.5, 0.85, n.r) + 0.18);
        diffuseColor.rgb = col * mix(1.0, 0.75, uWet); }`,
    rough: `roughnessFactor = mix(0.62, 0.22, uWet);`,
  });
  const km = new THREE.Mesh(kg, kmat);
  km.receiveShadow = true;
  km.name = "kerbs";
  out.add(km);
  return out;
}

function kerbColours(key: number): [string, string] {
  if (key === 7) return ["#c8281e", "#e3c22c"]; // Spa: red and yellow
  if (key === 14) return ["#1c4fa3", "#e8c832"]; // Interlagos
  return ["#c8281e", "#e8e8e4"];
}

/** Concrete wall between pit lane and track. Its line is modelled; real maps often omit it. */
export function buildPitWall(c: CircuitModel, W: WorldUniforms): THREE.Mesh | null {
  const p = c.pit;
  if (!p) return null;
  const b = new Builder();
  const q: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
  let prev = -1;
  for (let i = Math.round(p.n * 0.16); i < p.n * 0.84; i++) {
    c.centre.project(p.x[i], p.y[i], q);
    const w = q.lat > 0 ? c.left[q.i] : c.right[q.i];
    const gap = Math.abs(q.lat) - w - 5.2;
    if (gap < 1.4 || q.dist > 60) { prev = -1; continue; }
    const toTrack = Math.sign((c.centre.x[q.i] - p.x[i]) * -p.ty[i] + (c.centre.y[q.i] - p.y[i]) * p.tx[i]);
    const lat = toTrack * (5.2 + Math.min(gap * 0.5, 1.2));
    const base = b.count;
    for (const [o, h] of [[-0.16, -0.3], [-0.16, 1.15], [0.16, 1.15], [0.16, -0.3]]) {
      const l = lat + o;
      b.vert([p.x[i] - p.ty[i] * l, p.z[i] + h, -(p.y[i] + p.tx[i] * l)], [-p.ty[i] * Math.sign(o), 0.15, -p.tx[i] * Math.sign(o)], i * p.step, h);
    }
    if (prev >= 0) for (let j = 0; j < 3; j++) b.quad(prev + j, prev + j + 1, base + j + 1, base + j);
    prev = base;
  }
  if (!b.count) return null;
  const mat = worldify(new THREE.MeshStandardMaterial({ color: "#c9c8c4", roughness: 0.8, side: THREE.DoubleSide }), W, {
    color: `{ vec4 n = texture2D(uNoise, vec2(vW.x + vW.z, vW.y) * 0.08); diffuseColor.rgb *= 0.72 + 0.4 * n.g; }`,
  });
  const mesh = new THREE.Mesh(b.build(), mat);
  mesh.receiveShadow = true;
  mesh.name = "pitwall";
  return mesh;
}

export function buildPitLane(c: CircuitModel, W: WorldUniforms): THREE.Mesh | null {
  const p = c.pit;
  if (!p) return null;
  const b = new Builder({ aRoad: 2 });
  const HALF = 5.2;
  for (let i = 0; i < p.n; i++) {
    for (let j = 0; j <= 2; j++) {
      const lat = HALF - j * HALF;
      b.vert([p.x[i] - p.ty[i] * lat, p.z[i] + 0.012, -(p.y[i] + p.tx[i] * lat)], [0, 1, 0], 0, 0, { aRoad: [i * p.step, lat] });
      if (i + 1 < p.n && j < 2) {
        const q = i * 3 + j;
        b.quad(q, q + 1, q + 4, q + 3);
      }
    }
  }
  const g = b.build();
  g.computeVertexNormals();
  const mat = worldify(new THREE.MeshStandardMaterial({ roughness: 0.8, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }), W, {
    vertexPars: `attribute vec2 aRoad; varying vec2 vRoad;`,
    vertex: `vRoad = aRoad;`,
    fragmentPars: `varying vec2 vRoad;`,
    color: `{ vec4 n1 = texture2D(uNoise, vW.xz * 0.013), n3 = texture2D(uNoise, vW.xz * 1.1);
      vec3 col = vec3(mix(0.1, 0.135, n1.r) * (0.85 + 0.3 * n3.b));
      float w = fwidth(vRoad.y);
      float a = abs(abs(vRoad.y) - 5.0);
      col = mix(col, vec3(0.6), (1.0 - smoothstep(0.06, 0.06 + w, a)) * 0.85);
      col *= 1.0 - 0.35 * exp(-vRoad.y * vRoad.y / 1.6);
      diffuseColor.rgb = col * mix(1.0, 0.56, uWet); }`,
    rough: `roughnessFactor = mix(0.82, 0.3, uWet);`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  mesh.name = "pit";
  return mesh;
}
