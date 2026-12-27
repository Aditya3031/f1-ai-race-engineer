/**
 * Everything standing beside the road. Footprints of buildings, grandstands,
 * barriers and woodland are mapped (OpenStreetMap); heights, facades, crowds and
 * individual trees are modelled to fit them.
 */
import * as THREE from "three";
import { rng, type CircuitModel, type LinePoint } from "@/lib/replay/circuit";
import { Builder, worldify, type WorldUniforms } from "./shared";
import type { Quality } from "./quality";
import type { Lamp } from "./surfaces";
import { Trees, type TreeSheets } from "./trees";

export interface Scenery {
  group: THREE.Group;
  /** solid things a camera should not sit inside: x, y, radius, top */
  blockers: { x: number; y: number; r: number; top: number }[];
  /** objects that cast into the distant shadow map */
  casters: THREE.Object3D[];
  stands: { x: number; y: number; r: number }[];
  trees: Trees;
  lamps: Lamp[];
}

export type Pt = [number, number];
export const ring = (p: number[]): Pt[] => {
  const out: Pt[] = [];
  for (let i = 0; i + 1 < p.length; i += 2) out.push([p[i] / 10, p[i + 1] / 10]);
  if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 0.2) out.pop();
  return out;
};
const area = (r: Pt[]) => r.reduce((s, a, i) => { const b = r[(i + 1) % r.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;

export function inside(r: Pt[], x: number, y: number) {
  let on = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) on = !on;
  }
  return on;
}

// ------------------------------------------------------------- buildings

function buildBuildings(c: CircuitModel, W: WorldUniforms, blockers: Scenery["blockers"], night: { value: number }) {
  const b = new Builder({ aFace: 4 });
  const rand = rng(c.file.key * 31 + 5);
  for (const item of c.file.buildings) {
    if (item.k === "grandstand") continue;
    const r = ring(item.p);
    if (r.length < 3) continue;
    const A = area(r);
    if (Math.abs(A) < 8) continue;
    if (A < 0) r.reverse();
    const S = Math.abs(A);
    const seed = rand();
    const h = item.h ?? (item.k === "pit" ? 9.5 : item.k === "house" ? 5 + seed * 2 : S > 3000 ? 9 + seed * 3 : S > 400 ? 5.5 + seed * 3.5 : 3 + seed * 3);
    let lo = Infinity, hi = -Infinity, cx = 0, cy = 0;
    for (const [x, y] of r) {
      const g = c.ground(x, y);
      lo = Math.min(lo, g);
      hi = Math.max(hi, g);
      cx += x / r.length;
      cy += y / r.length;
    }
    const top = hi + h;
    const near = c.centre.nearest(cx, cy, 200) >= 0;
    if (near) blockers.push({ x: cx, y: cy, r: Math.sqrt(S / Math.PI) * 1.25, top });
    const kind = item.k === "pit" ? 2 : item.k === "house" || S < 160 ? 1 : 0;
    let run = 0;
    for (let i = 0; i < r.length; i++) {
      const a = r[i], d = r[(i + 1) % r.length];
      const L = Math.hypot(d[0] - a[0], d[1] - a[1]);
      if (L < 0.05) continue;
      const nx = (d[1] - a[1]) / L, ny = -(d[0] - a[0]) / L;
      let face = kind;
      if (kind === 2) {
        // garage doors only on the side that looks at the pit lane
        const mx = (a[0] + d[0]) / 2 + nx * 8, my = (a[1] + d[1]) / 2 + ny * 8;
        const q = c.pit ? c.pit.nearest(mx, my, 24) : -1;
        const toward = q >= 0 && (c.pit!.x[q] - mx + nx * 8) * nx + (c.pit!.y[q] - my + ny * 8) * ny > 0;
        face = toward && L > 12 ? 2 : 0;
      }
      const n = [nx, 0, -ny];
      const ex = { aFace: [face, seed, h, hi - lo] };
      const v0 = b.vert([a[0], lo - 1, -a[1]], n, run, lo - 1 - hi, ex);
      b.vert([d[0], lo - 1, -d[1]], n, run + L, lo - 1 - hi, ex);
      b.vert([d[0], top, -d[1]], n, run + L, h, ex);
      b.vert([a[0], top, -a[1]], n, run, h, ex);
      b.quad(v0, v0 + 1, v0 + 2, v0 + 3);
      run += L;
    }
    const base = b.count;
    const pts = r.map(([x, y]) => new THREE.Vector2(x, y));
    for (const [x, y] of r) b.vert([x, top, -y], [0, 1, 0], x, y, { aFace: [3, seed, h, 0] });
    for (const f of THREE.ShapeUtils.triangulateShape(pts, [])) b.tri(base + f[0], base + f[1], base + f[2]);
  }
  const mat = worldify(new THREE.MeshStandardMaterial({ roughness: 0.8, side: THREE.FrontSide }), W, {
    uniforms: { uNight: night },
    vertexPars: `attribute vec4 aFace; varying vec4 vFace; varying vec2 vUvM;`,
    vertex: `vFace = aFace; vUvM = uv;`,
    fragmentPars: `varying vec4 vFace; varying vec2 vUvM; uniform float uNight; float bGlass; vec3 bGlow;
      float box1(float x, float a, float b, float w){ w = min(w, 0.45); float in1 = smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); return mix(in1, b - a, smoothstep(0.25, 0.45, w)); }
      float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`,
    color: `
      bGlass = 0.0; bGlow = vec3(0.0);
      { float kind = vFace.x, seed = vFace.y; vec2 u = vUvM;
        vec4 n = texture2D(uNoise, (kind > 2.5 ? vW.xz : u) * 0.06);
        vec3 wall = mix(vec3(0.52, 0.50, 0.47), vec3(0.68, 0.67, 0.65), fract(seed * 7.0));
        wall = mix(wall, vec3(0.30, 0.32, 0.35), step(0.72, seed));
        if (kind > 0.5 && kind < 1.5) wall = mix(vec3(0.62, 0.57, 0.50), vec3(0.50, 0.36, 0.28), step(0.6, fract(seed * 13.0)));
        vec3 col = wall * (0.82 + 0.3 * n.r);
        if (kind > 2.5) {
          col = mix(vec3(0.27), vec3(0.42, 0.41, 0.40), fract(seed * 5.0)) * (0.75 + 0.4 * n.g);
          if (fract(seed * 11.0) > 0.72 && vFace.z < 6.5) col = vec3(0.36, 0.17, 0.12) * (0.7 + 0.5 * n.g);
        } else if (u.y > 0.0) {
          float storey = 3.3;
          vec2 g = vec2(u.x / 3.2, u.y / storey); vec2 id = floor(g), f = fract(g);
          float lod = clamp(fwidth(g.x) * 1.6, 0.0, 1.0);
          float win = box1(f.x, 0.16, 0.84, fwidth(g.x)) * box1(f.y, 0.3, 0.8, fwidth(g.y)) * step(u.y + 0.8, vFace.z);
          if (kind > 1.5) {
            // pit garages below, glazed hospitality above
            float door = box1(fract(u.x / 6.0), 0.06, 0.94, fwidth(u.x / 6.0)) * step(u.y, 3.4);
            float inner = 0.35 + 0.65 * smoothstep(3.4, 0.4, u.y);
            col = mix(col * 1.15, vec3(0.05, 0.055, 0.06), door);
            bGlow += door * vec3(0.9, 0.95, 1.0) * 0.32 * inner;
            win = step(4.1, u.y) * box1(fract(u.x / 2.4), 0.05, 0.99, fwidth(u.x / 2.4)) * box1(fract(u.y / 3.0), 0.0, 0.86, fwidth(u.y / 3.0)) * step(u.y + 0.5, vFace.z);
            lod *= 0.5;
          }
          float lit = step(0.52, h21(id + floor(seed * 91.0)));
          vec3 glass = vec3(0.035, 0.045, 0.055);
          col = mix(col, glass, win * (1.0 - lod * 0.5));
          bGlass = win * (1.0 - lod);
          bGlow += win * lit * uNight * vec3(1.0, 0.78, 0.5) * 1.3 * (0.5 + 0.8 * h21(id * 1.7 + seed));
          col *= 0.7 + 0.3 * smoothstep(0.0, 2.2, u.y);
        }
        diffuseColor.rgb = col * mix(1.0, 0.75, uWet * step(2.5, kind)); }`,
    rough: `roughnessFactor = mix(roughnessFactor, 0.12, bGlass); metalnessFactor = mix(metalnessFactor, 0.35, bGlass);`,
    emissive: `totalEmissiveRadiance += bGlow;`,
  });
  const mesh = new THREE.Mesh(b.build(), mat);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.name = "buildings";
  return mesh;
}

// ------------------------------------------------------------ grandstands

/** One tiling strip of seated people, seen from the front. */
function crowdTexture(): THREE.CanvasTexture {
  const w = 1024, h = 128;
  const el = document.createElement("canvas");
  el.width = w;
  el.height = h;
  const g = el.getContext("2d")!;
  const rand = rng(99);
  const shirts = ["#e4e2dc", "#4a4e58", "#c23a30", "#ee8d1e", "#34589c", "#f2f2f0", "#6b8f7c", "#d8d4c4", "#7f93a8", "#efe2b0", "#2b2f38", "#e9e9ec", "#a8bccf", "#ef8a20", "#8c8f96"];
  const skins = ["#c99a78", "#e0b595", "#8a5d42", "#5d3c2a", "#d3a684"];
  for (let k = 0; k < 2; k++)
    for (let i = 0; i < 22; i++) {
      if (rand() < 0.1) continue;
      const x = ((i + 0.5 + (rand() - 0.5) * 0.35 + k * 0.5) / 22) * w;
      const top = 34 + rand() * 16 - k * 6;
      for (const o of [-w, 0, w]) {
        g.fillStyle = shirts[Math.floor(rand() * 1000 + i * 7 + k * 3) % shirts.length];
        g.beginPath();
        g.roundRect(x + o - 15, top + 18, 30, h, 10);
        g.fill();
        g.fillStyle = "rgba(0,0,0,.22)";
        g.fillRect(x + o - 15, h - 26, 30, 26);
        g.fillStyle = skins[(i * 3 + k) % skins.length];
        g.beginPath();
        g.ellipse(x + o, top + 8, 7.5, 9.5, 0, 0, 7);
        g.fill();
        g.fillStyle = i % 3 ? "#241a14" : shirts[(i + k) % shirts.length];
        g.beginPath();
        g.ellipse(x + o, top + 3, 8.4, 6.4, 0, Math.PI, 0);
        g.fill();
      }
    }
  const t = new THREE.CanvasTexture(el);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

function buildStands(c: CircuitModel, W: WorldUniforms, blockers: Scenery["blockers"], crowd: boolean) {
  const solid = new Builder({ color: 3 });
  const people = new Builder({ aSeed: 1 });
  const rand = rng(c.file.key + 17);
  for (const item of c.file.buildings) {
    if (item.k !== "grandstand") continue;
    const r = ring(item.p);
    if (r.length < 3) continue;
    let cx = 0, cy = 0;
    for (const [x, y] of r) { cx += x / r.length; cy += y / r.length; }
    const q = c.centre.nearest(cx, cy, 260);
    if (q < 0) continue;
    // face along the footprint's own axes, whichever looks most at the road
    let bestLen = 0, ax = 1, ay = 0;
    for (let i = 0; i < r.length; i++) {
      const d = r[(i + 1) % r.length], L = Math.hypot(d[0] - r[i][0], d[1] - r[i][1]);
      if (L > bestLen) { bestLen = L; ax = (d[0] - r[i][0]) / L; ay = (d[1] - r[i][1]) / L; }
    }
    const tx = c.centre.x[q] - cx, ty = c.centre.y[q] - cy;
    let fx = -ay, fy = ax;
    if (fx * tx + fy * ty < 0) { fx = -fx; fy = -fy; }
    const sx = -fy, sy = fx; // along the rows
    const proj = r.map(([x, y]) => [(x - cx) * sx + (y - cy) * sy, (x - cx) * fx + (y - cy) * fy] as Pt);
    const f0 = Math.min(...proj.map((p) => p[1])), f1 = Math.max(...proj.map((p) => p[1]));
    const depth = f1 - f0;
    const g0 = c.ground(cx + fx * f1, cy + fy * f1);
    const rows = Math.min(48, Math.max(3, Math.floor(depth / 0.85)));
    const rise = Math.min(0.48, 16 / rows);
    blockers.push({ x: cx, y: cy, r: Math.hypot(depth, bestLen) / 2, top: g0 + 1.6 + rows * rise + 2 });
    const at = (u: number, v: number, z: number) => [cx + sx * u + fx * v, z, -(cy + sy * u + fy * v)];
    const front = [fx, 0, -fy];
    const seat = [0.16 + rand() * 0.1, 0.2, 0.27 + rand() * 0.12];
    const grey = [0.34, 0.34, 0.35];
    for (let k = 0; k < rows; k++) {
      const v1 = f1 - (k * depth) / rows, v0 = v1 - depth / rows, mid = (v0 + v1) / 2;
      const cuts: number[] = [];
      for (let i = 0; i < proj.length; i++) {
        const a = proj[i], b = proj[(i + 1) % proj.length];
        if (a[1] > mid !== b[1] > mid) cuts.push(a[0] + ((b[0] - a[0]) * (mid - a[1])) / (b[1] - a[1]));
      }
      cuts.sort((a, b) => a - b);
      const z = g0 + 1.6 + k * rise;
      for (let i = 0; i + 1 < cuts.length; i += 2) {
        const u0 = cuts[i], u1 = cuts[i + 1];
        if (u1 - u0 < 1) continue;
        const ex = { color: k % 2 ? grey : grey.map((x) => x * 0.94) };
        let v = solid.vert(at(u0, v1, z - (k ? rise : 3)), front, 0, 0, ex);
        solid.vert(at(u1, v1, z - (k ? rise : 3)), front, 0, 0, ex);
        solid.vert(at(u1, v1, z), front, 0, 0, ex);
        solid.vert(at(u0, v1, z), front, 0, 0, ex);
        // sx is 90 degrees left of facing, so u0->u1 runs right-to-left seen from the track
        solid.quad(v + 1, v, v + 3, v + 2);
        const es = { color: seat };
        v = solid.vert(at(u0, v1, z), [0, 1, 0], 0, 0, es);
        solid.vert(at(u1, v1, z), [0, 1, 0], 0, 0, es);
        solid.vert(at(u1, v0, z), [0, 1, 0], 0, 0, es);
        solid.vert(at(u0, v0, z), [0, 1, 0], 0, 0, es);
        solid.quad(v + 1, v, v + 3, v + 2);
        if (crowd) {
          const seed = rand(), o = rand() * 9, back = v1 - (depth / rows) * 0.55;
          const e = { aSeed: [seed] };
          const lean = [fx * 0.6, 0.8, -fy * 0.6];
          const p = people.vert(at(u0, back, z), lean, o + u0 / 11, 0, e);
          people.vert(at(u1, back, z), lean, o + u1 / 11, 0, e);
          people.vert(at(u1, back, z + 1.22), lean, o + u1 / 11, 1, e);
          people.vert(at(u0, back, z + 1.22), lean, o + u0 / 11, 1, e);
          people.quad(p + 1, p, p + 3, p + 2);
        }
        if (k === rows - 1) {
          // back wall
          const n = [-fx, 0, fy];
          const w = solid.vert(at(u0, v0, g0 - 1), n, 0, 0, ex);
          solid.vert(at(u1, v0, g0 - 1), n, 0, 0, ex);
          solid.vert(at(u1, v0, z + 1.1), n, 0, 0, ex);
          solid.vert(at(u0, v0, z + 1.1), n, 0, 0, ex);
          solid.quad(w, w + 1, w + 2, w + 3);
        }
        // sloping side panels
        for (const [u, sgn] of [[u0, -1], [u1, 1]] as const) {
          const n = [sx * sgn, 0, -sy * sgn];
          const w = solid.vert(at(u, v0, g0 - 1), n, 0, 0, ex);
          solid.vert(at(u, v1, g0 - 1), n, 0, 0, ex);
          solid.vert(at(u, v1, z), n, 0, 0, ex);
          solid.vert(at(u, v0, z), n, 0, 0, ex);
          solid.quad(w, w + 1, w + 2, w + 3);
        }
      }
    }
  }
  const out = new THREE.Group();
  if (!solid.count) return out;
  const sm = new THREE.Mesh(solid.build(), worldify(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }), W));
  sm.receiveShadow = true;
  sm.name = "stands";
  out.add(sm);
  if (people.count) {
    const mat = worldify(new THREE.MeshStandardMaterial({ map: crowdTexture(), alphaTest: 0.5, roughness: 0.9, side: THREE.DoubleSide }), W, {
      fragmentPars: `varying float vSeed;`,
      vertexPars: `attribute float aSeed; varying float vSeed;`,
      vertex: `vSeed = aSeed;`,
      color: `diffuseColor.rgb *= 0.8 + 0.7 * fract(vSeed * 13.7 + floor(vMapUv.x * 22.0) * 0.618);`,
    });
    const pm = new THREE.Mesh(people.build(), mat);
    pm.receiveShadow = true;
    pm.name = "crowd";
    out.add(pm);
  }
  return out;
}

// --------------------------------------------------------------- barriers

function fenceTexture() {
  const el = document.createElement("canvas");
  el.width = el.height = 128;
  const g = el.getContext("2d")!;
  g.strokeStyle = "rgba(150,155,160,1)";
  g.lineWidth = 3.2;
  for (let i = 0; i <= 128; i += 32) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, 128);
    g.moveTo(0, i);
    g.lineTo(128, i);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(el);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** TV positions shoot through gaps cut in the fence: drop fencing nearer than the subject. */
const CLEAR = `if (length(vW - cameraPosition) < uClear) discard;`;

function buildBarriers(c: CircuitModel, W: WorldUniforms) {
  const rail = new Builder({ aB: 2 });
  const fence = new Builder();
  const posts: number[] = [];
  const P: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
  for (const l of c.file.lines) {
    if (l.k !== "barrier") continue;
    const pts = ring(l.p);
    if (l.p.length >= 8 && Math.hypot(l.p[0] - l.p[l.p.length - 2], l.p[1] - l.p[l.p.length - 1]) < 2) pts.push(pts[0]);
    let run = 0;
    let prev: { lo: number; f: number } | null = null;
    let last: Pt | null = null;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
      const L = Math.hypot(bx - ax, by - ay);
      const steps = Math.max(1, Math.ceil(L / 4));
      for (let k = i ? 1 : 0; k <= steps; k++) {
        const x = ax + ((bx - ax) * k) / steps, y = ay + ((by - ay) * k) / steps;
        const near = c.centre.nearest(x, y, 72);
        let ok = near >= 0;
        if (ok) {
          c.centre.project(x, y, P, near, 3);
          const w = P.lat > 0 ? c.left[near] : c.right[near];
          if (Math.abs(P.lat) < w + 0.4) ok = false; // a gate across the road, or a survey slip
          if (c.pit) {
            const q = c.pit.nearest(x, y, 24);
            if (q >= 0) {
              c.pit.project(x, y, P, q, 3);
              if (Math.abs(P.lat) < 4.6 && P.dist < 8) ok = false;
            }
          }
        }
        if (last) run += Math.hypot(x - last[0], y - last[1]);
        last = [x, y];
        if (!ok) { prev = null; continue; }
        const nx = -(by - ay) / (L || 1), ny = (bx - ax) / (L || 1);
        const z = c.ground(x, y);
        const lo = rail.count;
        for (const [o, h] of [[0.12, -0.2], [0.12, 1.02], [-0.12, 1.02], [-0.12, -0.2]] as const)
          rail.vert([x + nx * o, z + h, -(y + ny * o)], [nx * Math.sign(o), 0, -ny * Math.sign(o)], run, h, { aB: [run, h] });
        const f = fence.count;
        fence.vert([x, z + 1.0, -y], [nx, 0, -ny], run / 0.8, 0);
        fence.vert([x, z + 3.4, -y], [nx, 0, -ny], run / 0.8, 3);
        if (prev) {
          for (const j of [0, 1, 2]) rail.quad(prev.lo + j, prev.lo + j + 1, lo + j + 1, lo + j);
          fence.quad(prev.f, f, f + 1, prev.f + 1);
        }
        prev = { lo, f };
        posts.push(x, y, z);
      }
      if (L < 0.01) prev = null;
    }
  }
  const out = new THREE.Group();
  if (!rail.count) return out;
  const mat = worldify(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.55, metalness: 0.45, color: "#9aa0a6" }), W, {
    vertexPars: `attribute vec2 aB; varying vec2 vB;`,
    vertex: `vB = aB;`,
    fragmentPars: `varying vec2 vB; float corr;`,
    color: `{ float y = vB.y; float lane = fract(y / 0.34); corr = sin(lane * 12.566);
      float gap = smoothstep(0.06, 0.0, abs(lane - 0.0)) + smoothstep(0.94, 1.0, lane);
      vec4 n = texture2D(uNoise, vec2(vB.x * 0.05, y * 0.4));
      float post = smoothstep(0.08, 0.05, abs(fract(vB.x / 2.0) - 0.5) * 2.0);
      float lod = clamp(fwidth(y) * 5.0, 0.0, 1.0);
      vec3 col = vec3(0.47, 0.47, 0.46) * (0.72 + 0.4 * n.g) * (1.0 - 0.45 * gap * (1.0 - lod));
      col *= mix(1.0, 0.92 + 0.08 * corr, 1.0 - lod);
      diffuseColor.rgb = col * (1.0 - 0.2 * post); }`,
    normal: `{ float a = cos(fract(vB.y / 0.34) * 12.566) * (1.0 - clamp(fwidth(vB.y) * 5.0, 0.0, 1.0));
      normal = normalize(normal + (viewMatrix * vec4(0.0, a * 0.38, 0.0, 0.0)).xyz); }`,
  });
  const rm = new THREE.Mesh(rail.build(), mat);
  rm.receiveShadow = true;
  rm.name = "barriers";
  out.add(rm);
  const fm = new THREE.Mesh(
    fence.build(),
    worldify(new THREE.MeshStandardMaterial({ map: fenceTexture(), transparent: true, opacity: 0.55, alphaTest: 0.02, depthWrite: false, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.5 }), W, { color: CLEAR }),
  );
  fm.name = "fence";
  fm.renderOrder = 2;
  out.add(fm);
  const post = new THREE.CylinderGeometry(0.045, 0.045, 3.6, 5, 1, true);
  post.translate(0, 1.7, 0);
  const pm = new THREE.InstancedMesh(post, worldify(new THREE.MeshStandardMaterial({ color: "#7d8388", roughness: 0.5, metalness: 0.7 }), W, { color: CLEAR }), posts.length / 3);
  const mtx = new THREE.Matrix4();
  for (let i = 0; i < posts.length; i += 3) pm.setMatrixAt(i / 3, mtx.makeTranslation(posts[i], posts[i + 2], -posts[i + 1]));
  pm.name = "posts";
  pm.computeBoundingSphere();
  out.add(pm);
  return out;
}

// ------------------------------------------------------------- floodlights

/** Floodlight masts either side of the road. Their spacing is modelled; the light they give is worked out from these spots. */
function buildLamps(c: CircuitModel, W: WorldUniforms, lamps: Lamp[]) {
  const p = c.centre;
  const spots: [number, number, number, number][] = [];
  const H = 27;
  const gap = Math.round(44 / p.step);
  for (let i = 0, k = 0; i < p.n; i += gap, k++) {
    const side = k % 2 ? 1 : -1;
    const w = side > 0 ? c.left[i] : c.right[i], room = side > 0 ? c.roomL[i] : c.roomR[i];
    const lat = side * (w + Math.min(26, Math.max(7, room * 0.9)));
    const x = p.x[i] - p.ty[i] * lat, y = p.y[i] + p.tx[i] * lat;
    const j = p.nearest(x, y, 24);
    if (j >= 0 && Math.hypot(p.x[j] - x, p.y[j] - y) < Math.max(c.left[j], c.right[j]) + 5) continue;
    const z = c.ground(x, y);
    spots.push([x, y, z, Math.atan2(p.y[i] - y, p.x[i] - x)]);
    lamps.push({ p: new THREE.Vector3(x, z + H, -y), aim: new THREE.Vector3(p.x[i], p.z[i], -p.y[i]) });
  }
  const pole = new Builder();
  const add = (g: THREE.BufferGeometry) => {
    const base = pole.count, P = g.getAttribute("position"), N = g.getAttribute("normal"), I = g.getIndex()!;
    for (let i = 0; i < P.count; i++) pole.vert([P.getX(i), P.getY(i), P.getZ(i)], [N.getX(i), N.getY(i), N.getZ(i)]);
    for (let i = 0; i < I.count; i++) pole.idx.push(base + I.getX(i));
  };
  add(new THREE.CylinderGeometry(0.16, 0.36, H, 9, 1, true).translate(0, H / 2, 0));
  add(new THREE.BoxGeometry(1.1, 0.5, 1.1).translate(0, 0.2, 0));
  for (const y of [H - 1.1, H, H + 1.1]) add(new THREE.BoxGeometry(0.14, 0.14, 5.6).translate(0.2, y, 0));
  add(new THREE.BoxGeometry(0.12, 2.6, 0.12).translate(0.2, H, 2.7));
  add(new THREE.BoxGeometry(0.12, 2.6, 0.12).translate(0.2, H, -2.7));
  const lens = new Builder(), box = new THREE.CylinderGeometry(0.36, 0.3, 0.3, 10).rotateZ(-Math.PI / 2 - 0.62);
  for (const y of [H - 1.1, H, H + 1.1]) for (let k = 0; k < 6; k++) {
    add(box.clone().translate(0.42, y, (k - 2.5) * 0.92));
    const d = new THREE.CircleGeometry(0.33, 12).rotateY(Math.PI / 2).rotateZ(-0.62).translate(0.56, y - 0.1, (k - 2.5) * 0.92);
    const base = lens.count, P = d.getAttribute("position"), N = d.getAttribute("normal"), I = d.getIndex()!;
    for (let i = 0; i < P.count; i++) lens.vert([P.getX(i), P.getY(i), P.getZ(i)], [N.getX(i), N.getY(i), N.getZ(i)]);
    for (let i = 0; i < I.count; i++) lens.idx.push(base + I.getX(i));
  }
  const poles = new THREE.InstancedMesh(pole.build(), worldify(new THREE.MeshStandardMaterial({ color: "#7c8288", metalness: 0.7, roughness: 0.45 }), W), spots.length);
  const lamp = new THREE.InstancedMesh(lens.build(), new THREE.MeshBasicMaterial({ color: new THREE.Color(16, 16.8, 18), toneMapped: false, side: THREE.DoubleSide }), spots.length);
  // a soft halo keeps distant banks visible, the way a lens blooms them
  const halo = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    vertexShader: `varying vec2 vU; varying float vK; void main(){ vU = uv * 2.0 - 1.0; vec4 o = viewMatrix * instanceMatrix * vec4(0.6, ${H}.0, 0.0, 1.0);
      vec3 f = normalize((viewMatrix * instanceMatrix * vec4(0.8, -0.58, 0.0, 0.0)).xyz); vK = 0.25 + 0.75 * smoothstep(-0.1, 0.75, dot(f, normalize(-o.xyz)));
      float sz = 7.0 + 0.022 * -o.z; o.xy += position.xy * sz; o.z += 1.5; gl_Position = projectionMatrix * o; }`,
    fragmentShader: `varying vec2 vU; varying float vK; void main(){ float r = length(vU); float a = pow(max(0.0, 1.0 - r), 3.0); gl_FragColor = vec4(vec3(0.82, 0.9, 1.0) * a * vK * 1.5, 1.0); }`,
  }), spots.length);
  const m = new THREE.Matrix4();
  spots.forEach(([x, y, z, a], i) => {
    m.makeRotationY(a).setPosition(x, z, -y);
    for (const im of [poles, lamp, halo]) im.setMatrixAt(i, m);
  });
  for (const im of [poles, lamp]) im.computeBoundingSphere();
  halo.frustumCulled = false;
  halo.renderOrder = 4;
  const g = new THREE.Group();
  g.name = "lamps";
  g.add(poles, lamp, halo);
  return g;
}

export function buildScenery(c: CircuitModel, W: WorldUniforms, q: Quality, night: boolean, sheets: TreeSheets): Scenery {
  const group = new THREE.Group();
  const blockers: Scenery["blockers"] = [];
  const lamps: Lamp[] = [];
  const buildings = buildBuildings(c, W, blockers, { value: night ? 1 : 0.12 });
  const before = blockers.length;
  const stands = buildStands(c, W, blockers, q.crowd);
  const standSpots = blockers.slice(before);
  const barriers = buildBarriers(c, W);
  const trees = new Trees(c, W, q, blockers, sheets);
  group.add(buildings, stands, barriers, trees.group);
  if (night) group.add(buildLamps(c, W, lamps));
  return { group, blockers, stands: standSpots, casters: [buildings, stands, barriers, trees.group], trees, lamps };
}
