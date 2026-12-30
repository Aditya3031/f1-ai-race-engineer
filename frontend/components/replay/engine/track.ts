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
import { placeOf } from "@/lib/replay/places";
import { Builder, TRAILS, worldify, type WorldUniforms } from "./shared";
import { WEAR_L, WEAR_W, wearTexture } from "./surfaces";

/**
 * How each circuit's tarmac looks: lightness, strength of the stone grain, and
 * how patched it is. Judged by eye; Interlagos was resurfaced for 2024, so dark and even.
 */
const SURFACE: Record<number, { tone: number; grain: number; wear: number }> = {
  0: { tone: 0.088, grain: 0.8, wear: 0.8 },
  7: { tone: 0.09, grain: 0.85, wear: 0.95 },
  14: { tone: 0.056, grain: 0.75, wear: 0.4 },
  63: { tone: 0.112, grain: 0.95, wear: 0.7 },
};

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

export function buildRoad(c: CircuitModel, info: TrackInfo, W: WorldUniforms, low: boolean): THREE.Mesh {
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
  const look = SURFACE[c.file.key] ?? SURFACE[0];
  worldify(mat, W, {
    uniforms: {
      uGridS: { value: info.gridS }, uPole: { value: info.poleSide }, uLen: { value: p.length }, uWear: { value: wearTexture(c.file.key, low) },
      uRep: { value: Math.round(p.length / WEAR_L) / p.length }, uLook: { value: new THREE.Vector3(look.tone, look.grain, look.wear) },
    },
    vertexPars: `attribute vec4 aRoad; attribute vec4 aUse; varying vec4 vRoad; varying vec4 vUse;`,
    vertex: `vRoad = aRoad; vUse = aUse;`,
    fragmentPars: `
      varying vec4 vRoad; varying vec4 vUse; uniform float uGridS, uPole, uLen, uRep; uniform vec3 uLook; uniform sampler2D uWear;
      float rPaint, rRubber, rPuddle, rDamp, rTar, rDist, rFoam; vec3 rRelief; uniform vec4 uTrail[${TRAILS}]; uniform vec2 uTrailK[${TRAILS}];
      float band(float x, float a, float b){ float w = fwidth(x) * 0.75; return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }`,
    color: `
      float s = vRoad.x, lat = vRoad.y;
      vec2 q = vW.xz;
      rDist = length(vW - cameraPosition);
      vec4 n1 = texture2D(uNoise, q * 0.011), n2 = texture2D(uNoise, q * 0.11);
      vec4 wr = texture2D(uWear, vec2(lat / ${WEAR_W}.0 + 0.5, s * uRep));
      // stone and binder: one photo at two scales so its repeat never lines up
      vec3 agg = mix(vec3(1.0), grain(0, q * 0.5), uLook.y);
      agg *= mix(vec3(1.0), grain(0, q.yx * 0.137 + 0.31), 0.55 * uLook.y);
      float mottle = texture2D(uNoise, q * 0.043).g * 0.6 + texture2D(uNoise, q.yx * 0.19 + 0.4).g * 0.4 - 0.5;
      float tone = uLook.x * (1.0 + (wr.b - 0.5) * 1.15 * uLook.z) * (0.9 + 0.2 * n1.r) * (1.0 + 0.55 * mottle);
      vec3 col = tone * agg * vec3(1.0, 0.98, 0.945);
      // rubber follows the recorded line, heavier where the field brakes or turns
      float off = lat - vUse.x;
      float load = 0.42 + 0.58 * clamp(vUse.y * 1.2 + vUse.z * 0.15 + vUse.w * 45.0, 0.0, 1.0);
      // the groove is made of separate tyre marks; two sheets of different length keep it from repeating
      vec4 g1 = texture2D(uWear, vec2(off / ${WEAR_W}.0 + 0.5, s * uRep));
      #ifdef LITE
        vec2 mk = vec2(1.0 - g1.g, g1.r);
      #else
        vec4 g2 = texture2D(uWear, vec2(0.5 - off / 16.0, s * uRep * 0.5 + 0.23));
        vec2 mk = vec2(1.0 - g1.g * mix(1.0, g2.g, 0.5), max(g1.r, g2.r * 0.8));
      #endif
      float fringe = smoothstep(8.5, 5.5, abs(off));
      rRubber = clamp(mk.x * load * 1.25 * fringe, 0.0, 1.0);
      float skid = mk.y * (0.12 + 0.88 * smoothstep(0.08, 0.5, max(vUse.y, vUse.w * 9.0))) * fringe;
      col *= 1.0 - 0.76 * rRubber;
      col *= 1.0 - 0.78 * skid;
      // dust and rubber crumbs collect off line
      float loose = smoothstep(2.4, 5.2, abs(off)) * (0.35 + 0.65 * n2.r);
      col = mix(col, col * 1.2 + uLook.x * vec3(0.17, 0.155, 0.13), loose);
      #ifndef LITE
        float crumb = smoothstep(0.76, 0.84, texture2D(uNoise, q * 4.7).g) * n2.g * 1.4 * smoothstep(1.8, 3.0, abs(off)) * smoothstep(6.5, 3.6, abs(off)) * clamp(vUse.w * 90.0, 0.0, 1.0) * (1.0 - smoothstep(8.0, 28.0, rDist));
        col *= 1.0 - 0.45 * min(crumb, 1.0);
      #endif
      rTar = wr.a * (0.25 + 0.75 * uLook.z) * (1.0 - 0.6 * rRubber);
      col = mix(col, vec3(0.012), 0.8 * rTar);
      float worn = smoothstep(0.15, 0.6, n2.g * 0.6 + dot(agg, vec3(0.13)));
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
      rPaint = clamp(rPaint, 0.0, 1.0) * mix(0.5, 0.95, worn) * (1.0 - 0.4 * rRubber) * (1.0 - 0.5 * skid);
      col = mix(col, vec3(0.6) * mix(vec3(1.0), agg, 0.35), rPaint);
      // water: it stands in the low spots, and the driven line sheds it first
      float line = exp(-off * off / 2.8);
      rDamp = clamp(uWet * 1.25 - 0.42 * line * (1.0 - uRain) - 0.12 * n2.g * (1.0 - uRain), 0.0, 1.0);
      vec4 sheet = texture2D(uNoise, vec2(s * 0.0062, lat * 0.075)), fine = texture2D(uNoise, vec2(s * 0.031, lat * 0.21));
      float tracks = exp(-pow(abs(off) - 0.8, 2.0) / 0.11);
      rPuddle = rDamp * smoothstep(0.4, 0.78, sheet.g * 0.5 + fine.r * 0.34 + (0.5 - wr.b) * 0.45 + 0.16 * smoothstep(3.0, 6.5, abs(lat)) - 0.16 * line - 0.12 * tracks + rDamp * 0.14);
      rDamp *= 1.0 - 0.22 * tracks;
      rFoam = 0.0;
      #ifndef LITE
      // each tyre squeezes the water out to its sides; behind it the film closes again
      if (uWet > 0.05) {
        float swept = 0.0, ridge = 0.0;
        for (int i = 0; i < ${TRAILS}; i++) {
          vec2 d = q - uTrail[i].xy, f = uTrail[i].zw; float back = 1.8 - dot(d, f), len = uTrailK[i].y;
          if (len <= 0.0 || back < 0.0 || back > 70.0) continue;
          float y = dot(d, vec2(f.y, -f.x)) - 0.5 * uTrailK[i].x * (back - 1.8) * (back - 1.8), e = abs(abs(y) - 0.78), hold = exp(-back / len);
          swept = max(swept, smoothstep(0.24, 0.13, e) * hold);
          ridge = max(ridge, smoothstep(0.1, 0.02, abs(e - 0.27)) * hold);
          rFoam = max(rFoam, smoothstep(0.34, 0.12, e) * exp(-back / (0.17 * len)) * smoothstep(0.2, 0.9, back));
        }
        rPuddle = clamp(rPuddle * (1.0 - 0.9 * swept) + 0.5 * ridge * rDamp, 0.0, 1.0);
        rDamp *= 1.0 - 0.3 * swept;
        rFoam *= uWet * smoothstep(0.28, 0.72, texture2D(uNoise, vec2(s * 0.05, lat * 1.25)).g * 0.65 + texture2D(uNoise, vec2(s * 0.21, lat * 2.9)).g * 0.35);
      }
      #endif
      col *= mix(1.0, 0.27, rDamp);
      col = mix(col, vec3(0.4), 0.5 * rFoam);
      diffuseColor.rgb = col;`,
    plan: "0.0",
    lamps: true,
    flat: true,
    // wet film mirrors at a glance and standing water always; dry tarmac shows a trace of it far off under lamps
    mirror: `(0.03 + 0.97 * pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 5.0)) * max(mix(0.72 * rDamp, 1.0, rPuddle) * (1.0 - rFoam), 0.13 * uFlood * (0.4 + 0.6 * rRubber))`,
    rough: `
      { rRelief = relief(0, vW.xz * 0.5);
        roughnessFactor = mix(0.84, rRelief.z, 0.6) - 0.2 * rRubber - 0.16 * rPaint;
        roughnessFactor = mix(roughnessFactor, 0.34, rTar);
        roughnessFactor = mix(roughnessFactor, 0.2 + 0.1 * rRelief.z, rDamp);
        roughnessFactor = mix(roughnessFactor, 0.045, rPuddle);
        roughnessFactor = mix(roughnessFactor, 0.6, rFoam); }`,
    normal: `
      { float fade = (1.0 - smoothstep(5.0, 60.0, rDist)) * (1.0 - rPuddle) * mix(1.0, 0.55, rDamp) * (1.0 - 0.5 * rPaint);
        vec3 wn = vec3(rRelief.x, 0.0, -rRelief.y) * 0.85 * fade;
        #ifndef LITE
        if (uRain > 0.0 && rDist < 60.0) {
          vec2 cell = vW.xz * 2.6; float tick = floor(uTime * 9.0);
          for (int k = 0; k < 2; k++) {
            vec2 id = floor(cell), f = fract(cell) - 0.5;
            float r = fract(sin(dot(id, vec2(127.1, 311.7)) + tick * 1.7 + float(k) * 9.1) * 43758.5);
            float ph = fract(uTime * 9.0) * 0.5, d = length(f - (r - 0.5) * 0.5);
            wn.xz += normalize(f + 1e-3) * sin((d - ph) * 38.0) * exp(-abs(d - ph) * 16.0) * step(0.55, r) * 0.09 * uRain * max(rPuddle, 0.35 * rDamp) * (1.0 - smoothstep(20.0, 60.0, rDist));
            cell = cell * 1.37 + 4.2;
          }
        }
        #endif
        normal = normalize(normal + (viewMatrix * vec4(wn, 0.0)).xyz); }`,
  });
  const mesh = new THREE.Mesh(b.build(), mat);
  mesh.receiveShadow = true;
  mesh.name = "road";
  mesh.renderOrder = -3; // before the ground it lies on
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
    const verge = new Builder({ aMow: 2 });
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
        const z = c.deck[k] ? near : j === cols ? Math.min(near, g) - 0.35 : near * (1 - t) + Math.max(near * 0.0 + g, g) * t;
        verge.vert([x, z, -y], [0, 1, 0], 0, 0, { aMow: [1, d] });
        if (i < n && j < cols) {
          const q = i * (cols + 1) + j;
          if (side > 0) verge.quad(q, q + cols + 1, q + cols + 2, q + 1);
          else verge.quad(q, q + 1, q + cols + 2, q + cols + 1);
        }
      }
      const h = kerb[k];
      const nxt = kerb[(k + 1) % n];
      const cs = [0, 0.1, KERB_W - 0.42, KERB_W - 0.12, KERB_W];
      const hs = [0.0, 0.025, 0.055, 0.062, -0.08];
      const base = kerbs.count;
      if (h > 0.02 || nxt > 0.02 || kerb[(k - 1 + n) % n] > 0.02) {
        for (let j = 0; j < 5; j++) {
          const lat = side * (w[k] - 0.02 + cs[j] * Math.max(0.02, h));
          kerbs.vert([p.x[k] - p.ty[k] * lat, p.z[k] + ROAD_LIFT + hs[j] * h - (1 - h) * 0.06, -(p.y[k] + p.tx[k] * lat)], [0, 1, 0], 0, 0, { aKerb: [i * p.step, cs[j]] });
          if (i < n && j < 4 && (nxt > 0.02 || h > 0.02)) {
            if (side > 0) kerbs.quad(base + j, base + j + 5, base + j + 6, base + j + 1);
            else kerbs.quad(base + j, base + j + 1, base + j + 6, base + j + 5);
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
    fragmentPars: `varying vec2 vKerb; uniform vec3 uKa, uKb; float kDirt, kDist; vec3 kRel;`,
    color: `
      { vec4 n = texture2D(uNoise, vW.xz * 0.21), st = texture2D(uNoise, vec2(vKerb.x * 0.012, vKerb.y * 0.33));
        kDist = length(vW - cameraPosition);
        float x = vKerb.x / 1.5; float w = fwidth(x);
        float tri = abs(fract(x) - 0.5); float alt = smoothstep(0.25 - w, 0.25 + w, tri);
        vec3 paint = mix(uKa, uKb, mix(alt, 0.5, clamp(w * 1.2 - 0.3, 0.0, 1.0)));
        vec3 g = grain(4, vW.xz * 0.45);
        vec3 col = paint * mix(vec3(1.0), g, 0.45) * (0.86 + 0.2 * n.r);
        // paint worn to concrete on the leading edge, then blackened by tyres running along it
        float chip = texture2D(uNoise, vW.xz * 1.7).g, near = 1.0 - smoothstep(12.0, 50.0, kDist);
        float bare = smoothstep(0.60, 0.80, n.g * 0.62 + 0.28 * g.r + 0.16 * (chip - 0.5) * near - 0.14 * smoothstep(0.1, 0.7, vKerb.y));
        col = mix(col, vec3(0.2) * g, bare * 0.8);
        // blocks are cast one by one, with a gap between them; the crest of every ridge has lost its paint
        float joint = abs(fract(x) - 0.5) * 1.5, ph = fract(vKerb.x / 0.5);
        col = mix(col, vec3(0.035), 0.85 * (1.0 - smoothstep(0.006, 0.006 + w * 1.5, 0.75 - joint)) * near);
        col = mix(col, vec3(0.17) * g, 0.6 * smoothstep(0.62, 0.71, ph) * smoothstep(0.78, 0.72, ph) * smoothstep(0.3, 0.7, chip + 0.2 * n.r) * near);
        kDirt = smoothstep(0.30, 0.72, st.g) * 0.7 * smoothstep(1.3, 0.3, vKerb.y) + 0.1 + 0.16 * n.g;
        col = mix(col, vec3(0.03), kDirt);
        diffuseColor.rgb = col * mix(1.0, 0.62, uWet); }`,
    plan: "0.0",
    rough: `kRel = relief(4, vW.xz * 0.45); roughnessFactor = mix(0.5 + 0.25 * kRel.z, 0.12, uWet);`,
    normal: `{ float ph = fract(vKerb.x / 0.5); float ridge = (ph < 0.72 ? 0.22 : -0.55) * smoothstep(0.08, 0.3, vKerb.y) * (1.0 - smoothstep(20.0, 70.0, kDist));
      vec3 along = normalize(dFdx(vW) * dFdy(vKerb.x) - dFdy(vW) * dFdx(vKerb.x) + 1e-6);
      vec3 across = normalize(cross(vec3(0.0, 1.0, 0.0), along));
      normal = normalize(normal + (viewMatrix * vec4(across * ridge * 0.7 + vec3(kRel.x, 0.0, -kRel.y) * 0.3, 0.0)).xyz); }`,
  });
  const km = new THREE.Mesh(kg, kmat);
  km.receiveShadow = true;
  km.name = "kerbs";
  km.renderOrder = -3;
  out.add(km);
  return out;
}

const kerbColours = (key: number) => placeOf(key).kerbs;

/** Concrete wall between pit lane and track. Its line is modelled; real maps often omit it. */
export function buildPitWall(c: CircuitModel, W: WorldUniforms): THREE.Mesh | null {
  const p = c.pit;
  if (!p) return null;
  const b = new Builder();
  const q: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
  let prev = -1, side = 0;
  for (let i = Math.round(p.n * 0.16); i < p.n * 0.84; i++) {
    c.centre.project(p.x[i], p.y[i], q);
    const w = q.lat > 0 ? c.left[q.i] : c.right[q.i];
    const gap = Math.abs(q.lat) - w - 5.2;
    if (gap < 1.4 || q.dist > 60) { prev = -1; continue; }
    const toTrack = Math.sign((c.centre.x[q.i] - p.x[i]) * -p.ty[i] + (c.centre.y[q.i] - p.y[i]) * p.tx[i]);
    // with a road on either side the nearer one changes: the wall ends there, it does not cross the lane
    if (toTrack !== side) prev = -1;
    side = toTrack;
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
    vertexPars: `varying vec2 vWall;`, vertex: `vWall = uv;`, fragmentPars: `varying vec2 vWall;`,
    color: `{ vec4 n = texture2D(uNoise, vWall * vec2(0.05, 0.3)); vec3 g = grain(4, vWall * 0.4);
      vec3 col = vec3(0.5, 0.5, 0.49) * g * (0.66 + 0.5 * n.g);
      col = mix(col, vec3(0.62), 0.8 * smoothstep(0.93, 0.95, vWall.y)); // painted cap
      float joint = abs(fract(vWall.x / 4.0) - 0.5); col *= 1.0 - 0.6 * smoothstep(0.494, 0.499, joint);
      col *= 1.0 - 0.35 * smoothstep(0.45, 0.0, vWall.y) * n.r * 1.6;
      diffuseColor.rgb = col * mix(1.0, 0.7, uWet); }`,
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
    color: `{ vec4 n1 = texture2D(uNoise, vW.xz * 0.013), n3 = texture2D(uNoise, vec2(vRoad.x * 0.01, vRoad.y * 0.4));
      vec3 col = mix(0.095, 0.13, n1.r) * mix(vec3(1.0), grain(1, vW.xz * 0.5), 0.75) * mix(vec3(1.0), grain(1, vW.zx * 0.13), 0.4) * (0.8 + 0.4 * n3.g);
      float w = fwidth(vRoad.y);
      float a = abs(abs(vRoad.y) - 5.0);
      col = mix(col, vec3(0.6), (1.0 - smoothstep(0.06, 0.06 + w, a)) * 0.85);
      col *= 1.0 - 0.35 * exp(-vRoad.y * vRoad.y / 1.6);
      diffuseColor.rgb = col * mix(1.0, 0.56, uWet); }`,
    plan: "0.0",
    rough: `roughnessFactor = mix(0.82, 0.2, uWet);`,
    normal: `{ vec3 r = relief(1, vW.xz * 0.5); float f = (1.0 - smoothstep(5.0, 50.0, length(vW - cameraPosition))) * mix(0.9, 0.35, uWet); normal = normalize(normal + (viewMatrix * vec4(r.x * f, 0.0, -r.y * f, 0.0)).xyz); }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  mesh.name = "pit";
  mesh.renderOrder = -3;
  return mesh;
}
