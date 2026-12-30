/**
 * Woodland. Where the woods are is mapped; each tree's spot, kind and height is
 * modelled to fill them.
 *
 * Firs and broadleaf trees are cards that always face the camera and show one of
 * eight compass views (at two heights) rendered from photo-scanned CC0 models by
 * scripts/bake_trees.html. The sheet carries surface direction and sky light as
 * well as colour, so the cards take the sun, dusk and floodlights like the rest.
 */
import * as THREE from "three";
import { rng, type CircuitModel, type LinePoint } from "@/lib/replay/circuit";
import { Builder, worldify, type WorldUniforms } from "./shared";
import type { Quality } from "./quality";
import { inside, ring, type Scenery } from "./scenery";

export interface TreeSheets { colour: THREE.Texture; normal: THREE.Texture }

export async function loadTreeSheets(full: boolean): Promise<TreeSheets> {
  const read = async (file: string, max: number) => {
    const r = await fetch(`/replay/surfaces/${file}.webp`);
    if (!r.ok) throw new Error(`Tree sheet ${file} is missing (${r.status})`);
    const blob = await r.blob();
    const opt: ImageBitmapOptions = { colorSpaceConversion: "none", premultiplyAlpha: "none", imageOrientation: "none" };
    const t = new THREE.Texture(await createImageBitmap(blob, max ? { ...opt, resizeWidth: max, resizeHeight: max, resizeQuality: "high" } : opt));
    t.flipY = false;
    t.premultiplyAlpha = false;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = 2;
    t.needsUpdate = true;
    return t;
  };
  const [colour, normal] = await Promise.all([read("trees_c", full ? 0 : 2048), read("trees_n", full ? 0 : 1024)]);
  colour.colorSpace = THREE.SRGBColorSpace;
  return { colour, normal };
}

/** Sheet rows: tall oak, spreading oak, two firs; and how wide each view reaches as a share of tree height. */
const REACH = [0.671, 0.878, 0.53, 0.53];

const CARD_PARS = /* glsl */ `
  attribute vec4 iT; attribute vec4 iR; varying vec2 vSheet; varying vec3 vRt, vUp, vFw; varying vec4 vTree;
  void card(vec2 corner, vec3 view, out vec3 pos){
    float H = iT.w, half_ = iR.w * H;
    vec3 c = vec3(iT.x, iT.y + H * 0.5, iT.z);
    vec3 to = dot(view, view) > 0.0 ? view : cameraPosition - c;
    float flat_ = max(length(to.xz), 1e-4), az = atan(to.x, to.z), el = clamp(atan(to.y, flat_), -0.15, 1.35);
    float v = mod(floor((az - iR.y) / 0.7853982 + 0.5), 8.0);
    float up = step(0.42, el);
    vRt = vec3(cos(az), 0.0, -sin(az));
    vFw = vec3(sin(az) * cos(el), sin(el), cos(az) * cos(el));
    vUp = cross(vFw, vRt);
    vec2 uv01 = vec2(corner.x * 0.5 + 0.5, 0.5 - corner.y * 0.5);
    vSheet = (vec2(v, iR.x * 2.0 + up) + uv01) / 8.0;
    vTree = vec4(uv01, iR.z, H);
    float sway = sin(uTime * 1.1 + iT.x * 0.3) * 0.006 * H * (corner.y * 0.5 + 0.5);
    pos = c + (vRt * (corner.x + sway / half_) + vUp * corner.y) * half_;
  }`;

function cardMaterial(sheets: TreeSheets, W: WorldUniforms) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.92, side: THREE.DoubleSide });
  return worldify(m, W, {
    uniforms: { uSheet: { value: sheets.colour }, uSheetN: { value: sheets.normal } },
    vertexPars: `uniform float uTime;${CARD_PARS}`,
    vertex: `card(position.xy, vec3(0.0), transformed);`,
    fragmentPars: `uniform sampler2D uSheet, uSheetN; varying vec2 vSheet; varying vec3 vRt, vUp, vFw; varying vec4 vTree; vec3 tN;`,
    color: `
      vec4 tx = texture2D(uSheet, vSheet);
      float a = clamp((tx.a - 0.36) / max(fwidth(tx.a), 0.0001) + 0.5, 0.0, 1.0);
      if (a < dither()) discard;
      tN = texture2D(uSheetN, vSheet).rgb;
      vec4 n = texture2D(uNoise, vW.xz * 0.0065);
      // season and species vary from stand to stand and tree to tree
      vec3 tint = mix(vec3(0.72, 0.9, 0.74), vec3(1.5, 1.22, 0.78), clamp(n.r * 0.7 + vTree.z * 0.5 - 0.1, 0.0, 1.0));
      diffuseColor = vec4(tx.rgb * tint * 1.25 * (0.3 + 1.15 * tN.b), a);`,
    normal: `{ vec2 r = tN.rg * 2.0 - 1.0; vec2 b = vTree.xy * 2.0 - 1.0;
      vec3 l = vec3(r * 0.8 + vec2(b.x, -b.y) * 0.75, 0.0); l.z = sqrt(max(0.12, 1.0 - dot(l.xy, l.xy) * 0.6));
      normal = normalize((viewMatrix * vec4(vRt * l.x + vUp * l.y + vFw * l.z, 0.0)).xyz); }`,
    emissive: `{ float back = pow(max(dot(normalize(vW - cameraPosition), uSunDir), 0.0), 3.0); totalEmissiveRadiance += diffuseColor.rgb * back * tN.b * 0.6 * (1.0 - uFlood) * farShadow(vW + uSunDir * 7.0); }`,
    shadowAt: `vW + uSunDir * min(7.0, vTree.w * 0.4)`,
  });
}

/** Cards turned to the sun, for the distant shadow map. */
function cardShadow(sheets: TreeSheets) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide, colorWrite: false,
    uniforms: { uSheet: { value: sheets.colour }, uDir: { value: new THREE.Vector3(0, 1, 0) }, uTime: { value: 0 } },
    vertexShader: `uniform vec3 uDir; uniform float uTime;${CARD_PARS} void main(){ vec3 p; card(position.xy, uDir, p); gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
    fragmentShader: `uniform sampler2D uSheet; varying vec2 vSheet; void main(){ if (texture2D(uSheet, vSheet).a < 0.35) discard; gl_FragColor = vec4(1.0); }`,
  });
}

/** Palm fronds are drawn, not photographed: no free palm of the right kind was found. */
function frondTexture() {
  const S = 512;
  const el = document.createElement("canvas");
  el.width = el.height = S;
  const g = el.getContext("2d")!;
  g.scale(2, 2);
  const rand = rng(44);
  g.strokeStyle = "#5d6b34";
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(8, 128);
  g.quadraticCurveTo(130, 110, 250, 132);
  g.stroke();
  for (let i = 0; i < 110; i++) {
    const x = 16 + i * 2.1, y = 124, L = 74 * Math.sin((i / 110) * 2.6 + 0.4);
    for (const s of [-1, 1]) {
      g.strokeStyle = `hsl(${78 + rand() * 14} ${34 + rand() * 14}% ${20 + rand() * 16}%)`;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + 14, y + s * L * 0.6, x + 27, y + s * L * (0.8 + rand() * 0.3));
      g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(el);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function palmGeometry(cards: number, seed: number) {
  const b = new Builder({ aLeaf: 1 });
  const rand = rng(seed);
  const top = 0.8, sides = 6;
  for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    b.vert([c * 0.03, -0.04, s * 0.03], [c, 0, s], 0, 0, { aLeaf: [0] });
    b.vert([c * 0.016, top, s * 0.016], [c, 0, s], 0, 0, { aLeaf: [0] });
    if (i < sides) b.quad(i * 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  // each frond is three joints long, so it arches and hangs
  for (let i = 0; i < cards; i++) {
    const a = (i / cards) * Math.PI * 2 * 2.4 + rand() * 0.3, lift = 0.75 - (i / cards) * 1.15 + rand() * 0.15;
    const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(0.085);
    const p = new THREE.Vector3(0, top, 0);
    let base = -1;
    for (let k = 0; k <= 3; k++) {
      const el = lift - k * 0.52, dir = new THREE.Vector3(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el));
      const n = new THREE.Vector3().crossVectors(side, dir).normalize();
      if (n.y < 0) n.negate();
      const q = b.count;
      b.vert(p.clone().sub(side).toArray(), n.toArray(), k / 3, 0, { aLeaf: [1] });
      b.vert(p.clone().add(side).toArray(), n.toArray(), k / 3, 1, { aLeaf: [1] });
      if (base >= 0) b.quad(base, base + 1, q + 1, q);
      base = q;
      p.addScaledVector(dir, 0.13);
    }
  }
  return b.build();
}

function palmMaterial(W: WorldUniforms) {
  const mat = new THREE.MeshStandardMaterial({ map: frondTexture(), alphaTest: 0.42, roughness: 0.8, side: THREE.DoubleSide });
  return worldify(mat, W, {
    vertexPars: `attribute float aLeaf; varying float vLeaf;`,
    vertex: `vLeaf = aLeaf;`,
    fragmentPars: `varying float vLeaf;`,
    color: `if (vLeaf < 0.5) { diffuseColor = vec4(vec3(0.16, 0.125, 0.09) * (0.7 + 0.5 * step(0.5, fract(vW.y * 3.0))), 1.0); }`,
    normal: `if (vLeaf > 0.5) { normal = normalize(vNormal); }`,
  });
}

interface Placed { x: number; y: number; z: number; h: number; w: number; a: number; kind: number; d: number }

export class Trees {
  readonly group = new THREE.Group();
  readonly count: number;
  /** tree-top height by terrain cell, for camera sightlines */
  readonly canopy: Float32Array;
  /** height of whatever blocks the view at a point, 0 for nothing */
  readonly cover: (x: number, y: number) => number;
  readonly block: (x: number, y: number, top: number) => void;
  private palms: { x: number; z: number; near: THREE.InstancedMesh; far: THREE.InstancedMesh }[] = [];

  constructor(c: CircuitModel, W: WorldUniforms, q: Quality, blockers: Scenery["blockers"], sheets: TreeSheets) {
    // 0 fir, 1 broadleaf, 2 palm
    const kinds = c.biome === "desert" ? [2, 1] : c.biome === "temperate" ? [0, 1] : [1, 2];
    const placed = this.place(c, q.trees, blockers);
    this.count = placed.length;
    this.canopy = new Float32Array(c.grid.n * c.grid.m);
    for (const t of placed) {
      // every cell the crown reaches into, not just the one the trunk stands in
      const at = (v: number, o: number) => Math.round((v - o) / c.grid.step), r = t.h * t.w * 0.45;
      for (let j = Math.max(0, at(t.y - r, c.grid.y0)); j <= Math.min(c.grid.m - 1, at(t.y + r, c.grid.y0)); j++) {
        for (let i = Math.max(0, at(t.x - r, c.grid.x0)); i <= Math.min(c.grid.n - 1, at(t.x + r, c.grid.x0)); i++) {
          this.canopy[j * c.grid.n + i] = Math.max(this.canopy[j * c.grid.n + i], t.z + t.h);
        }
      }
    }
    this.cover = (x, y) => {
      const i = Math.round((x - c.grid.x0) / c.grid.step), j = Math.round((y - c.grid.y0) / c.grid.step);
      return i >= 0 && j >= 0 && i < c.grid.n && j < c.grid.m ? this.canopy[j * c.grid.n + i] : 0;
    };
    this.block = (x, y, top) => {
      const i = Math.round((x - c.grid.x0) / c.grid.step), j = Math.round((y - c.grid.y0) / c.grid.step), k = j * c.grid.n + i;
      if (i >= 0 && j >= 0 && i < c.grid.n && j < c.grid.m) this.canopy[k] = Math.max(this.canopy[k], top);
    };
    const CELL = 220;
    const buckets = new Map<string, Placed[]>();
    for (const t of placed) {
      const key = `${kinds[t.kind] === 2 ? "p" : "c"},${Math.floor(t.x / CELL)},${Math.floor(t.y / CELL)}`;
      const list = buckets.get(key);
      if (list) list.push(t);
      else buckets.set(key, [t]);
    }
    const card = cardMaterial(sheets, W), shadow = cardShadow(sheets);
    let palm: { near: THREE.BufferGeometry; far: THREE.BufferGeometry; mat: THREE.Material } | null = null;
    const m = new THREE.Matrix4(), rot = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (const [key, list] of buckets) {
      if (key[0] === "p") {
        palm ??= { near: palmGeometry(26, 3), far: palmGeometry(12, 4), mat: palmMaterial(W) };
        const make = (g: THREE.BufferGeometry) => {
          const im = new THREE.InstancedMesh(g, palm!.mat, list.length);
          list.forEach((t, i) => im.setMatrixAt(i, m.compose(new THREE.Vector3(t.x, t.z, -t.y), rot.setFromAxisAngle(up, t.a), new THREE.Vector3(t.h * t.w, t.h, t.h * t.w))));
          im.computeBoundingSphere();
          this.group.add(im);
          return im;
        };
        const [, cx, cy] = key.split(",").map(Number);
        this.palms.push({ x: (cx + 0.5) * CELL, z: -(cy + 0.5) * CELL, near: make(palm.near), far: make(palm.far) });
        continue;
      }
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
      g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      const T = new Float32Array(list.length * 4), R = new Float32Array(list.length * 4);
      const box = new THREE.Box3();
      list.forEach((t, i) => {
        const fir = kinds[t.kind] === 0, pick = Math.floor(t.a * 97) % 2, row = (fir ? 2 : 0) + pick;
        // the spreading oak is drawn lower for its width
        const h = t.h * (row === 1 ? 0.78 : 1);
        T.set([t.x, t.z - 0.25, -t.y, h], i * 4);
        R.set([row, t.a, (t.a * 31.7) % 1, REACH[row]], i * 4);
        box.expandByPoint(new THREE.Vector3(t.x, t.z, -t.y));
      });
      g.setAttribute("iT", new THREE.InstancedBufferAttribute(T, 4));
      g.setAttribute("iR", new THREE.InstancedBufferAttribute(R, 4));
      g.instanceCount = list.length;
      g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      g.boundingSphere.radius += 26;
      const mesh = new THREE.Mesh(g, card);
      mesh.userData.shadow = shadow;
      this.group.add(mesh);
    }
    this.group.name = "trees";
  }

  private place(c: CircuitModel, max: number, blockers: Scenery["blockers"]) {
    const rand = rng(c.file.key + 1);
    const P: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };
    const out: Placed[] = [];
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
    const seen = c.file.trees;
    if (seen) {
      for (let i = 0; i < seen.length; i += 4) {
        const x = seen[i] / 10, y = seen[i + 1] / 10, r1 = rand(), r2 = rand(), near = c.centre.nearest(x, y, 48);
        out.push({ x, y, z: c.ground(x, y), h: seen[i + 2] / 10, w: 0.9 + r1 * 0.35, a: r2 * 6.28, kind: seen[i + 3] ? 1 : 0, d: near < 0 ? 999 : Math.hypot(c.centre.x[near] - x, c.centre.y[near] - y) });
      }
      const keep = max / out.length;
      return keep < 1 ? out.filter((t) => t.d < 60 || rand() < keep) : out;
    }
    const woods = c.file.areas.filter((a) => a.k === "wood" || a.k === "scrub").map((a) => {
      const r = ring(a.p);
      const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
      return { r, scrub: a.k === "scrub", x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    });
    const paved = c.file.areas.filter((a) => a.k === "paved" || a.k === "water" || a.k === "sea" || a.k === "gravel").map((a) => ring(a.p));
    const base = c.biome === "temperate" ? 20 : c.biome === "desert" ? 6.5 : 11;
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
    // Trees along the old public-road circuits: they ran down avenues and through woods the map no longer shows, so these are modelled.
    const by = c.file.accuracy.roadside;
    if (by) {
      const C = c.centre;
      for (let i = 0; i < C.n; i += 4) for (const side of [1, -1]) for (let row = 0; row < by.rows; row++) {
        const r1 = rand(), r2 = rand(), r3 = rand(), r4 = rand();
        // whole stretches are planted and whole stretches are open
        const wave = 0.5 + 0.28 * Math.sin(i * 0.013 + side * 1.7) + 0.22 * Math.sin(i * 0.031 + side * 4.1);
        if (wave > by.share || (row > 0 && r1 > 0.75)) continue;
        const a = (i + 1) % C.n, dx = C.x[a] - C.x[i], dy = C.y[a] - C.y[i], l = Math.hypot(dx, dy) || 1;
        const off = side * ((side > 0 ? c.left[i] : c.right[i]) + 15.5 + row * 8 + (row ? r2 * 6 : r2));
        const x = C.x[i] - (dy / l) * off, y = C.y[i] + (dx / l) * off, d = clear(x, y);
        if (d < 0 || paved.some((r) => inside(r, x, y))) continue;
        out.push({ x, y, z: c.ground(x, y), h: base * (0.72 + 0.4 * r3), w: 0.9 + r4 * 0.35, a: r2 * 6.28, kind: c.biome !== "temperate" || r1 < (by.fir ?? 0) ? 0 : 1, d });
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
    return out;
  }


  update(cam: THREE.Vector3, reach: number) {
    for (const p of this.palms) {
      p.near.visible = Math.hypot(p.x - cam.x, p.z - cam.z) < reach + 110;
      p.far.visible = !p.near.visible;
    }
  }
}
