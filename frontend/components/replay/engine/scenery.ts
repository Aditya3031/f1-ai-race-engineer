/**
 * Everything standing beside the road. Footprints of buildings, grandstands,
 * barriers and woodland are mapped (OpenStreetMap); heights, facades, crowds and
 * individual trees are modelled to fit them.
 */
import * as THREE from "three";
import { rng, type CircuitModel, type LinePoint } from "@/lib/replay/circuit";
import { Builder, worldify, type WorldUniforms } from "./shared";
import type { Quality } from "./quality";

export interface Scenery {
  group: THREE.Group;
  /** solid things a camera should not sit inside: x, y, radius, top */
  blockers: { x: number; y: number; r: number; top: number }[];
  /** objects that cast into the distant shadow map */
  casters: THREE.Object3D[];
  stands: { x: number; y: number; r: number }[];
  trees: Trees;
  lampHeads: THREE.Vector3[];
}

type Pt = [number, number];
const ring = (p: number[]): Pt[] => {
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

// ------------------------------------------------------------------ trees

type Kind = "broadleaf" | "conifer" | "palm";

function leafTexture(kind: Kind) {
  const S = 512;
  const el = document.createElement("canvas");
  el.width = el.height = S;
  const g = el.getContext("2d")!;
  g.scale(2, 2); // drawn in a 256 unit space
  const rand = rng(kind.length * 11);
  if (kind === "palm") {
    g.strokeStyle = "#5d6b34";
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(8, 128);
    g.quadraticCurveTo(130, 110, 250, 132);
    g.stroke();
    for (let i = 0; i < 70; i++) {
      const x = 18 + i * 3.3, y = 124, L = 70 * Math.sin((i / 70) * 2.6 + 0.4);
      for (const s of [-1, 1]) {
        g.strokeStyle = `hsl(${78 + rand() * 14} ${34 + rand() * 14}% ${22 + rand() * 14}%)`;
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + 26, y + s * L * (0.8 + rand() * 0.3));
        g.stroke();
      }
    }
  } else {
    const n = kind === "conifer" ? 2600 : 3000;
    for (let i = 0; i < n; i++) {
      // leaves gather in sprays, leaving ragged gaps at the rim
      const id = (i * 7) % 90, spray = i >= 90, a0 = Math.sin(id * 12.9898) * 43758.5, r0 = Math.sqrt(Math.abs(Math.sin(id * 78.233) * 437.5) % 1) * 96;
      const a1 = rand() * 6.283, r1 = Math.sqrt(rand()) * 27 * (spray ? 1 : 0);
      const ex = Math.cos(a0) * r0 + Math.cos(a1) * r1, ey = Math.sin(a0) * r0 + Math.sin(a1) * r1;
      const a = Math.atan2(ey, ex), r = Math.hypot(ex, ey);
      const x = 128 + Math.cos(a) * r, y = 128 + Math.sin(a) * r;
      const l = 15 + rand() * 17 + (1 - y / 256) * 12;
      g.fillStyle = kind === "conifer" ? `hsl(${104 + rand() * 24} ${24 + rand() * 12}% ${l * 0.62}%)` : `hsl(${76 + rand() * 24} ${28 + rand() * 16}% ${l * 0.84}%)`;
      g.save();
      g.translate(x, y);
      g.rotate(rand() * 6.283);
      g.beginPath();
      if (kind === "conifer") g.ellipse(0, 0, 9, 1.1, 0, 0, 7);
      else g.ellipse(0, 0, 2.6 + rand() * 2.2, 1.6 + rand(), 0, 0, 7);
      g.fill();
      g.restore();
    }
  }
  const t = new THREE.CanvasTexture(el);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A tree of leaf cards with crown-shaped normals, about 1 unit tall. */
function treeGeometry(kind: Kind, cards: number, seed: number) {
  const b = new Builder({ aLeaf: 1 });
  const rand = rng(seed);
  const sides = 6;
  const trunkTop = kind === "palm" ? 0.8 : 0.55, rad = kind === "palm" ? 0.02 : 0.018;
  for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    b.vert([c * rad * 1.5, -0.04, s * rad * 1.5], [c, 0, s], 0, 0, { aLeaf: [0] });
    b.vert([c * rad * 0.7, trunkTop, s * rad * 0.7], [c, 0, s], 0, 0, { aLeaf: [0] });
    if (i < sides) b.quad(i * 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const card = (o: THREE.Vector3, u: THREE.Vector3, v: THREE.Vector3, nc: THREE.Vector3) => {
    const base = b.count;
    for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = o.clone().addScaledVector(u, s).addScaledVector(v, t);
      const n = p.clone().sub(nc).normalize();
      b.vert(p.toArray(), n.toArray(), (s + 1) / 2, (t + 1) / 2, { aLeaf: [1] });
    }
    b.quad(base, base + 1, base + 2, base + 3);
  };
  if (kind === "palm") {
    for (let i = 0; i < cards; i++) {
      const a = (i / cards) * Math.PI * 2 + rand() * 0.3, droop = -0.35 + rand() * 0.75;
      const dir = new THREE.Vector3(Math.cos(a) * Math.cos(droop), Math.sin(droop), Math.sin(a) * Math.cos(droop));
      const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
      card(new THREE.Vector3(0, trunkTop, 0).addScaledVector(dir, 0.19), dir.clone().multiplyScalar(0.2), side.multiplyScalar(0.08), new THREE.Vector3(0, trunkTop - 0.25, 0));
    }
  } else {
    for (let i = 0; i < cards; i++) {
      const f = (i + 0.5) / cards;
      let y: number, r: number, size: number;
      if (kind === "conifer") {
        y = 0.14 + f * 0.84;
        r = (1 - f) * 0.17 + 0.006;
        size = 0.055 + (1 - f) * 0.075;
      } else {
        const k = 1 - 2 * f;
        y = 0.62 + k * 0.29;
        r = Math.sqrt(Math.max(0, 1 - k * k)) * 0.25 * (0.72 + rand() * 0.38);
        size = 0.12 + rand() * 0.05;
      }
      const a = i * 2.39996;
      const o = new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
      const nrm = new THREE.Vector3(Math.cos(a) * (0.6 + rand() * 0.5), (rand() - 0.35) * 1.1, Math.sin(a) * (0.6 + rand() * 0.5)).normalize();
      const u = new THREE.Vector3(0, 1, 0).cross(nrm).normalize(), v = nrm.clone().cross(u);
      if (kind === "conifer") { u.multiplyScalar(size * 1.35); v.multiplyScalar(size * 0.72); } else { u.multiplyScalar(size); v.multiplyScalar(size); }
      card(o, u, v, new THREE.Vector3(0, kind === "conifer" ? y - 0.05 : 0.5, 0));
    }
  }
  return b.build();
}

function leafMaterial(kind: Kind, W: WorldUniforms) {
  const mat = new THREE.MeshStandardMaterial({ map: leafTexture(kind), alphaTest: 0.42, roughness: 0.85, side: THREE.DoubleSide });
  return worldify(mat, W, {
    vertexPars: `attribute float aLeaf; varying float vLeaf; varying float vCrown;`,
    vertex: `vLeaf = aLeaf; vCrown = position.y;`,
    fragmentPars: `varying float vLeaf; varying float vCrown;`,
    color: `if (vLeaf < 0.5) { diffuseColor = vec4(0.10, 0.075, 0.055, 1.0); }
      else { diffuseColor.a = clamp((diffuseColor.a - 0.42) / max(fwidth(diffuseColor.a), 0.0001) + 0.5, 0.0, 1.0) > 0.5 ? 1.0 : 0.0;
        vec4 n = texture2D(uNoise, vW.xz * 0.013); diffuseColor.rgb *= mix(vec3(0.75, 0.82, 0.8), vec3(1.28, 1.12, 0.86), n.r) * (0.45 + 0.75 * smoothstep(0.2, 0.95, vCrown)); }`,
    // keep crown normals facing outwards on both sides of a card, then let light bleed through leaves
    normal: `if (vLeaf > 0.5) { normal = normalize(vNormal); }`,
    emissive: `if (vLeaf > 0.5) { float back = pow(max(dot(normalize(vW - cameraPosition), uSunDir), 0.0), 3.0); totalEmissiveRadiance += diffuseColor.rgb * back * 0.35 * (1.0 - uFlood) * farShadow(vW + vec3(0.0, 0.6, 0.0)); }`,
  });
}

/** Trees in ~120 m cells: detailed near the camera, light cards further out. */
export class Trees {
  readonly group = new THREE.Group();
  readonly count: number;
  /** tree-top height by terrain cell, for camera sightlines */
  readonly canopy: Float32Array;
  private cells: { x: number; z: number; near: THREE.InstancedMesh[]; far: THREE.InstancedMesh[] }[] = [];

  constructor(c: CircuitModel, W: WorldUniforms, q: Quality, blockers: Scenery["blockers"]) {
    const kinds: Kind[] = c.biome === "desert" ? ["palm", "broadleaf"] : c.biome === "temperate" ? ["conifer", "broadleaf"] : ["broadleaf", "palm"];
    const near = kinds.map((k) => [treeGeometry(k, k === "palm" ? 18 : 64, 3), treeGeometry(k, k === "palm" ? 15 : 52, 9)]);
    const far = kinds.map((k) => treeGeometry(k, k === "palm" ? 8 : 13, 4));
    // fewer cards must each cover more
    far.forEach((g, i) => { if (kinds[i] !== "palm") inflate(g, kinds[i] === "conifer" ? 1.75 : 1.65); });
    const mats = kinds.map((k) => leafMaterial(k, W));
    const placed = this.place(c, q.trees, kinds, blockers);
    this.count = placed.length;
    this.canopy = new Float32Array(c.grid.n * c.grid.m);
    for (const t of placed) {
      const i = Math.round((t.x - c.grid.x0) / c.grid.step), j = Math.round((t.y - c.grid.y0) / c.grid.step);
      if (i >= 0 && j >= 0 && i < c.grid.n && j < c.grid.m) this.canopy[j * c.grid.n + i] = Math.max(this.canopy[j * c.grid.n + i], t.z + t.h);
    }
    const buckets = new Map<string, typeof placed>();
    const CELL = 120;
    for (const t of placed) {
      const key = `${Math.floor(t.x / CELL)},${Math.floor(t.y / CELL)}`;
      const list = buckets.get(key);
      if (list) list.push(t);
      else buckets.set(key, [t]);
    }
    const m = new THREE.Matrix4(), rot = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (const [key, list] of buckets) {
      const [cx, cy] = key.split(",").map((v) => (Number(v) + 0.5) * CELL);
      const cell = { x: cx, z: -cy, near: [] as THREE.InstancedMesh[], far: [] as THREE.InstancedMesh[] };
      kinds.forEach((_, k) => {
        const mine = list.filter((t) => t.kind === k);
        if (!mine.length) return;
        const make = (geo: THREE.BufferGeometry, items: typeof mine) => {
          if (!items.length) return null;
          const im = new THREE.InstancedMesh(geo, mats[k], items.length);
          items.forEach((t, i) => {
            m.compose(new THREE.Vector3(t.x, t.z, -t.y), rot.setFromAxisAngle(up, t.a), new THREE.Vector3(t.h * t.w, t.h, t.h * t.w));
            im.setMatrixAt(i, m);
          });
          im.computeBoundingSphere();
          im.receiveShadow = false;
          this.group.add(im);
          return im;
        };
        const a = make(near[k][0], mine.filter((_, i) => i % 2 === 0)), b = make(near[k][1], mine.filter((_, i) => i % 2 === 1));
        const f = make(far[k], mine);
        if (a) cell.near.push(a);
        if (b) cell.near.push(b);
        if (f) cell.far.push(f);
      });
      this.cells.push(cell);
    }
    this.group.name = "trees";
  }

  private place(c: CircuitModel, max: number, kinds: Kind[], blockers: Scenery["blockers"]) {
    const rand = rng(c.file.key + 1);
    const P: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
    const out: { x: number; y: number; z: number; h: number; w: number; a: number; kind: number; d: number }[] = [];
    const clear = (x: number, y: number) => {
      const i = c.centre.nearest(x, y, 48);
      let d = 999;
      if (i >= 0) {
        c.centre.project(x, y, P, i, 3);
        d = P.dist;
        if (d < Math.max(c.left[i], c.right[i]) + 14) return -1;
      }
      if (c.pit) {
        const j = c.pit.nearest(x, y, 48);
        if (j >= 0 && Math.hypot(c.pit.x[j] - x, c.pit.y[j] - y) < 24) return -1;
      }
      for (const b of blockers) if ((b.x - x) ** 2 + (b.y - y) ** 2 < b.r * b.r * 0.7) return -1;
      return d;
    };
    const woods = c.file.areas.filter((a) => a.k === "wood" || a.k === "scrub").map((a) => {
      const r = ring(a.p);
      const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
      return { r, scrub: a.k === "scrub", x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    });
    const paved = c.file.areas.filter((a) => a.k === "paved" || a.k === "water" || a.k === "gravel").map((a) => ring(a.p));
    const base = c.biome === "temperate" ? 17 : c.biome === "desert" ? 6.5 : 11;
    let space = 5.5;
    const area = woods.reduce((s, w) => s + (w.x1 - w.x0) * (w.y1 - w.y0) * 0.55, 0);
    space = Math.max(space, Math.sqrt(area / max) * 0.75);
    for (const w of woods) {
      const gap = w.scrub ? space * 1.5 : space;
      for (let y = w.y0; y <= w.y1; y += gap)
        for (let x = w.x0; x <= w.x1; x += gap) {
          const px = x + (rand() - 0.5) * gap * 0.95, py = y + (rand() - 0.5) * gap * 0.95;
          const roll = rand(), r2 = rand(), r3 = rand(), r4 = rand();
          if (!inside(w.r, px, py)) continue;
          const d = clear(px, py);
          if (d < 0) continue;
          if (d === 999 && c.centre.nearest(px, py, 400) < 0 && roll > 0.35) continue;
          const conifer = Math.sin(px * 0.011 + py * 0.007) + Math.sin(py * 0.013) * 0.7 + r2 * 1.2 > 0.6;
          const h = base * (w.scrub ? 0.38 : 1) * (0.68 + 0.6 * r3);
          out.push({ x: px, y: py, z: c.ground(px, py), h, w: 0.85 + r4 * 0.4, a: r2 * 6.28, kind: conifer ? 0 : 1, d });
        }
    }
    // Lone trees on open grass; mapped as grass, so their spots are modelled.
    const lone = c.biome === "desert" ? 260 : 700;
    const { x0, y0, step, n, m } = c.grid;
    for (let i = 0; i < lone * 3 && lone > 0; i++) {
      const x = x0 + rand() * (n - 1) * step, y = y0 + rand() * (m - 1) * step;
      const r2 = rand(), r3 = rand(), r4 = rand();
      if (i % 3) continue;
      if (clear(x, y) < 0 || paved.some((r) => inside(r, x, y))) continue;
      out.push({ x, y, z: c.ground(x, y), h: base * (0.45 + 0.4 * r3), w: 1 + r4 * 0.4, a: r2 * 6.28, kind: c.biome === "desert" ? (r2 > 0.3 ? 0 : 1) : 1, d: 999 });
    }
    if (out.length > max) {
      const keep = max / out.length;
      return out.filter((t) => t.d < 60 || rand() < keep);
    }
    void kinds;
    return out;
  }

  update(cam: THREE.Vector3, reach: number) {
    for (const cell of this.cells) {
      const d = Math.hypot(cell.x - cam.x, cell.z - cam.z);
      const near = d < reach;
      for (const m of cell.near) m.visible = near;
      for (const m of cell.far) m.visible = !near;
    }
  }
}

function inflate(g: THREE.BufferGeometry, k: number) {
  const p = g.getAttribute("position") as THREE.BufferAttribute, leaf = g.getAttribute("aLeaf");
  for (let i = 0; i < p.count; i += 1) {
    if (!leaf.getX(i)) continue;
    const q = i - ((i - firstLeaf(leaf)) % 4);
    let cx = 0, cy = 0, cz = 0;
    if (i === q) {
      for (let j = 0; j < 4; j++) { cx += p.getX(q + j) / 4; cy += p.getY(q + j) / 4; cz += p.getZ(q + j) / 4; }
      for (let j = 0; j < 4; j++) p.setXYZ(q + j, cx + (p.getX(q + j) - cx) * k, cy + (p.getY(q + j) - cy) * k, cz + (p.getZ(q + j) - cz) * k);
    }
  }
}
const firstLeaf = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
  let i = 0;
  while (i < a.count && !a.getX(i)) i++;
  return i;
};

// ------------------------------------------------------------- floodlights

function buildLamps(c: CircuitModel, W: WorldUniforms, heads: THREE.Vector3[]) {
  const p = c.centre;
  const spots: [number, number, number, number][] = [];
  const gap = Math.round(56 / p.step);
  for (let i = 0; i < p.n; i += gap) {
    const side = c.roomL[i] > c.roomR[i] ? 1 : -1;
    const w = side > 0 ? c.left[i] : c.right[i], room = side > 0 ? c.roomL[i] : c.roomR[i];
    const lat = side * (w + Math.min(24, Math.max(6, room * 0.9)));
    const x = p.x[i] - p.ty[i] * lat, y = p.y[i] + p.tx[i] * lat;
    const j = p.nearest(x, y, 24);
    if (j >= 0 && Math.hypot(p.x[j] - x, p.y[j] - y) < Math.max(c.left[j], c.right[j]) + 4) continue;
    spots.push([x, y, c.ground(x, y), Math.atan2(p.y[i] - y, p.x[i] - x)]);
  }
  const H = 26;
  const pole = new THREE.CylinderGeometry(0.14, 0.32, H, 7, 1, true).translate(0, H / 2, 0);
  const head = new THREE.BoxGeometry(0.5, 1.5, 5.4).translate(0.5, H, 0);
  const poles = new THREE.InstancedMesh(pole, worldify(new THREE.MeshStandardMaterial({ color: "#8a9096", metalness: 0.6, roughness: 0.5 }), W), spots.length);
  const lamp = new THREE.InstancedMesh(head, new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 9.6, 10.5), toneMapped: false }), spots.length);
  const m = new THREE.Matrix4();
  spots.forEach(([x, y, z, a], i) => {
    m.makeRotationY(a).setPosition(x, z, -y);
    poles.setMatrixAt(i, m);
    lamp.setMatrixAt(i, m);
    heads.push(new THREE.Vector3(x, z + H, -y));
  });
  poles.computeBoundingSphere();
  lamp.computeBoundingSphere();
  const g = new THREE.Group();
  g.add(poles, lamp);
  return g;
}

export function buildScenery(c: CircuitModel, W: WorldUniforms, q: Quality, night: boolean): Scenery {
  const group = new THREE.Group();
  const blockers: Scenery["blockers"] = [];
  const lampHeads: THREE.Vector3[] = [];
  const buildings = buildBuildings(c, W, blockers, { value: night ? 1 : 0.12 });
  const before = blockers.length;
  const stands = buildStands(c, W, blockers, q.crowd);
  const standSpots = blockers.slice(before);
  const barriers = buildBarriers(c, W);
  const trees = new Trees(c, W, q, blockers);
  group.add(buildings, stands, barriers, trees.group);
  if (night) group.add(buildLamps(c, W, lampHeads));
  return { group, blockers, stands: standSpots, casters: [buildings, stands, barriers, trees.group], trees, lampHeads };
}
