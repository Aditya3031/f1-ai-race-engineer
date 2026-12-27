/** The safety car: a plain sports coupe with a roof light bar. Its position is recorded; its shape and colour are generic. */
import * as THREE from "three";

type Quad = [number[], number[], number[], number[]];

function mesh(quads: Quad[], material: THREE.Material, smooth = true) {
  const pos: number[] = [], idx: number[] = [], seen = new Map<string, number>();
  for (const q of quads) {
    const id = q.map((p) => {
      const key = smooth ? p.map((v) => v.toFixed(3)).join() : `${pos.length}`;
      let i = seen.get(key);
      if (i === undefined) { i = pos.length / 3; pos.push(...p); seen.set(key, i); }
      return i;
    });
    idx.push(id[0], id[1], id[2], id[0], id[2], id[3]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, material);
  m.castShadow = m.receiveShadow = true;
  return m;
}

const lerpKeys = (keys: number[][], x: number, k: number) => {
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1][0] > x) i++;
  const a = keys[i], b = keys[i + 1], u = Math.min(1, Math.max(0, (a[0] - x) / (a[0] - b[0]))), s = u * u * (3 - 2 * u);
  return a[k] + (b[k] - a[k]) * s;
};

export function buildSafetyCar() {
  const group = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color: "#9c0d12", roughness: 0.32, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.06, side: THREE.DoubleSide });
  const glass = new THREE.MeshPhysicalMaterial({ color: "#07090b", roughness: 0.08, metalness: 0, clearcoat: 1, side: THREE.DoubleSide });
  const black = new THREE.MeshStandardMaterial({ color: "#0b0b0c", roughness: 0.75, side: THREE.DoubleSide });

  // body: x, half width, sill height, shoulder height, crown above the shoulder
  const keys = [[2.3, 0.6, 0.3, 0.46, 0.03], [2.18, 0.84, 0.2, 0.58, 0.05], [1.8, 0.95, 0.16, 0.7, 0.07], [1.32, 0.99, 0.15, 0.8, 0.06], [0.7, 0.93, 0.15, 0.82, 0.08], [-0.4, 0.92, 0.15, 0.84, 0.05], [-1.35, 1.0, 0.16, 0.9, 0.04], [-1.95, 0.96, 0.24, 0.93, 0.03], [-2.24, 0.84, 0.36, 0.9, 0.02]];
  const X = 44, N = 18, rings: number[][][] = [];
  for (let i = 0; i <= X; i++) {
    const x = 2.3 - (4.54 * i) / X, w = lerpKeys(keys, x, 1), lo = lerpKeys(keys, x, 2), hi = lerpKeys(keys, x, 3), top = lerpKeys(keys, x, 4);
    rings.push(Array.from({ length: N + 1 }, (_, j) => {
      const a = (j / N) * Math.PI, c = Math.cos(a), s = Math.sin(a), z = -Math.sign(c) * Math.pow(Math.abs(c), 0.34) * w;
      return [x, lo + (hi - lo) * Math.pow(s, 0.42) + top * (1 - (z / w) ** 2), z];
    }));
  }
  const body: Quad[] = [];
  for (let i = 0; i < X; i++) for (let j = 0; j < N; j++) body.push([rings[i][j], rings[i][j + 1], rings[i + 1][j + 1], rings[i + 1][j]]);
  for (const r of [rings[0], rings[X]]) {
    const mid = [r[0][0], (r[0][1] + r[N >> 1][1]) / 2, 0];
    for (let j = 0; j < N; j++) body.push([mid, r[j], r[j + 1], mid]);
  }
  group.add(mesh(body, paint));

  // cabin: glass all round, painted roof
  const cab = [[0.86, 0.84, 0.74, 0.7], [0.08, 1.24, 0.82, 0.56], [-0.3, 1.28, 0.83, 0.57], [-0.8, 1.23, 0.82, 0.55], [-1.75, 0.95, 0.72, 0.5]]; // x, top y, half width at the shoulder, at the top
  const sides: Quad[] = [], roof: Quad[] = [], ends: Quad[] = [];
  for (let i = 0; i + 1 < cab.length; i++) {
    const [x0, y0, b0, t0] = cab[i], [x1, y1, b1, t1] = cab[i + 1];
    for (const s of [1, -1]) sides.push([[x0, 0.82, s * b0], [x0, y0, s * t0], [x1, y1, s * t1], [x1, 0.82, s * b1]]);
    for (let j = 0; j < 6; j++) {
      const p = (x: number, y: number, w: number, k: number) => { const u = k / 3 - 1; return [x, y + 0.045 * (1 - u * u), u * w]; };
      (i === 1 || i === 2 ? roof : ends).push([p(x0, y0, t0, j), p(x0, y0, t0, j + 1), p(x1, y1, t1, j + 1), p(x1, y1, t1, j)]);
    }
  }
  group.add(mesh(sides, glass, false), mesh(roof, paint), mesh(ends, glass));

  const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    b.position.set(x, y, z);
    b.castShadow = true;
    group.add(b);
  };
  const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 3, 2.8) }), tail = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.03, 0.02) });
  box(0.1, 0.2, 1.05, 2.27, 0.35, 0, black);                                                   // grille
  box(0.4, 0.03, 1.78, 2.1, 0.13, 0, black);                                                   // splitter
  box(0.3, 0.16, 1.5, -2.14, 0.32, 0, black);                                                  // diffuser
  box(0.26, 0.03, 1.6, -2.1, 1.22, 0, black);                                                  // rear wing
  for (const z of [0.5, -0.5]) box(0.12, 0.3, 0.04, -2.05, 1.07, z, black);
  for (const z of [0.68, -0.68]) { box(0.12, 0.06, 0.24, 2.1, 0.58, z, lamp); box(0.06, 0.05, 0.42, -2.22, 0.76, z * 0.8, tail); }

  const arch = new THREE.CircleGeometry(0.405, 28), tyre = new THREE.CylinderGeometry(0.35, 0.35, 0.27, 28).rotateX(Math.PI / 2);
  const rim = new THREE.CylinderGeometry(0.262, 0.262, 0.285, 28).rotateX(Math.PI / 2), hub = new THREE.CylinderGeometry(0.22, 0.05, 0.02, 10, 1, true).rotateX(Math.PI / 2);
  const alloy = new THREE.MeshStandardMaterial({ color: "#5a5d61", roughness: 0.35, metalness: 0.8, side: THREE.DoubleSide, flatShading: true });
  for (const x of [1.34, -1.34]) for (const s of [1, -1]) {
    for (const [g, m, z] of [[tyre, black, 0.875], [rim, black, 0.875], [hub, alloy, 1.022]] as const) {
      const w = new THREE.Mesh(g, m);
      w.position.set(x, 0.35, s * z);
      if (s < 0 && g === hub) w.rotation.y = Math.PI;
      w.castShadow = g === tyre;
      group.add(w);
    }
    const a = new THREE.Mesh(arch, black);
    a.position.set(x, 0.37, s * 1.003);
    if (s < 0) a.rotation.y = Math.PI;
    group.add(a);
  }
  const lights = new THREE.MeshBasicMaterial({ color: new THREE.Color(7, 3, 0.05), toneMapped: false });
  box(0.2, 0.05, 0.9, -0.42, 1.345, 0, black);
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.07, 0.84), lights);
  bar.position.set(-0.42, 1.395, 0);
  group.add(bar);
  return { group, lights };
}
