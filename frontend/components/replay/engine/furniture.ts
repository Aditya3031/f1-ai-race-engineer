/**
 * Trackside furniture. Barrier lines are mapped. Where fencing, impact walls,
 * boards, marshal posts and spectators go is modelled from the shape of the road
 * and the recorded braking; what the marshals' light panels show is recorded.
 */
import * as THREE from "three";
import { rng, type CircuitModel, type LinePoint } from "@/lib/replay/circuit";
import type { TrackStatus } from "@/lib/replay/types";
import type { Figures } from "./people";
import { ring, type Pt, type Scenery } from "./scenery";
import { Builder, worldify, type WorldUniforms } from "./shared";
import type { Signs } from "./signs";
import type { TrackInfo } from "./track";
import { FIN, frame, type Yard } from "./works";

interface Spot { x: number; y: number; z: number; nx: number; ny: number; run: number; near: number; lat: number; edge: number; hit: boolean; fence: boolean }

/** Walk every mapped barrier in 4 m steps, dropping what stands on the road or in the pit lane. */
function walk(c: CircuitModel): Spot[][] {
  const out: Spot[][] = [], P: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
  for (const l of c.file.lines) {
    if (l.k !== "barrier") continue;
    const pts = ring(l.p);
    if (l.p.length >= 8 && Math.hypot(l.p[0] - l.p[l.p.length - 2], l.p[1] - l.p[l.p.length - 1]) < 2) pts.push(pts[0]);
    let run = 0, cur: Spot[] = [];
    const cutOff = () => { if (cur.length > 1) out.push(cur); cur = []; };
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1], L = Math.hypot(bx - ax, by - ay);
      if (L < 0.01) continue;
      const steps = Math.max(1, Math.ceil(L / 4));
      for (let k = i ? 1 : 0; k <= steps; k++) {
        const x = ax + ((bx - ax) * k) / steps, y = ay + ((by - ay) * k) / steps;
        if (k) run += L / steps;
        const near = c.centre.nearest(x, y, 72);
        if (near < 0) { cutOff(); continue; }
        c.centre.project(x, y, P, near, 3);
        const lat = P.lat, edge = Math.abs(lat) - (lat > 0 ? c.left[near] : c.right[near]);
        let ok = edge >= 0.4; // otherwise a gate across the road, or a survey slip
        if (c.pit) {
          const q = c.pit.nearest(x, y, 24);
          if (q >= 0) { c.pit.project(x, y, P, q, 3); if (Math.abs(P.lat) < 4.6 && P.dist < 8) ok = false; }
        }
        if (!ok) { cutOff(); continue; }
        let nx = -(by - ay) / L, ny = (bx - ax) / L;
        if (nx * (c.centre.x[near] - x) + ny * (c.centre.y[near] - y) < 0) { nx = -nx; ny = -ny; }
        cur.push({ x, y, z: c.ground(x, y), nx, ny, run, near, lat, edge, hit: false, fence: false });
      }
    }
    cutOff();
  }
  return out;
}

function mark(c: CircuitModel, runs: Spot[][], stands: Scenery["stands"]) {
  const p = c.centre;
  // places the public can reach: near stands, mapped paths and streets
  const cell = 16, busy = new Set<number>(), key = (x: number, y: number) => Math.round(x / cell) * 100003 + Math.round(y / cell);
  for (const l of c.file.lines) {
    if (l.k !== "track" && l.k !== "minor" && l.k !== "road") continue;
    for (let i = 0; i + 3 < l.p.length; i += 2) {
      const ax = l.p[i] / 10, ay = l.p[i + 1] / 10, bx = l.p[i + 2] / 10, by = l.p[i + 3] / 10, n = Math.ceil(Math.hypot(bx - ax, by - ay) / cell) + 1;
      for (let k = 0; k <= n; k++) busy.add(key(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n));
    }
  }
  for (const run of runs) {
    const pub = run.map((s) => {
      if (stands.some((b) => Math.hypot(b.x - s.x, b.y - s.y) < b.r + 34)) return true;
      for (const d of [6, 18, 30]) if (busy.has(key(s.x - s.nx * d, s.y - s.ny * d))) return true;
      return false;
    });
    run.forEach((s, i) => {
      for (let j = Math.max(0, i - 6); j <= Math.min(run.length - 1, i + 6); j++) if (pub[j]) { s.fence = true; break; }
      // would a car that runs straight on end up here?
      let votes = 0;
      for (let L = 40; L <= 200; L += 10) {
        const j = p.index(s.near - Math.round(L / p.step)), rx = s.x - p.x[j], ry = s.y - p.y[j];
        const along = rx * p.tx[j] + ry * p.ty[j], off = Math.abs(-rx * p.ty[j] + ry * p.tx[j]);
        if (along > 30 && along < 230 && off < 9 && Math.abs(s.nx * p.tx[j] + s.ny * p.ty[j]) > 0.34) votes++;
      }
      s.hit = votes >= 2 && s.edge > 6;
    });
    const hit = run.map((s) => s.hit);
    run.forEach((s, i) => { s.hit = hit[i] || ((hit[i - 1] || hit[i - 2]) && (hit[i + 1] || hit[i + 2])) || false; });
  }
}

function fenceTexture() {
  const S = 256, el = document.createElement("canvas");
  el.width = el.height = S;
  const g = el.getContext("2d")!;
  // one square metre of 6 cm chain link with tension cables
  g.strokeStyle = "rgba(196,201,206,.9)";
  g.lineWidth = 1.5;
  const p = S / 16;
  for (let i = -16; i <= 32; i++) { g.beginPath(); g.moveTo(i * p, 0); g.lineTo(i * p + S, S); g.moveTo(i * p, S); g.lineTo(i * p + S, 0); g.stroke(); }
  g.strokeStyle = "rgba(170,176,182,1)";
  g.lineWidth = 4;
  for (const y of [0, S / 2, S]) { g.beginPath(); g.moveTo(0, y); g.lineTo(S, y); g.stroke(); }
  const t = new THREE.CanvasTexture(el);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** TV positions shoot through gaps cut in the fence: drop fencing nearer than the subject. */
const CLEAR = `if (length(vW - cameraPosition) < uClear) discard;`;

const RAIL = [[0.1, 0.18], [0.1, 0.34], [0.05, 0.42], [0.1, 0.5], [0.1, 0.66], [0.05, 0.74], [0.1, 0.82], [0.1, 0.98], [0.02, 1.02]] as const;

function buildRails(runs: Spot[][], W: WorldUniforms) {
  const out = new THREE.Group();
  const rail = new Builder({ aB: 2 }), fence = new Builder(), posts: Spot[] = [];
  for (const run of runs) {
    let prev = -1, pf = -1;
    run.forEach((s) => {
      // three W-section rails: a real profile, so each catches the light separately
      const lo = rail.count;
      for (const [o, h] of RAIL) rail.vert([s.x + s.nx * o, s.z + h, -(s.y + s.ny * o)], [s.nx, 0, -s.ny], s.run, h, { aB: [s.run, h] });
      rail.vert([s.x - s.nx * 0.04, s.z + 1.02, -(s.y - s.ny * 0.04)], [0, 1, 0], s.run, 1.02, { aB: [s.run, 1.1] });
      rail.vert([s.x - s.nx * 0.04, s.z - 0.2, -(s.y - s.ny * 0.04)], [-s.nx, 0, s.ny], s.run, 0, { aB: [s.run, 1.1] });
      const m = RAIL.length + 2;
      if (prev >= 0) for (let j = 0; j + 1 < m; j++) rail.quad(prev + j, prev + j + 1, lo + j + 1, lo + j);
      prev = lo;
      if (s.fence) {
        const f = fence.count;
        for (const [o, h, v] of [[-0.12, 1.0, 0], [-0.12, 3.3, 2.3], [0.42, 3.85, 3.05]]) fence.vert([s.x + s.nx * o, s.z + h, -(s.y + s.ny * o)], [s.nx, 0, -s.ny], s.run, v);
        if (pf >= 0) for (const j of [0, 1]) fence.quad(pf + j, f + j, f + j + 1, pf + j + 1);
        pf = f;
        posts.push(s);
      } else pf = -1;
    });
  }
  if (!rail.count) return out;
  const geo = rail.build();
  geo.computeVertexNormals();
  const rm = new THREE.Mesh(geo, worldify(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.58, metalness: 0.12 }), W, {
    vertexPars: `attribute vec2 aB; varying vec2 vB;`,
    vertex: `vB = aB;`,
    fragmentPars: `varying vec2 vB;`,
    color: `{ vec4 n = texture2D(uNoise, vec2(vB.x * 0.05, vB.y * 0.4)), sc = texture2D(uNoise, vec2(vB.x * 0.013, vB.y * 1.7));
      float w = fwidth(vB.x), post = 1.0 - smoothstep(0.05, 0.05 + w, abs(fract(vB.x / 2.0) - 0.5) * 2.0);
      vec3 col = vec3(0.62, 0.6, 0.565) * (0.74 + 0.36 * n.g);
      col = mix(col, vec3(0.055), 0.55 * smoothstep(0.62, 0.8, sc.g) * step(vB.y, 1.05)); // scrapes
      col = mix(col, vec3(0.23, 0.14, 0.09), 0.35 * smoothstep(0.66, 0.9, n.r));
      col *= 1.0 - 0.5 * post * step(vB.y, 0.99);
      col *= 0.45 + 0.55 * smoothstep(0.0, 0.35, vB.y);
      diffuseColor.rgb = col * mix(1.0, 0.8, uWet); }`,
  }));
  rm.receiveShadow = true;
  rm.name = "barriers";
  out.add(rm);
  if (!posts.length) return out;
  const fm = new THREE.Mesh(fence.build(), worldify(new THREE.MeshStandardMaterial({ map: fenceTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.4 }), W, {
    color: `${CLEAR} diffuseColor.a *= 0.92 * mix(0.3, 1.0, smoothstep(0.03, 0.3, abs(dot(normalize(vNormal), normalize(vViewPosition))))); if (diffuseColor.a < 0.02) discard;`,
  }));
  fm.name = "fence";
  fm.renderOrder = 2;
  out.add(fm);
  const post = new Builder();
  const add = (g: THREE.BufferGeometry) => {
    const b = post.count, P = g.getAttribute("position"), N = g.getAttribute("normal"), I = g.getIndex()!;
    for (let i = 0; i < P.count; i++) post.vert([P.getX(i), P.getY(i), P.getZ(i)], [N.getX(i), N.getY(i), N.getZ(i)]);
    for (let i = 0; i < I.count; i++) post.idx.push(b + I.getX(i));
  };
  add(new THREE.BoxGeometry(0.09, 3.6, 0.07).translate(-0.17, 1.5, 0));
  add(new THREE.BoxGeometry(0.08, 0.8, 0.06).rotateZ(-0.78).translate(0.12, 3.56, 0));
  const pm = new THREE.InstancedMesh(post.build(), worldify(new THREE.MeshStandardMaterial({ color: "#8d9398", roughness: 0.45, metalness: 0.75 }), W, {
    color: CLEAR,
    // looking along a fence, hundreds of posts would pile up into a grey slab
    vertex: "{ vec3 o = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz, n = normalize((instanceMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz); float seen = abs(dot(normalize((o - cameraPosition).xz), n.xz)); transformed.xz *= max(smoothstep(0.015, 0.11, seen), smoothstep(60.0, 25.0, distance(o, cameraPosition))); }",
  }), posts.length);
  const m = new THREE.Matrix4();
  posts.forEach((s, i) => pm.setMatrixAt(i, m.makeRotationY(Math.atan2(s.ny, s.nx)).setPosition(s.x, s.z, -s.y)));
  pm.name = "posts";
  pm.computeBoundingSphere();
  out.add(pm);
  return out;
}

/** Marshals' light panels: every one shows the same recorded track-wide state. */
class Panels {
  readonly mesh: THREE.InstancedMesh;
  private u = { uCell: { value: 0 }, uBlink: { value: 0 }, uMap: { value: null as THREE.Texture | null } };
  constructor(at: { p: THREE.Vector3; dir: THREE.Vector3 }[]) {
    const S = 128, el = document.createElement("canvas");
    el.width = S * 6;
    el.height = S;
    const g = el.getContext("2d")!;
    g.fillStyle = "#000";
    g.fillRect(0, 0, S * 6, S);
    const cell = (i: number, f: () => void) => { g.save(); g.translate(i * S, 0); f(); g.restore(); };
    const text = (s: string, px: number) => { g.font = `900 ${px}px Arial, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(s, S / 2, S / 2 + 4, S - 26); };
    cell(1, () => { g.fillStyle = "#0fdc4a"; g.fillRect(8, 8, S - 16, S - 16); });
    cell(2, () => { g.strokeStyle = "#ffc400"; g.lineWidth = 12; g.strokeRect(12, 12, S - 24, S - 24); g.fillStyle = "#fff"; text("SC", 74); });
    cell(3, () => { g.strokeStyle = "#ffc400"; g.lineWidth = 12; g.strokeRect(12, 12, S - 24, S - 24); g.fillStyle = "#fff"; text("VSC", 58); });
    cell(4, () => { g.fillStyle = "#ff1414"; g.fillRect(8, 8, S - 16, S - 16); });
    cell(5, () => { g.fillStyle = "#f4f4f4"; for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) if ((x + y) % 2 === 0) g.fillRect(8 + x * 22.4, 8 + y * 22.4, 22.4, 22.4); });
    const t = new THREE.CanvasTexture(el);
    t.colorSpace = THREE.SRGBColorSpace;
    this.u.uMap.value = t;
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u, toneMapped: false,
      vertexShader: `varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform sampler2D uMap; uniform float uCell, uBlink; varying vec2 vU;
        void main(){ vec3 c = texture2D(uMap, vec2((vU.x + uCell) / 6.0, vU.y)).rgb; vec2 q = fract(vU * 24.0) - 0.5; float lod = clamp(fwidth(vU.x) * 40.0, 0.0, 1.0);
          float dot_ = mix(smoothstep(0.42, 0.28, length(q)) * 1.9, 1.0, lod); gl_FragColor = vec4(vec3(0.006) + c * dot_ * 4.2 * uBlink, 1.0); }`,
    });
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.15, 1.15), mat, at.length);
    const m = new THREE.Matrix4();
    at.forEach(({ p, dir }, i) => this.mesh.setMatrixAt(i, m.lookAt(dir, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).setPosition(p)));
    this.mesh.computeBoundingSphere();
    this.mesh.name = "panels";
    this.mesh.userData.noShadow = true;
  }
  /** `since` = seconds the state has held. A local yellow is not shown: the feed's sector numbers have no map. */
  set(status: TrackStatus, since: number, t: number) {
    const cell = status === "SC" ? 2 : status === "VSC" ? 3 : status === "RED" ? 4 : status === "FINISHED" ? 5 : status === "GREEN" && since < 20 && t > 30 ? 1 : 0;
    this.u.uCell.value = cell;
    this.u.uBlink.value = cell === 1 || cell === 5 ? 1 : Math.sin(t * 9) > -0.2 ? 1 : 0.12;
  }
}

/** Waving national flags; plain cloth colours, drawn in the shader. */
function buildFlags(at: P4[], key: number, W: WorldUniforms) {
  const g = new THREE.PlaneGeometry(2.4, 1.6, 12, 1).translate(1.2, 0, 0);
  const design = key === 7
    ? `c = vU.x < 0.3333 ? vec3(0.012) : vU.x < 0.6667 ? vec3(0.93, 0.68, 0.03) : vec3(0.72, 0.02, 0.03);`
    : key === 14
      ? `{ vec2 q = abs(vU - 0.5) * vec2(1.0, 0.86); c = vec3(0.0, 0.26, 0.08); if (q.x + q.y < 0.40) c = vec3(0.95, 0.72, 0.02); if (length((vU - 0.5) * vec2(1.5, 1.0)) < 0.2) c = vec3(0.01, 0.03, 0.24); }`
      : key === 63
        ? `{ float z = abs(fract(vU.y * 5.0) - 0.5) * 2.0; c = vU.x < 0.26 + 0.10 * (1.0 - z) ? vec3(0.88) : vec3(0.62, 0.01, 0.04); }`
        : `c = mod(floor(vU.x * 8.0) + floor(vU.y * 5.0), 2.0) < 0.5 ? vec3(0.02) : vec3(0.88);`;
  const mat = worldify(new THREE.MeshStandardMaterial({ roughness: 0.85, side: THREE.DoubleSide }), W, {
    vertexPars: `uniform float uTime; varying vec2 vU; varying float vWave;`,
    vertex: `vU = uv; { float ph = uTime * 5.2 + instanceMatrix[3].x * 0.7 - position.x * 2.6; vWave = cos(ph) * uv.x; transformed.z += sin(ph) * 0.24 * uv.x; transformed.y -= uv.x * uv.x * 0.32; }`,
    fragmentPars: `varying vec2 vU; varying float vWave;`,
    color: `{ vec3 c; ${design} diffuseColor.rgb = c * (0.82 + 0.22 * vWave); }`,
    normal: `normal = normalize(normal + vec3(vWave * 0.5, 0.0, 0.0));`,
  });
  const im = new THREE.InstancedMesh(g, mat, at.length), m = new THREE.Matrix4();
  at.forEach(([x, z, y, s], i) => im.setMatrixAt(i, m.makeRotationY(0.7).scale(new THREE.Vector3(s, s, s)).setPosition(x, z, y)));
  im.computeBoundingSphere();
  im.name = "flags";
  im.userData.noShadow = true;
  return im;
}
type P4 = [number, number, number, number];

export interface Furniture { group: THREE.Group; panels: Panels }

export function buildFurniture(c: CircuitModel, info: TrackInfo, W: WorldUniforms, yard: Yard, signs: Signs, figs: Figures, boards: string[], stands: Scenery["stands"], fans: number, night: boolean, blockers: Scenery["blockers"]): Furniture {
  const group = new THREE.Group(), p = c.centre, rand = rng(c.file.key * 13 + 9);
  const runs = walk(c);
  mark(c, runs, stands);
  group.add(buildRails(runs, W));

  // --- impact walls and boards
  const tyres = c.file.key === 7;
  const styles: [string, string, string | undefined][] = c.file.key === 7
    ? [["#c8201f", "#ffffff", undefined], ["#f0c419", "#14161a", "#14161a"], ["#14161a", "#f0c419", "#c8201f"], ["#f4f5f6", "#c8201f", undefined], ["#17315f", "#ffffff", undefined]]
    : c.file.key === 14
      ? [["#12663a", "#ffd935", undefined], ["#ffd935", "#12663a", "#12663a"], ["#f4f5f6", "#17315f", undefined], ["#17315f", "#ffffff", "#ffd935"], ["#14161a", "#ffffff", undefined]]
      : [["#b3141d", "#ffffff", undefined], ["#f4f5f6", "#b3141d", "#b3141d"], ["#14161a", "#ffffff", undefined], ["#e9e2d0", "#57231c", undefined], ["#7c0f18", "#f3e9d8", "#f3e9d8"]];
  const posts: { s: Spot; at: number }[] = [];
  for (const run of runs) {
    for (let i = 0; i + 1 < run.length; i++) {
      const a = run[i], b = run[i + 1], w = yard.at(a.x, a.y);
      if (a.hit && b.hit) {
        const t = (s: Spot, o: number, h: number): [number, number, number] => [s.x + s.nx * o, s.z + h, -(s.y + s.ny * o)];
        const deep = tyres ? 1.5 : 1.0, tall = tyres ? 1.16 : 1.2;
        // left/right as seen from the road
        const flip = (b.x - a.x) * -a.ny + (b.y - a.y) * a.nx < 0, l = flip ? b : a, r = flip ? a : b;
        if (tyres) {
          w.use(Math.floor(a.run / 16) % 3 ? "#1b1c1e" : "#e4e4e0", FIN.tyres, 0.8).face(t(l, deep, -0.1), t(r, deep, -0.1), t(r, deep, tall), t(l, deep, tall), [l.run, 0, r.run, tall]);
          w.use("#1b1c1e", FIN.tyres, 0.85).face(t(l, deep, tall), t(r, deep, tall), t(r, 0.12, tall), t(l, 0.12, tall), [l.run, 0, r.run, deep * 0.4]);
        } else {
          w.use(Math.floor(a.run / 6) % 2 ? "#c22a22" : "#e9eaea", FIN.block, 0.55).face(t(l, deep, -0.1), t(r, deep, -0.1), t(r, deep, tall), t(l, deep, tall), [l.run, 0, r.run, tall]);
          w.face(t(l, deep, tall), t(r, deep, tall), t(r, 0.12, tall), t(l, 0.12, tall), [l.run, 0.7, r.run, 1.0]);
        }
        for (const [s, k] of [[a, i - 1], [b, i + 2]] as const) if (!run[k]?.hit) w.face(t(s, 0, -0.1), t(s, deep, -0.1), t(s, deep, tall), t(s, 0, tall));
      }
    }
    // boards hang in stretches, two spans long
    for (let i = 0; i + 2 < run.length; i += 2) {
      const a = run[i], b = run[i + 2], block = Math.floor(a.run / 72);
      const h = Math.abs(Math.sin(block * 91.7 + run[0].x * 0.13) * 43758.5) % 1;
      if (h > 0.5 || a.hit || run[i + 1].hit || b.hit || a.edge > 40 || a.nx * b.nx + a.ny * b.ny < 0.97) continue;
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 5 || Math.abs(b.z - a.z) > 0.9) continue;
      const [bg, fg, bar] = styles[(block * 7 + Math.floor(h * 40)) % styles.length], text = boards[(block * 3 + Math.floor(h * 90)) % boards.length];
      const s = signs.make(text, bg, fg, 8, bar), flip = (b.x - a.x) * -a.ny + (b.y - a.y) * a.nx < 0, l = flip ? b : a, r = flip ? a : b, o = 0.2;
      const q = (k: Spot, hh: number) => [k.x + a.nx * o, k.z + hh, -(k.y + a.ny * o)];
      signs.patch([q(l, 0.06), q(r, 0.06), q(r, 1.05), q(l, 1.05)], [a.nx, 0, -a.ny], s);
    }
    for (const s of run) if (s.edge < 26 && !s.hit) posts.push({ s, at: s.near * p.step });
  }

  // --- marshal posts about every 260 m, just behind the barrier
  const spots: { p: THREE.Vector3; dir: THREE.Vector3 }[] = [];
  const orange = new THREE.Color("#ef5a12");
  for (let s = 120, side = 1; s < p.length; s += 260, side = -side) {
    const near = posts.filter((k) => Math.abs(k.at - s) < 45).sort((a, b) => Number(Math.sign(b.s.lat) === side) - Number(Math.sign(a.s.lat) === side) || Math.abs(a.at - s) - Math.abs(b.at - s))[0]?.s;
    if (!near) continue;
    const i = near.near, F = frame(near.x, near.y, near.z, [-near.ny, near.nx], [near.nx, near.ny]), w = yard.at(near.x, near.y);
    w.use("#f1f2f2", FIN.paint, 0.5).box(F, 0, 0.55, -2.1, 2.8, 1.1, 0.08);
    w.box(F, 0, 0.5, -1.6, 2.8, 0.1, 2.0);
    w.use("#ef5a12", FIN.paint, 0.5).box(F, 0, 2.75, -1.5, 3.1, 0.1, 2.2);
    w.use("#6b7176", FIN.paint, 0.4, 0.6);
    for (const u of [-1.35, 1.35]) for (const d of [-2.4, -0.6]) w.box(F, u, 1.1, d, 0.07, 3.3, 0.07);
    for (const u of [-0.7, 0.6]) { const [x, z, y] = F(u, 0.55, -1.25 - rand() * 0.4); figs.add(x, -y, z, rand(), orange); }
    // the panel looks back at the cars coming towards it
    const dir = new THREE.Vector3(-p.tx[i] * 0.86 + near.nx * 0.5, 0, p.ty[i] * 0.86 - near.ny * 0.5).normalize(), [x, z, y] = F(2.3, 2.35, -0.35), at = new THREE.Vector3(x, z, y);
    w.use("#17181a", FIN.paint, 0.5);
    const side3 = new THREE.Vector3(dir.z, 0, -dir.x).multiplyScalar(0.66);
    w.slab(at.toArray(), side3.toArray(), [0, 0.66, 0], [dir.x * 0.06, 0, dir.z * 0.06]);
    w.bar([x, z - 2.6, y], [x, z - 0.6, y], 0.1);
    spots.push({ p: at.addScaledVector(dir, 0.075), dir });
    blockers.push({ x: near.x - near.nx * 1.2, y: near.y - near.ny * 1.2, r: 2.6, top: near.z + 3 });
  }
  const panels = new Panels(spots);
  group.add(panels.mesh);

  // --- distance boards before the hard stops
  const stepN = (m: number) => Math.round(m / p.step);
  for (let i = 0; i < p.n; i++) {
    if (!(info.braking[i] > 0.5 && info.braking[(i - 1 + p.n) % p.n] <= 0.5)) continue;
    let e = -1;
    for (let j = 0; j < stepN(190); j++) if (Math.abs(p.k[(i + j) % p.n]) > 0.009) { e = i + j; break; }
    if (e < 0 || (e - i) * p.step < 45) continue;
    const side = p.k[p.index(e + stepN(12))] > 0 ? -1 : 1;
    for (const d of [50, 100, 150, 200]) {
      const j = p.index(e - stepN(d)), wd = side > 0 ? c.left[j] : c.right[j], lat = side * (wd + Math.min(3.2, Math.max(1.7, (side > 0 ? c.roomL[j] : c.roomR[j]) * 0.6)));
      if (Math.abs(p.k[j]) > 0.004) continue;
      const x = p.x[j] - p.ty[j] * lat, y = p.y[j] + p.tx[j] * lat, F = frame(x, y, Math.max(c.ground(x, y), p.z[j] - 0.3), [p.ty[j], -p.tx[j]], [-p.tx[j], -p.ty[j]]), w = yard.at(x, y);
      w.use("#f2f2f0", FIN.paint, 0.5).box(F, 0, 1.05, 0, 0.95, 0.85, 0.05);
      w.use("#565b61", FIN.paint, 0.5).box(F, 0, 1.05, -0.04, 0.97, 0.87, 0.03);
      w.use("#3b3e42", FIN.paint, 0.5).box(F, 0, 0.3, 0, 0.09, 0.8, 0.05);
      signs.hang(F, signs.make(String(d), "#f2f2f0", "#101214", 1.12), -0.45, 0.65, 0.035, 0.9, 0.8);
    }
  }

  // --- people on the banks behind the fence, where the ground is open
  const cls = W.uClass.value as THREE.DataTexture | null;
  const cover = (x: number, y: number) => {
    if (!cls) return [0, 0, 0];
    const r = W.uClassRect.value, { width, height, data } = cls.image as { width: number; height: number; data: Uint8Array };
    const i = Math.floor((x - r.x) * r.z * width), j = Math.floor((-y - r.y) * r.w * height), q = (j * width + i) * 4;
    return i < 0 || j < 0 || i >= width || j >= height ? [255, 0, 0] : [data[q], data[q + 1], data[q + 2]];
  };
  if (c.biome !== "desert") {
    const open: { s: Spot; k: number }[] = [];
    for (const run of runs) run.forEach((s) => { if (s.fence && s.edge < 34 && !stands.some((b) => Math.hypot(b.x - s.x, b.y - s.y) < b.r + 6)) open.push({ s, k: Math.abs(Math.sin(Math.floor(s.near * p.step / 46) * 12.9 + Math.sign(s.lat)) * 43758.5) % 1 }); });
    const busy = open.filter((o) => o.k < 0.5), each = busy.length ? Math.min(16, fans / busy.length) : 0;
    for (const { s } of busy) for (let i = 0; i < each; i++) {
      const d = 2.2 + rand() ** 1.5 * 17, a = (rand() - 0.5) * 4.4, x = s.x - s.nx * d - s.ny * a, y = s.y - s.ny * d + s.nx * a;
      const [gr, pv, wd] = cover(x, y);
      if (gr > 90 || pv > 170 || wd > 120 || (c.pit && c.pit.nearest(x, y, 24) >= 0)) continue;
      const near = p.nearest(x, y, 48);
      if (near >= 0 && Math.hypot(p.x[near] - x, p.y[near] - y) < Math.max(c.left[near], c.right[near]) + 7) continue;
      figs.add(x, y, c.ground(x, y) - 0.05, rand(), null, 0.98);
    }
    // a few marquees and parasols among them
    for (let i = 0; i < busy.length; i += 23) {
      const s = busy[i].s, x = s.x - s.nx * 21, y = s.y - s.ny * 21, [gr, pv, wd] = cover(x, y);
      if (gr > 90 || wd > 90 || pv > 170 || (c.pit && c.pit.nearest(x, y, 48) >= 0)) continue;
      const F = frame(x, y, c.ground(x, y), [-s.ny, s.nx], [s.nx, s.ny]), w = yard.at(x, y), top = 3.9;
      w.use(["#f3f2ee", "#f3f2ee", "#c8322a", "#ef7d1a"][Math.floor(rand() * 4)], FIN.fabric, 0.8);
      const k: [number, number][] = [[-2.5, -2.5], [2.5, -2.5], [2.5, 2.5], [-2.5, 2.5]];
      k.forEach(([a, b], j) => {
        const [e, f] = k[(j + 1) % 4];
        w.face(F(a, 2.3, b), F(e, 2.3, f), F(e * 0.02, top, f * 0.02), F(a * 0.02, top, b * 0.02));
        w.face(F(a, 2.05, b), F(e, 2.05, f), F(e, 2.32, f), F(a, 2.32, b));
        w.bar(F(a, -0.3, b), F(a, 2.3, b), 0.06);
      });
    }
  }

  // --- flags along the stands
  const flags: P4[] = [];
  for (const b of stands) {
    const n = Math.min(10, Math.max(2, Math.round(b.r / 12))), q = p.nearest(b.x, b.y, 260);
    if (q < 0) continue;
    const dx = p.x[q] - b.x, dy = p.y[q] - b.y, l = Math.hypot(dx, dy) || 1;
    for (let i = 0; i < n; i++) {
      const u = ((i + 0.5) / n - 0.5) * b.r * 1.7, k = Math.min(l - 14, b.r * 0.5 + 5), x = b.x + (dx / l) * k - (dy / l) * u, y = b.y + (dy / l) * k + (dx / l) * u;
      const j = p.nearest(x, y, 48);
      if (k < 4 || (j >= 0 && Math.hypot(p.x[j] - x, p.y[j] - y) < Math.max(c.left[j], c.right[j]) + 8)) continue;
      const z = c.ground(x, y);
      yard.at(x, y).use("#e9ebec", FIN.paint, 0.35, 0.5).tube([x, z - 0.3, -y], [x, z + 8.6, -y], 0.07, 6, 0.04);
      flags.push([x, z + 7.7, -y, 1]);
    }
  }
  if (flags.length) group.add(buildFlags(flags, c.file.key, W));
  void night;
  return { group, panels };
}
