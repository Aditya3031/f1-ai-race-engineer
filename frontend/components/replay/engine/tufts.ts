/** Long grass the mowers leave: along the foot of the barriers and behind them. Modelled, not mapped. */
import * as THREE from "three";
import { rng, type CircuitModel } from "@/lib/replay/circuit";
import { worldify, type WorldUniforms } from "./shared";

const CELL = 90;

/** A handful of blades fanning out of one root, white, so the ground's own colours can tint them. */
function bladeSheet() {
  const S = 256, el = document.createElement("canvas"), rand = rng(5);
  el.width = el.height = S;
  const g = el.getContext("2d")!;
  for (let i = 0; i < 74; i++) {
    const x = S * (0.5 + (rand() - 0.5) * 0.62), h = S * (0.4 + rand() * 0.58) * (1 - Math.abs(x / S - 0.5) * 0.9), lean = (x / S - 0.5) * S * 0.55 + (rand() - 0.5) * 70, w = 3 + rand() * 4.5, v = Math.round(120 + rand() * 135);
    const l = g.createLinearGradient(0, S, 0, S - h);
    l.addColorStop(0, `rgb(${v * 0.35},${v * 0.35},${v * 0.35})`);
    l.addColorStop(1, `rgb(${v},${v},${v})`);
    g.fillStyle = l;
    g.beginPath();
    g.moveTo(x - w, S);
    g.quadraticCurveTo(x - w * 0.5 + lean * 0.15, S - h * 0.6, x + lean, S - h);
    g.quadraticCurveTo(x + w * 0.7 + lean * 0.2, S - h * 0.55, x + w, S);
    g.fill();
  }
  const t = new THREE.CanvasTexture(el);
  t.anisotropy = 4;
  return t;
}

export class Tufts {
  readonly group = new THREE.Group();
  private cells: { m: THREE.Mesh; x: number; z: number }[] = [];

  constructor(c: CircuitModel, W: WorldUniforms, runs: { x: number; y: number; nx: number; ny: number; edge: number }[][], count: number, msaa: boolean) {
    this.group.name = "tufts";
    if (!count || c.biome === "desert") return;
    const rand = rng(c.file.key + 401), cls = W.uClass.value as THREE.DataTexture, r = W.uClassRect.value;
    const { width, height, data } = cls.image as { width: number; height: number; data: Uint8Array };
    const open = (x: number, y: number) => {
      const i = Math.floor((x - r.x) * r.z * width), j = Math.floor((-y - r.y) * r.w * height), q = (j * width + i) * 4;
      return i > 0 && j > 0 && i < width && j < height && data[q] < 70 && data[q + 1] < 70;
    };
    const spots = runs.flat(), cells = new Map<string, number[]>(), per = Math.max(1, Math.round(count / Math.max(1, spots.length)));
    for (const s of spots) for (let k = 0; k < per; k++) {
      // most at the foot of the rail, some scattered over the bank behind it
      const d = rand() < 0.72 ? -0.12 + (rand() - 0.5) * 0.5 : -(0.6 + rand() * 7), a = (rand() - 0.5) * 4.2;
      const x = s.x + s.nx * d - s.ny * a, y = s.y + s.ny * d + s.nx * a;
      if (!open(x, y) || s.edge < 1) continue;
      const near = c.centre.nearest(x, y, 24);
      if (near >= 0 && Math.hypot(c.centre.x[near] - x, c.centre.y[near] - y) < Math.max(c.left[near], c.right[near]) + 1) continue;
      const id = `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`, l = cells.get(id) ?? [];
      l.push(x, c.ground(x, y) - 0.03, -y, 0.5 + rand() * 0.75);
      cells.set(id, l);
    }
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI) / 3, cx = Math.cos(a) * 0.42, cz = Math.sin(a) * 0.42, b = pos.length / 3;
      pos.push(-cx, 0, -cz, cx, 0, cz, cx * 1.15, 0.52, cz * 1.15, -cx * 1.15, 0.52, -cz * 1.15);
      uv.push(0, 0, 1, 0, 1, 1, 0, 1);
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    const mat = worldify(new THREE.MeshStandardMaterial({ map: bladeSheet(), side: THREE.DoubleSide, roughness: 0.9, alphaToCoverage: msaa, alphaTest: msaa ? 0 : 0.4 }), W, {
      uniforms: { uA: { value: new THREE.Color(c.biome === "mediterranean" ? "#7d7c40" : "#465a2c") }, uB: { value: new THREE.Color(c.biome === "mediterranean" ? "#a39455" : "#6f7a40") } },
      vertexPars: `attribute vec4 iP; varying float vS;`,
      vertex: `{ vS = fract(iP.x * 7.13 + iP.z * 3.71); float a = vS * 6.283, d = distance(iP.xyz, cameraPosition), s = iP.w * (1.0 - smoothstep(62.0, 88.0, d));
        vec3 p = vec3(position.x * cos(a) - position.z * sin(a), position.y * (0.7 + 0.6 * vS), position.x * sin(a) + position.z * cos(a)) * s;
        p.xz += vec2(0.8, 0.6) * p.y * p.y * (0.5 + 0.35 * sin(uTime * 2.1 + iP.x * 0.35 + iP.z * 0.2));
        transformed = iP.xyz + p; }`.replace("uTime", "uTimeV"),
      fragmentPars: `uniform vec3 uA, uB; varying float vS;`,
      color: `{ float a = clamp((diffuseColor.a - 0.4) / max(fwidth(diffuseColor.a), 1e-4) + 0.5, 0.0, 1.0); if (a < 0.1) discard; float v = diffuseColor.g;
        diffuseColor = vec4(mix(uA, uB, fract(vS * 5.3)) * (0.25 + 1.15 * v) * mix(1.0, 0.65, uWet), a); }`,
      normal: `normal = normalize((viewMatrix * vec4(normalize(vec3(0.0, 1.0, 0.0) + (cameraPosition - vW) * vec3(0.012, 0.0, 0.012)), 0.0)).xyz);`,
    });
    // the wind needs the clock in the vertex stage too
    const compile = mat.onBeforeCompile;
    mat.onBeforeCompile = (s, rr) => { compile(s, rr); s.uniforms.uTimeV = W.uTime; s.vertexShader = s.vertexShader.replace("attribute vec4 iP;", "attribute vec4 iP; uniform float uTimeV;"); };
    for (const l of cells.values()) {
      const g = new THREE.InstancedBufferGeometry(), at = new Float32Array(l), box = new THREE.Box3();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.setAttribute("iP", new THREE.InstancedBufferAttribute(at, 4));
      g.instanceCount = l.length / 4;
      for (let i = 0; i < at.length; i += 4) box.expandByPoint(new THREE.Vector3(at[i], at[i + 1], at[i + 2]));
      g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      g.boundingSphere.radius += 1;
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      m.userData.noShadow = true;
      m.name = "tufts";
      this.group.add(m);
      this.cells.push({ m, x: g.boundingSphere.center.x, z: g.boundingSphere.center.z });
    }
  }

  /** Only draw what is near enough to be seen as grass. */
  update(cam: THREE.Vector3) {
    for (const k of this.cells) k.m.visible = Math.hypot(k.x - cam.x, k.z - cam.z) < 88 + CELL * 0.72;
  }
}
