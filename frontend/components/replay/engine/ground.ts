/** Terrain, verges, run-off and water, painted from OpenStreetMap areas. */
import * as THREE from "three";
import { rng, smoothstep, type CircuitModel } from "@/lib/replay/circuit";
import { Builder, worldify, type WorldUniforms } from "./shared";

/** Land cover rasterised to a texture: R gravel, G paved, B woodland floor, A distance-to-track mask. */
export function classMap(c: CircuitModel, size: number, W: WorldUniforms): THREE.DataTexture {
  const { n, m, step, x0, y0 } = c.grid;
  const w = (n - 1) * step, h = (m - 1) * step;
  const pw = w >= h ? size : Math.round((size * w) / h), ph = w >= h ? Math.round((size * h) / w) : size;
  const canvas = (cw: number, ch: number) => {
    const el = document.createElement("canvas");
    el.width = cw;
    el.height = ch;
    const g = el.getContext("2d", { willReadFrequently: true })!;
    return g;
  };
  const g = canvas(pw, ph);
  g.fillStyle = "#000";
  g.fillRect(0, 0, pw, ph);
  const X = (x: number) => ((x - x0) / w) * pw;
  const Z = (y: number) => ((y0 + h - y) / h) * ph; // three's +z is south
  const poly = (p: number[], fill: string) => {
    g.beginPath();
    for (let i = 0; i < p.length; i += 2) g.lineTo(X(p[i] / 10), Z(p[i + 1] / 10));
    g.closePath();
    g.fillStyle = fill;
    g.fill();
  };
  const order: [string, string][] = [["wood", "#0000ff"], ["scrub", "#000090"], ["urban", "#004800"], ["grass", "#000000"], ["paved", "#00ff00"], ["gravel", "#ff0000"]];
  for (const [k, col] of order) for (const a of c.file.areas) if (a.k === k) poly(a.p, col);
  g.lineCap = g.lineJoin = "round";
  const widths: Record<string, number> = { raceway: 10, kart: 7, major: 9, road: 6, minor: 4, track: 2.6 };
  for (const l of c.file.lines) {
    const lw = l.k === "barrier" ? 0 : (l.w ?? widths[l.k] ?? 0);
    if (!lw) continue;
    g.beginPath();
    for (let i = 0; i < l.p.length; i += 2) g.lineTo(X(l.p[i] / 10), Z(l.p[i + 1] / 10));
    g.strokeStyle = l.k === "track" ? "#6a3000" : "#00e000";
    g.lineWidth = (lw / w) * pw;
    g.stroke();
  }
  const near = canvas(256, 256);
  near.fillStyle = "#000";
  near.fillRect(0, 0, 256, 256);
  near.lineJoin = "round";
  near.globalCompositeOperation = "lighter";
  near.scale(256 / w, 256 / h);
  for (let k = 0; k < 8; k++) {
    near.beginPath();
    for (let i = 0; i < c.centre.n; i += 6) near.lineTo(c.centre.x[i] - x0, y0 + h - c.centre.y[i]);
    near.closePath();
    near.strokeStyle = "rgb(36,36,36)";
    near.lineWidth = 60 + k * 32;
    near.stroke();
  }
  const g2 = canvas(pw, ph);
  g2.imageSmoothingQuality = "high";
  g2.drawImage(near.canvas, 0, 0, pw, ph);
  const px = g.getImageData(0, 0, pw, ph).data;
  const nr = g2.getImageData(0, 0, pw, ph).data;
  const out = new Uint8Array(px.length);
  for (let i = 0; i < px.length; i += 4) {
    out[i] = px[i];
    out[i + 1] = px[i + 1];
    out[i + 2] = px[i + 2];
    out[i + 3] = nr[i];
  }
  const t = new THREE.DataTexture(out, pw, ph, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  W.uClass.value = t;
  W.uClassRect.value.set(x0, -(y0 + h), 1 / w, 1 / h);
  return t;
}

const BASE: Record<string, { a: string; b: string; dry: string; wood: string; bump: number }> = {
  temperate: { a: "#46572a", b: "#5a6b34", dry: "#7e7c4a", wood: "#2c331d", bump: 1 },
  tropical: { a: "#4a6030", b: "#62773c", dry: "#87804f", wood: "#34421f", bump: 1 },
  mediterranean: { a: "#6b7038", b: "#83823f", dry: "#a3925a", wood: "#474a26", bump: 1 },
  desert: { a: "#b39b77", b: "#c4ad88", dry: "#a58c69", wood: "#7d7a50", bump: 0.5 },
};

export function groundMaterial(c: CircuitModel, W: WorldUniforms) {
  const pal = BASE[c.biome];
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  return worldify(mat, W, {
    uniforms: {
      uA: { value: new THREE.Color(pal.a) },
      uB: { value: new THREE.Color(pal.b) },
      uDry: { value: new THREE.Color(pal.dry) },
      uWood: { value: new THREE.Color(pal.wood) },
      uBump: { value: pal.bump },
      uDesert: { value: c.biome === "desert" ? 1 : 0 },
    },
    fragmentPars: `uniform vec3 uA, uB, uDry, uWood; uniform float uBump, uDesert; float gPave, gGrav, gFine;`,
    color: `
      vec2 q = vW.xz;
      vec4 cls = classAt(vW);
      vec2 ruv = (q - uClassRect.xy) * uClassRect.zw;
      if (ruv.x < 0.0 || ruv.y < 0.0 || ruv.x > 1.0 || ruv.y > 1.0) cls = vec4(0.0);
      vec4 n1 = texture2D(uNoise, q * 0.0021), n2 = texture2D(uNoise, q * 0.023), n3 = texture2D(uNoise, q * 0.27);
      gFine = texture2D(uNoise, q * 0.9).g * 0.6 + n3.b * 0.4;
      float blades = mix(0.5, n3.g, 0.8) * 0.45 + gFine * 0.55;
      vec3 grass = mix(uA, uB, smoothstep(0.25, 0.75, n1.r * 0.6 + n2.r * 0.4));
      grass = mix(grass, uDry, smoothstep(0.55, 0.85, n1.g * 0.5 + n2.g * 0.5) * 0.55);
      grass *= 0.62 + 0.76 * blades;
      if (uDesert > 0.5) grass = mix(uA, uB, n1.r) * (0.86 + 0.28 * n2.g) * (0.92 + 0.16 * gFine);
      vec3 gravel = mix(vec3(0.29, 0.255, 0.205), vec3(0.40, 0.36, 0.295), n2.r) * (0.62 + 0.76 * n3.b * gFine * 1.6);
      vec3 paved = mix(vec3(0.075), vec3(0.125), n2.r * 0.6 + n1.g * 0.4) * (0.86 + 0.28 * gFine);
      vec3 wood = uWood * (0.6 + 0.8 * blades);
      float edge = (n3.g - 0.5) * 0.5;
      gPave = smoothstep(0.42, 0.58, cls.g + edge * 0.25);
      gGrav = smoothstep(0.42, 0.58, cls.r + edge * 0.4);
      vec3 col = mix(grass, wood, smoothstep(0.3, 0.7, cls.b + edge));
      col = mix(col, paved, gPave);
      col = mix(col, gravel, gGrav);
      col *= mix(1.0, 0.62, uWet * (1.0 - 0.3 * gGrav));
      diffuseColor.rgb = col;`,
    rough: `
      roughnessFactor = mix(0.96, 0.86, gPave);
      roughnessFactor = mix(roughnessFactor, 0.42, uWet * gPave * (0.6 + 0.4 * gFine));`,
    normal: `
      { float fade = 1.0 - smoothstep(30.0, 160.0, length(vW - cameraPosition));
        if (fade > 0.0) {
          vec2 e = vec2(0.006, 0.0); vec2 u = vW.xz * 0.12;
          float h0 = texture2D(uNoise, u).g, hx = texture2D(uNoise, u + e.xy).g, hy = texture2D(uNoise, u + e.yx).g;
          vec3 wn = vec3((h0 - hx), 0.0, (h0 - hy)) * 2.2 * fade * uBump * (1.0 - 0.85 * gPave);
          normal = normalize(normal + (viewMatrix * vec4(wn, 0.0)).xyz);
        } }`,
  });
}

/** The fine height field around the circuit, the surveyed land beyond, and a far skirt. */
export function buildGround(c: CircuitModel, mat: THREE.Material): THREE.Group {
  const out = new THREE.Group();
  const { n, m, step, x0, y0, h } = c.grid;
  const TILE = 40;
  for (let ty = 0; ty < m - 1; ty += TILE)
    for (let tx = 0; tx < n - 1; tx += TILE) {
      const nx = Math.min(TILE, n - 1 - tx), ny = Math.min(TILE, m - 1 - ty);
      const pos = new Float32Array((nx + 1) * (ny + 1) * 3), nor = new Float32Array(pos.length);
      for (let j = 0; j <= ny; j++)
        for (let i = 0; i <= nx; i++) {
          const a = tx + i, b = ty + j, q = (j * (nx + 1) + i) * 3;
          const H = (u: number, v: number) => h[Math.min(m - 1, Math.max(0, v)) * n + Math.min(n - 1, Math.max(0, u))];
          pos[q] = x0 + a * step;
          pos[q + 1] = H(a, b);
          pos[q + 2] = -(y0 + b * step);
          const dx = (H(a + 1, b) - H(a - 1, b)) / (2 * step), dy = (H(a, b + 1) - H(a, b - 1)) / (2 * step);
          const l = Math.hypot(dx, dy, 1);
          nor[q] = -dx / l;
          nor[q + 1] = 1 / l;
          nor[q + 2] = dy / l;
        }
      const idx = new Uint16Array(nx * ny * 6);
      let k = 0;
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const a = j * (nx + 1) + i;
          idx.set([a, a + 1, a + nx + 2, a, a + nx + 2, a + nx + 1], k);
          k += 6;
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      out.add(mesh);
    }
  out.add(farLand(c, mat));
  return out;
}

/** Surveyed terrain outside the fine grid; past the survey's edge it only fades into haze. */
function farLand(c: CircuitModel, mat: THREE.Material): THREE.Mesh {
  const N = 150, half = c.demSize / 2, [cx, cy] = c.file.terrain.centre_m;
  const { n, m, step, x0, y0 } = c.grid;
  const gx1 = x0 + (n - 1) * step, gy1 = y0 + (m - 1) * step;
  const axis = Array.from({ length: N + 1 }, (_, i) => {
    const u = (i / N) * 2 - 1;
    return Math.abs(u) < 0.72 ? (u / 0.72) * half : Math.sign(u) * (half + ((Math.abs(u) - 0.72) / 0.28) ** 2 * 9000);
  });
  const pos = new Float32Array((N + 1) ** 2 * 3);
  const rand = rng(c.file.key + 3);
  const waves = Array.from({ length: 5 }, () => [rand() * 0.0016 - 0.0008, rand() * 0.0016 - 0.0008, rand() * 6]);
  const flat = c.biome === "desert" ? 3 : c.biome === "tropical" ? 14 : 26;
  for (let j = 0; j <= N; j++)
    for (let i = 0; i <= N; i++) {
      const x = cx + axis[i], y = cy + axis[j], q = (j * (N + 1) + i) * 3;
      const over = Math.max(0, Math.abs(axis[i]) - half, Math.abs(axis[j]) - half);
      let z = c.demHeight(x, y);
      if (over > 0) {
        const f = smoothstep(0, 1500, over);
        let hill = 0;
        for (const [a, b, p] of waves) hill += Math.sin(x * a + y * b + p);
        z += hill * flat * f;
      }
      const inside = Math.min(x - x0, gx1 - x, y - y0, gy1 - y);
      if (inside > 0) z -= smoothstep(0, 60, inside) * 25; // hidden beneath the fine grid
      pos[q] = x;
      pos[q + 1] = z;
      pos[q + 2] = -y;
    }
  const idx: number[] = [];
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const inx = Math.min(axis[i] + cx - x0, gx1 - (axis[i + 1] + cx)), iny = Math.min(axis[j] + cy - y0, gy1 - (axis[j + 1] + cy));
      if (inx > 90 && iny > 90) continue;
      const a = j * (N + 1) + i;
      idx.push(a, a + 1, a + N + 2, a, a + N + 2, a + N + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = false;
  return mesh;
}

export function buildWater(c: CircuitModel, W: WorldUniforms): THREE.Mesh | null {
  const b = new Builder();
  for (const a of c.file.areas) {
    if (a.k !== "water") continue;
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i < a.p.length - 2; i += 2) pts.push(new THREE.Vector2(a.p[i] / 10, a.p[i + 1] / 10));
    if (pts.length < 3) continue;
    const lv = pts.map((p) => c.ground(p.x, p.y)).sort((x, y) => x - y)[Math.floor(pts.length * 0.25)] + 0.25;
    const base = b.count;
    if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
    for (const p of pts) b.vert([p.x, lv, -p.y], [0, 1, 0]);
    for (const f of THREE.ShapeUtils.triangulateShape(pts, [])) b.tri(base + f[0], base + f[1], base + f[2]);
  }
  if (!b.count) return null;
  const mat = worldify(new THREE.MeshStandardMaterial({ color: "#16262a", roughness: 0.06, metalness: 0 }), W, {
    normal: `{ vec2 u = vW.xz * 0.05; float t = uTime * 0.02;
      vec2 a = texture2D(uNoise, u + t).rg + texture2D(uNoise, u * 2.3 - t).gr - 1.0;
      normal = normalize((viewMatrix * vec4(a.x * 0.07, 1.0, a.y * 0.07, 0.0)).xyz); }`,
  });
  const mesh = new THREE.Mesh(b.build(), mat);
  mesh.receiveShadow = true;
  return mesh;
}
