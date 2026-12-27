/** The safety car: a plain sports coupe with a roof light bar. Its position is recorded. */
import * as THREE from "three";

export function buildSafetyCar() {
  const group = new THREE.Group();
  // x, half width, sill, belt, roof
  const keys = [[2.28, 0.7, 0.3, 0.52, 0], [2.1, 0.86, 0.2, 0.66, 0], [1.5, 0.95, 0.18, 0.78, 0], [0.75, 0.96, 0.17, 0.86, 0], [0.15, 0.96, 0.17, 0.9, 0.36], [-0.5, 0.96, 0.17, 0.92, 0.4], [-1.2, 0.98, 0.18, 0.95, 0.24], [-1.8, 0.96, 0.22, 0.95, 0.02], [-2.2, 0.86, 0.32, 0.86, 0], [-2.28, 0.8, 0.4, 0.8, 0]];
  const pos: number[] = [], idx: number[] = [], col: number[] = [];
  const N = 13;
  for (const [x, w, y0, y1, r] of keys) {
    const pts = [[-w * 0.9, y0], [-w, y0 + 0.12], [-w, y1 - 0.14], [-w * 0.94, y1], [-w * 0.78, y1 + r * 0.55], [-w * 0.6, y1 + r], [0, y1 + r + 0.03], [w * 0.6, y1 + r], [w * 0.78, y1 + r * 0.55], [w * 0.94, y1], [w, y1 - 0.14], [w, y0 + 0.12], [w * 0.9, y0]];
    pts.forEach(([z, y], j) => {
      pos.push(x, y, z);
      const glass = r > 0.1 && (j === 4 || j === 8 || j === 3 || j === 9);
      col.push(...(glass ? [0.02, 0.022, 0.025] : [0.55, 0.02, 0.025]));
    });
  }
  for (let i = 0; i + 1 < keys.length; i++) for (let j = 0; j + 1 < N; j++) {
    const a = i * N + j;
    idx.push(a, a + 1, a + N, a + 1, a + N + 1, a + N);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const body = new THREE.Mesh(g, new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.2, clearcoat: 1, side: THREE.DoubleSide }));
  body.castShadow = body.receiveShadow = true;
  group.add(body);
  const wheel = new THREE.CylinderGeometry(0.35, 0.35, 0.28, 24).rotateX(Math.PI / 2);
  const rubber = new THREE.MeshStandardMaterial({ color: "#131313", roughness: 0.7 });
  for (const x of [1.35, -1.3]) for (const z of [0.83, -0.83]) {
    const w = new THREE.Mesh(wheel, rubber);
    w.position.set(x, 0.35, z);
    w.castShadow = true;
    group.add(w);
  }
  const lights = new THREE.MeshBasicMaterial({ color: new THREE.Color(7, 3, 0.05), toneMapped: false });
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, 0.95), lights);
  bar.position.set(-0.45, 1.4, 0);
  group.add(bar);
  return { group, lights };
}
