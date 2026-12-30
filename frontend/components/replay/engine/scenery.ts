/**
 * Everything standing beside the road. Footprints of buildings, grandstands,
 * barriers and woodland are mapped (OpenStreetMap); heights, facades, crowds and
 * individual trees are modelled to fit them.
 */
import * as THREE from "three";
import { rng, type CircuitModel } from "@/lib/replay/circuit";
import { inside, ring, type Pt } from "@/lib/replay/barriers";
import { placeOf, TOWNS } from "@/lib/replay/places";
import { Builder, worldify, type WorldUniforms } from "./shared";
import type { Quality } from "./quality";
import type { Lamp } from "./surfaces";
import { Trees, type TreeSheets } from "./trees";
import type { Manifest, TrackStatus } from "@/lib/replay/types";
import type { TrackInfo } from "./track";
import { buildOwn, OWN_ABOVE, type Own } from "./own";
import { buildFurniture } from "./furniture";
import { dropPeople, Figures, Rows } from "./people";
import { buildGantry, buildPits, garageFronts, setStartLights } from "./pits";
import { buildHouses, pickHouses } from "./houses";
import { Signs } from "./signs";
import { buildTunnels, CLEAR } from "./tunnels";
import { buildStands } from "./stands";
import { worksMaterial, Yard } from "./works";

export interface Scenery {
  group: THREE.Group;
  /** solid things a camera should not sit inside: x, y, radius, top */
  blockers: { x: number; y: number; r: number; top: number }[];
  /** objects that cast into the distant shadow map */
  casters: THREE.Object3D[];
  stands: { x: number; y: number; r: number }[];
  trees: Trees;
  lamps: Lamp[];
  /** start lights and marshals' panels follow race time */
  update: (t: number, status: TrackStatus, since: number, cam: THREE.Vector3, yellow?: (s: number) => boolean) => void;
  dispose: () => void;
}

export { inside, ring, type Pt } from "@/lib/replay/barriers";
const area = (r: Pt[]) => r.reduce((s, a, i) => { const b = r[(i + 1) % r.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;

// ------------------------------------------------------------- buildings

/** Height of the pit building: garages, then one glazed floor (two at Sakhir). */
const pitHeight = (key: number) => placeOf(key).pit ?? 8.1;

/** In a town, a building whose height the map leaves out is taken to be as high as those around it that have one. */
export function townHeight(c: CircuitModel) {
  const town = TOWNS[c.file.key];
  if (!town) return null;
  const known: [number, number, number][] = [], at = (p: number[]): [number, number] => { let x = 0, y = 0; for (let i = 0; i < p.length; i += 2) { x += p[i]; y += p[i + 1]; } return [(x * 0.2) / p.length, (y * 0.2) / p.length]; };
  for (const b of c.file.buildings) if (b.h && b.h > 3 && b.h < 45 && b.k !== "grandstand") known.push([...at(b.p), b.h]);
  return (p: number[], S: number, seed: number) => {
    const [x, y] = at(p), near: [number, number][] = [];
    for (const [a, b, h] of known) { const d = (a - x) ** 2 + (b - y) ** 2; if (d < 62500) near.push([d, h]); }
    near.sort((a, b) => a[0] - b[0]);
    const five = near.slice(0, 5).map((n) => n[1]).sort((a, b) => a - b), usual = five.length > 2 ? five[five.length >> 1] * 0.9 : town.low;
    return Math.min(usual * (0.8 + 0.4 * seed), S < 70 ? 4 : S < 160 ? 10 : 45);
  };
}

function buildBuildings(c: CircuitModel, W: WorldUniforms, blockers: Scenery["blockers"], night: { value: number }, skip: { has(k: string): boolean }, houses: ReturnType<typeof pickHouses>, own: Own | null) {
  const b = new Builder({ aFace: 4, aRoof: 3 });
  const rand = rng(c.file.key * 31 + 5);
  const usual = townHeight(c), town = TOWNS[c.file.key], tints = (town?.wall ?? []).map((t) => new THREE.Color(t).toArray());
  for (const [bi, item] of c.file.buildings.entries()) {
    if (item.k === "grandstand") continue;
    const r = ring(item.p);
    if (r.length < 3) continue;
    const A = area(r);
    if (Math.abs(A) < 8) continue;
    if (A < 0) r.reverse();
    const S = Math.abs(A);
    const seed = rand();
    const h = item.h ?? (item.k === "pit" ? pitHeight(c.file.key) : usual ? usual(item.p, S, seed) : item.k === "house" ? 5 + seed * 2 : S > 3000 ? 9 + seed * 3 : S > 400 ? 5.5 + seed * 3.5 : 3 + seed * 3);
    let lo = Infinity, hi = -Infinity, cx = 0, cy = 0;
    for (const [x, y] of r) {
      const g = c.ground(x, y);
      lo = Math.min(lo, g);
      hi = Math.max(hi, g);
      cx += x / r.length;
      cy += y / r.length;
    }
    // one that stands over the road begins above it
    let over = -Infinity;
    if (item.o) for (let i = 0; i < c.centre.n; i += 2) { const p = c.centre, on = (d: number) => inside(r, p.x[i] - p.ty[i] * d, p.y[i] + p.tx[i] * d); if (on(0) || on(c.left[i] + 0.6) || on(-c.right[i] - 0.6)) over = Math.max(over, p.z[i] + CLEAR); }
    const lane = item.k === "pit" && c.pit ? c.pit.nearest(cx, cy, 120) : -1, house = houses.get(bi);
    // buildings near the road get modelled walls; only their roof surface is drawn here
    const top = item.o === 2 ? over + 3.4 : Math.max(over + 7, house ? house.top - 0.3 : (lane >= 0 ? c.pit!.z[lane] : hi) + h), foot = over > -1e9 ? over : lo - 1;
    const near = c.centre.nearest(cx, cy, 200) >= 0;
    if (near) blockers.push({ x: cx, y: cy, r: Math.sqrt(S / Math.PI) * 1.25, top });
    const kind = item.k === "pit" ? 2 : item.k === "house" || S < 160 ? 1 : 0;
    let run = 0;
    for (let i = 0; i < r.length; i++) {
      const a = r[i], d = r[(i + 1) % r.length];
      const L = Math.hypot(d[0] - a[0], d[1] - a[1]);
      if (house || L < 0.05 || skip.has(`${bi}:${i}`)) continue;
      const nx = (d[1] - a[1]) / L, ny = -(d[0] - a[0]) / L;
      const face = kind === 2 ? 0 : kind;
      const n = [nx, 0, -ny];
      const ex = { aFace: [face, seed, h, hi - lo], ...(town ? { aRoof: tints[Math.floor(seed * 971) % tints.length] } : {}) };
      const v0 = b.vert([a[0], foot, -a[1]], n, run, foot - hi, ex);
      b.vert([d[0], foot, -d[1]], n, run + L, foot - hi, ex);
      b.vert([d[0], top, -d[1]], n, run + L, h, ex);
      b.vert([a[0], top, -a[1]], n, run, h, ex);
      b.quad(v0, v0 + 1, v0 + 2, v0 + 3);
      run += L;
    }
    const base = b.count, seen = item.c === undefined ? null : new THREE.Color(item.c).toArray();
    const pts = r.map(([x, y]) => new THREE.Vector2(x, y));
    for (const [x, y] of r) b.vert([x, top, -y], [0, 1, 0], x, y, { aFace: [3, seed, h, 0], ...(seen ? { aRoof: seen } : {}) });
    for (const f of THREE.ShapeUtils.triangulateShape(pts, [])) b.tri(base + f[0], base + f[1], base + f[2]);
  }
  const mat = worldify(new THREE.MeshStandardMaterial({ roughness: 0.8, side: THREE.FrontSide }), W, {
    uniforms: { uNight: night, ...(own ? { uOwnG: { value: own.ground }, uOwnGR: { value: own.rects[0] } } : {}) },
    vertexPars: `attribute vec4 aFace; attribute vec3 aRoof; varying vec4 vFace; varying vec3 vRoof; varying vec2 vUvM;`,
    vertex: `vFace = aFace; vRoof = aRoof; vUvM = uv;`,
    fragmentPars: `${own ? `uniform sampler2D uOwnG; uniform vec4 uOwnGR; ${OWN_ABOVE}` : ""} varying vec4 vFace; varying vec3 vRoof; varying vec2 vUvM; uniform float uNight; float bGlass; vec3 bGlow;
      float box1(float x, float a, float b, float w){ w = min(w, 0.45); float in1 = smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); return mix(in1, b - a, smoothstep(0.25, 0.45, w)); }
      float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`,
    color: `
      bGlass = 0.0; bGlow = vec3(0.0);
      { float kind = vFace.x, seed = vFace.y; vec2 u = vUvM;
        vec4 n = texture2D(uNoise, (kind > 2.5 ? vW.xz : u) * 0.06);
        vec3 wall = mix(vec3(0.52, 0.50, 0.47), vec3(0.68, 0.67, 0.65), fract(seed * 7.0));
        wall = mix(wall, vec3(0.30, 0.32, 0.35), step(0.72, seed));
        if (kind > 0.5 && kind < 1.5) wall = mix(vec3(0.62, 0.57, 0.50), vec3(0.50, 0.36, 0.28), step(0.6, fract(seed * 13.0)));
        ${town ? "if (kind < 1.5) wall = vRoof * 0.92;" : ""}
        vec3 col = wall * (0.82 + 0.3 * n.r);
        if (kind > 2.5) {
          col = mix(vec3(0.27), vec3(0.42, 0.41, 0.40), fract(seed * 5.0)) * (0.75 + 0.4 * n.g);
          if (fract(seed * 11.0) > 0.72 && vFace.z < 6.5) col = vec3(0.36, 0.17, 0.12) * (0.7 + 0.5 * n.g);
          if (vRoof.r + vRoof.g + vRoof.b > 0.0) col = vRoof * (0.78 + 0.4 * n.g);
          ${own ? "{ vec4 a = above(vW.xz); col = mix(col, a.rgb * (0.86 + 0.28 * n.g), a.a); } // the roof itself, as photographed" : ""}
        } else if (u.y > 0.0) {
          float st = kind > 0.5 ? 1.0 : seed < ${town ? "0.2" : "0.34"} ? 0.0 : seed < ${town ? "1.5" : "0.72"} ? 1.0 : 2.0;   // ribbon glazing, single windows, sheet-metal hall
          float storey = st < 0.5 ? 3.6 : 3.1, bay = st < 0.5 ? 1.5 : mix(2.4, 3.4, fract(seed * 17.0));
          vec2 g = vec2(u.x / bay, u.y / storey), id = floor(g), f = fract(g), w = fwidth(g);
          float under = step(u.y + 0.7, vFace.z), far = clamp(w.x * 1.6, 0.0, 1.0);
          vec4 stain = texture2D(uNoise, vec2(u.x * 0.23, u.y * 0.03 + seed));
          col *= 1.0 - 0.22 * smoothstep(0.5, 0.85, stain.g);
          float win = 0.0, frameK = 0.0;
          if (st < 0.5) {
            win = box1(f.y, 0.3, 0.84, w.y) * box1(f.x, 0.03, 0.97, w.x) * under;
            frameK = box1(f.y, 0.27, 0.87, w.y) * under;
            col *= 1.0 - 0.1 * step(0.985, f.y);
          } else if (st < 1.5) {
            float has = step(0.12, h21(id * 1.3 + floor(seed * 50.0)));
            win = box1(f.x, 0.3, 0.7, w.x) * box1(f.y, 0.3, 0.78, w.y) * under * has;
            frameK = box1(f.x, 0.265, 0.735, w.x) * box1(f.y, 0.26, 0.82, w.y) * under * has;
            float mid = 1.0 - smoothstep(0.008, 0.008 + w.x, abs(f.x - 0.5)); win *= 1.0 - mid * (1.0 - far);
          } else {
            float rib = sin(u.x * 22.0); col *= 1.0 + 0.08 * rib * (1.0 - clamp(fwidth(u.x) * 6.0, 0.0, 1.0));
            win = box1(fract(u.x / 6.0), 0.12, 0.88, fwidth(u.x / 6.0)) * box1(u.y / vFace.z, 0.72, 0.86, fwidth(u.y / vFace.z));
            float door = box1(fract(u.x / 14.0), 0.32, 0.62, fwidth(u.x / 14.0)) * step(u.y, min(4.2, vFace.z - 1.0));
            col = mix(col, vec3(0.17, 0.18, 0.19) * (0.9 + 0.2 * step(0.5, fract(u.y * 2.2))), door);
          }
          col = mix(col, vec3(0.42, 0.42, 0.41), clamp(frameK - win, 0.0, 1.0) * 0.55);
          // glass is dark by day; blinds and curtains here and there; shade under the lintel
          float r = h21(id + floor(seed * 91.0));
          vec3 glass = mix(vec3(0.02, 0.026, 0.031), vec3(0.1, 0.104, 0.106), step(0.8, r) * step(0.5, f.y) * 0.8);
          glass *= 1.0 - 0.6 * smoothstep(0.7, 0.78, f.y);
          col = mix(col, glass, win);
          bGlass = win * (1.0 - far * 0.6);
          bGlow += win * step(0.6, r) * uNight * vec3(1.0, 0.76, 0.48) * (0.35 + 0.8 * h21(id * 1.7 + seed));
          col *= 0.68 + 0.32 * smoothstep(0.0, 1.6, u.y);
          col *= 1.0 - 0.35 * smoothstep(vFace.z - 0.25, vFace.z - 0.1, u.y); // coping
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
    fragmentShader: `varying vec2 vU; varying float vK; void main(){ float r = dot(vU, vU); float a = max(0.0, 0.012 / (r + 0.012) - 0.01186); gl_FragColor = vec4(vec3(0.86, 0.92, 1.0) * a * vK * 1.7, 1.0); }`,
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

export function buildScenery(c: CircuitModel, W: WorldUniforms, q: Quality, night: boolean, sheets: TreeSheets, m: Manifest, info: TrackInfo, own: Own | null = null): Scenery {
  const group = new THREE.Group();
  const blockers: Scenery["blockers"] = [];
  const lamps: Lamp[] = [];
  const dark = { value: night ? 1 : 0.03 };
  const event = m.event_name.toUpperCase(), names = placeOf(c.file.key).names, place = names.length ? names : [m.circuit_name.toUpperCase()];
  const title = c.file.key < 1000 ? `${event} ${m.year}` : event;          // no race of this year there
  const boards = [place[0], event, ...(title === event ? [] : [title]), ...place.slice(1)];
  const yard = new Yard();
  buildTunnels(c, yard);
  const signs = new Signs(own ? 4096 : 2048);
  const figures = new Figures(), rows = new Rows();
  const fronts = garageFronts(c);
  const houses = pickHouses(c), buildings = buildBuildings(c, W, blockers, dark, fronts, houses, own?.rim ? own : null);
  const before = blockers.length;
  const tops = buildStands(c, yard, rows, signs, boards, blockers, q.crowd, night);
  const stands = blockers.slice(before);
  buildPits(c, m, fronts, yard, signs, figures, night, pitHeight(c.file.key));
  buildHouses(c, houses, yard, signs, figures, boards, night, { low: 0.4, medium: 0.7, high: 1, ultra: 1.2 }[q.name]);
  const lights = buildGantry(c, yard, signs, title, place[0]) as THREE.InstancedMesh;
  const fans = { low: 900, medium: 2500, high: 6000, ultra: 9000 }[q.name];
  const side = buildFurniture(c, info, W, yard, signs, figures, boards, stands, fans, { low: 0, medium: 9000, high: 26000, ultra: 48000 }[q.name], night, blockers);
  if (own) buildOwn(c, own, yard, signs, figures, blockers);
  const works = yard.build(worksMaterial(W, dark), "works");
  const crowd = rows.build(c.file.key, W), lettering = signs.build(W, night), extras = figures.build(c.file.key, W);
  const trees = new Trees(c, W, q, blockers, sheets);
  group.add(buildings, works, side.group, extras, lights, trees.group);
  figures.each((x, y, z) => trees.block(x, y, z + 1.9)); // trackside cameras look past people, not through them
  for (const [x, y, z] of tops) trees.block(x, y, z);
  if (crowd) group.add(crowd);
  if (lettering) group.add(lettering);
  if (night) group.add(buildLamps(c, W, lamps));
  return {
    group, blockers, stands, casters: [buildings, works, side.group, trees.group], trees, lamps,
    update: (t, status, since, cam, yellow) => { setStartLights(lights, t); side.panels.set(status, since, t, yellow); side.tufts.update(cam); },
    dispose: dropPeople,
  };
}
