/**
 * Grass and gravel near the camera, as shapes instead of a flat picture. The ground is
 * first drawn once from straight above (colour, kind and height); every blade and stone
 * then finds its place, colour and size in that plan by itself, on the graphics card.
 */
import * as THREE from "three";
import type { Quality } from "./quality";
import { worldify, type WorldUniforms } from "./shared";

/** layer of everything that is ground: see world.ts */
export const PLAN = 2;
/** half the side of the plan in metres, its size in pixels, the steps it moves in, the side of one tile of grass */
const HALF = 48, SIZE = 768, STEP = 6, TILE = 3;
/** share of the blades drawn in tiles further and further away */
const SHARE = [1, 0.52, 0.27, 0.14, 0.07];
/** distance through a normal lens within which nothing is left out */
const FULL = 6;
const keep = (e: number) => Math.min(1, (FULL / Math.max(e, 0.1)) ** 1.6);

const PLACE = /* glsl */ `
attribute vec3 aAt; attribute vec4 aR; attribute vec3 iTile; varying vec3 vTint; varying float vTip;
uniform sampler2D uPlanC, uPlanZ; uniform vec4 uPlanRect, uPlanH, uLens; uniform float uTime;
/** colour and kind of the ground here, and the height it lies at */
vec4 planAt(out vec3 root, out float e, out float edge){
  vec2 c = aAt.xy - 0.5; float q = iTile.z; c = q < 0.5 ? c : q < 1.5 ? vec2(-c.y, c.x) : q < 2.5 ? -c : vec2(c.y, -c.x);
  vec2 at = iTile.xy + (c + 0.5) * ${TILE.toFixed(1)}, u = vec2(at.x - uPlanRect.x, uPlanRect.y - at.y) * uPlanRect.z;
  vec4 p = textureLod(uPlanC, u, 0.0); p.rgb *= p.rgb; p.a = texelFetch(uPlanC, ivec2(u * uPlanH.z), 0).a;
  root = vec3(at.x, uPlanH.x - texelFetch(uPlanZ, ivec2(u * uPlanH.z), 0).r * uPlanH.y, at.y);
  e = distance(root, cameraPosition) * uLens.x;
  vec2 b = abs(u - 0.5); edge = smoothstep(uLens.y, uLens.y * 0.66, e) * smoothstep(0.5, 0.4, max(b.x, b.y));
  return p;
}
`;

const BLADE = /* glsl */ `{
  vec3 root; float e, edge; vec4 p = planAt(root, e, edge);
  float lush = clamp(p.a * 2.0 - 1.0, 0.0, 1.0), left = min(1.0, pow(${FULL.toFixed(1)} / max(e, 0.1), 1.6)) * (0.35 + 0.65 * lush);
  float grow = clamp((left - aAt.z) / (left * 0.3 + 0.004), 0.0, 1.0) * edge * step(0.52, p.a);
  float tall = (0.026 + 0.062 * aR.z * aR.z) * (0.45 + 1.55 * lush * lush) * grow, a = aR.y * 6.2832;
  vec2 lean = vec2(cos(a), sin(a)), side = normalize(mix(vec2(-lean.y, lean.x), normalize(vec2(cameraPosition.z - root.z, root.x - cameraPosition.x)), 0.6));
  float gust = sin(uTime * 2.3 + root.x * 0.31 + root.z * 0.17) + 0.5 * sin(uTime * 5.1 + root.x * 1.1);
  vec3 v = root - vec3(0.0, 0.006, 0.0);
  if (position.y > 0.5) { v.y += tall; v.xz += (lean * (0.25 + 0.75 * aR.w) + vec2(0.8, 0.6) * gust * 0.06) * tall; }
  else v.xz += side * position.x * max(0.0042 * (0.7 + 0.6 * aR.x), e * uLens.z) * min(1.0, grow * 2.0); // never thinner than a pixel or so, or it would flicker
  transformed = grow > 0.0 ? v : vec3(0.0, -1e5, 0.0);
  vTip = position.y;
  vTint = p.rgb * (0.62 + 0.85 * aR.x) * vec3(1.0 + 0.25 * (aR.w - 0.5), 1.06, 0.9); vTint = mix(vTint, vec3(0.26, 0.215, 0.1), 0.6 * step(0.9, aR.x));
  vNormal = normalize(normalMatrix * vec3(lean.x * 0.45, 1.0, lean.y * 0.45));
}`;

const STONE = /* glsl */ `{
  vec3 root; float e, edge; vec4 p = planAt(root, e, edge);
  float left = min(1.0, pow(${FULL.toFixed(1)} / max(e, 0.1), 1.6)), grow = clamp((left - aAt.z) / (left * 0.3 + 0.004), 0.0, 1.0) * edge * step(abs(p.a - 0.25), 0.02);
  float big = max(0.006 + 0.015 * aR.z * aR.z + 0.016 * step(0.96, aR.x), e * uLens.z) * grow, a = aR.y * 6.2832, c = cos(a), s = sin(a);
  vec3 f = position * vec3(1.0, 0.45 + 0.4 * aR.w, 0.65 + 0.35 * aR.x); f.xz = mat2(c, s, -s, c) * f.xz;
  transformed = grow > 0.0 ? root + f * big + vec3(0.0, big * 0.25, 0.0) : vec3(0.0, -1e5, 0.0);
  vTip = 0.5 + 0.5 * position.y;
  vTint = p.rgb * mix(vec3(0.7), vec3(1.75, 1.7, 1.6), aR.x * aR.x);
  vec3 n = normalize(normal); n.xz = mat2(c, s, -s, c) * n.xz; vNormal = normalize(normalMatrix * n);
}`;

interface Kind { meshes: { m: THREE.Mesh; at: THREE.InstancedBufferAttribute; g: THREE.InstancedBufferGeometry }[]; n: number }

export class Lawn {
  readonly group = new THREE.Group();
  private plan: THREE.WebGLRenderTarget;
  private cam = new THREE.OrthographicCamera(-HALF, HALF, HALF, -HALF, 1, 91);
  private at = new THREE.Vector3(1e9, 0, 1e9);
  private kinds: Kind[] = [];
  private u = {
    uPlanC: { value: null as THREE.Texture | null }, uPlanZ: { value: null as THREE.Texture | null },
    uPlanRect: { value: new THREE.Vector4() }, uPlanH: { value: new THREE.Vector4() }, uLens: { value: new THREE.Vector4(1, 45, 0, 0) },
  };
  private frustum = new THREE.Frustum();
  private ball = new THREE.Sphere();

  constructor(private r: THREE.WebGLRenderer, private scene: THREE.Scene, private W: WorldUniforms, q: Quality, private ground: (x: number, z: number) => number, grass: boolean) {
    const [blades, stones, reach] = q.lawn;
    this.plan = new THREE.WebGLRenderTarget(SIZE, SIZE, { depthTexture: new THREE.DepthTexture(SIZE, SIZE, THREE.UnsignedIntType), minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.plan.depthTexture!.minFilter = this.plan.depthTexture!.magFilter = THREE.NearestFilter;
    this.u.uPlanC.value = this.plan.texture;
    this.u.uPlanZ.value = this.plan.depthTexture;
    this.u.uPlanH.value.z = SIZE;
    this.u.uLens.value.y = reach;
    this.cam.up.set(0, 0, -1);
    this.cam.layers.set(PLAN);
    const tiles = Math.ceil((HALF * 2) / TILE + 1) ** 2;
    // the wind's clock and the places are needed where the shapes are set up
    const make = (shape: THREE.BufferGeometry, per: number, vertex: string, look: { color: string; rough: string }) => {
      const mat = worldify(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.9 }), W, { uniforms: { ...this.u }, vertexPars: PLACE, vertex, fragmentPars: "varying vec3 vTint; varying float vTip;", ...look });
      const n = Math.round(per * TILE * TILE), base = scatter(shape, n), corners = shape.getIndex()!.count;
      this.kinds.push({ n: corners * n, meshes: SHARE.map((s) => {
        const g = new THREE.InstancedBufferGeometry(), at = new THREE.InstancedBufferAttribute(new Float32Array(tiles * 3), 3).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
        for (const [k, a] of Object.entries(base.attributes)) g.setAttribute(k, a);
        g.setIndex(base.getIndex());
        g.setAttribute("iTile", at);
        g.setDrawRange(0, Math.ceil(n * s) * corners);
        const m = new THREE.Mesh(g, mat);
        m.frustumCulled = false;
        m.receiveShadow = true;
        m.userData.noShadow = true;
        m.renderOrder = -4; // what stands in front hides the ground before it is worked out
        m.name = "lawn";
        this.group.add(m);
        return { m, at, g };
      }) });
    };
    if (grass) {
      const blade = new THREE.BufferGeometry();
      blade.setAttribute("position", new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 0, 1, 0], 3));
      blade.setAttribute("normal", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
      blade.setIndex([0, 1, 2]);
      make(blade, blades, BLADE, { color: "diffuseColor.rgb = vTint * (0.3 + 1.15 * vTip);", rough: "roughnessFactor = mix(0.85, 0.5, uWet);" });
    }
    const flat: THREE.BufferGeometry = new THREE.OctahedronGeometry(1, 0);
    flat.setIndex(Array.from({ length: flat.getAttribute("position").count }, (_, i) => i));
    make(flat, stones, STONE, { color: "diffuseColor.rgb = vTint * (0.55 + 0.5 * vTip);", rough: "roughnessFactor = mix(0.9, 0.35, uWet);" });
  }

  /** `focus` is what a long lens is looking at. */
  update(cam: THREE.PerspectiveCamera, focus: THREE.Vector3, height: number) {
    const lens = Math.tan((cam.fov * Math.PI) / 360) / Math.tan(Math.PI / 9), reach = this.u.uLens.value.y;
    cam.getWorldDirection(D);
    const far = cam.position.distanceTo(focus);
    // around the subject for a distant camera, else the ground ahead
    if (far > 40) C.copy(focus); else C.copy(cam.position).addScaledVector(D.setY(0).normalize(), 0.62 * HALF);
    const gap = Math.max(0, cam.position.y - this.ground(cam.position.x, cam.position.z));
    this.group.visible = (far > 40 ? far * lens : gap) < reach;
    this.W.uLawn.value.set(lens, this.group.visible ? reach : 0);
    if (!this.group.visible) return;
    this.u.uLens.value.x = lens;
    this.u.uLens.value.z = (0.75 * 2 * Math.tan(Math.PI / 9)) / Math.max(200, height);
    C.set(Math.round(C.x / STEP) * STEP, 0, Math.round(C.z / STEP) * STEP);
    if (C.x !== this.at.x || C.z !== this.at.z) this.draw(C.x, C.z);

    this.frustum.setFromProjectionMatrix(M.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const y = this.at.y, count = SHARE.map(() => 0), E = cam.position;
    const x0 = this.at.x - HALF, z0 = this.at.z - HALF, n = (HALF * 2) / TILE;
    const list: [number, number, number, number][] = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = x0 + i * TILE, z = z0 + j * TILE, dx = Math.max(x - E.x, 0, E.x - x - TILE), dz = Math.max(z - E.z, 0, E.z - z - TILE), d = Math.hypot(dx, dz), e = Math.max(d, gap) * lens;
      if (e > reach) continue;
      this.ball.center.set(x + TILE / 2, y, z + TILE / 2);
      this.ball.radius = TILE * 0.75 + 1 + 0.12 * Math.hypot(x - C.x, z - C.z);
      if (!this.frustum.intersectsSphere(this.ball)) continue;
      list.push([d, x, z, keep(e)]);
    }
    list.sort((a, b) => a[0] - b[0]);
    for (const [, x, z, k] of list) {
      let l = 0;
      while (l < SHARE.length - 1 && SHARE[l + 1] >= k) l++;
      const turn = ((Math.round(x / TILE) * 73856093) ^ (Math.round(z / TILE) * 19349663)) & 3;
      for (const s of this.kinds) s.meshes[l].at.setXYZ(count[l], x, z, turn);
      count[l]++;
    }
    for (const s of this.kinds) s.meshes.forEach(({ m, at, g }, l) => {
      m.visible = count[l] > 0;
      g.instanceCount = count[l];
      at.clearUpdateRanges();
      at.addUpdateRange(0, count[l] * 3);
      at.needsUpdate = true;
    });
  }

  /** The ground from straight above. */
  private draw(x: number, z: number) {
    const { r, cam, W } = this, top = this.ground(x, z) + 42;
    this.at.set(x, top - 42, z);
    cam.position.set(x, top, z);
    cam.lookAt(x, 0, z);
    cam.updateMatrixWorld();
    this.u.uPlanRect.value.set(x - HALF, z + HALF, 1 / (2 * HALF), 0);
    this.u.uPlanH.value.set(top - cam.near, cam.far - cam.near, SIZE, 0);
    const target = r.getRenderTarget(), auto = r.shadowMap.autoUpdate, clear = r.autoClear, alpha = r.getClearAlpha();
    r.shadowMap.autoUpdate = false;
    r.autoClear = true;
    r.setClearAlpha(0);
    W.uPlan.value = 1;
    r.setRenderTarget(this.plan);
    r.render(this.scene, cam);
    r.setRenderTarget(target);
    W.uPlan.value = 0;
    r.setClearAlpha(alpha);
    r.autoClear = clear;
    r.shadowMap.autoUpdate = auto;
  }

  dispose() { this.plan.dispose(); this.plan.depthTexture?.dispose(); }
}

/** `n` copies of a shape spread over a tile so that any first part of them is spread evenly too. */
function scatter(shape: THREE.BufferGeometry, n: number) {
  const P = shape.getAttribute("position"), N = shape.getAttribute("normal"), I = shape.getIndex()!, v = P.count, out = new THREE.BufferGeometry();
  const pos = new Float32Array(n * v * 3), nor = new Float32Array(n * v * 3), at = new Float32Array(n * v * 3), rnd = new Uint8Array(n * v * 4), idx = new Uint32Array(n * I.count);
  let seed = 9;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < n; i++) {
    const x = (i * 0.7548776662 + 0.12 * rand()) % 1, z = (i * 0.5698402910 + 0.12 * rand()) % 1, R = [rand() * 255, rand() * 255, rand() * 255, rand() * 255];
    for (let k = 0; k < v; k++) {
      const o = i * v + k;
      pos.set([P.getX(k), P.getY(k), P.getZ(k)], o * 3);
      nor.set([N.getX(k), N.getY(k), N.getZ(k)], o * 3);
      at.set([x, z, i / n], o * 3);
      rnd.set(R, o * 4);
    }
    for (let k = 0; k < I.count; k++) idx[i * I.count + k] = i * v + I.getX(k);
  }
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  out.setAttribute("aAt", new THREE.BufferAttribute(at, 3));
  out.setAttribute("aR", new THREE.BufferAttribute(rnd, 4, true));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}
const C = new THREE.Vector3(), D = new THREE.Vector3(), M = new THREE.Matrix4();
