/** Terrain, verges, run-off and water, painted from OpenStreetMap areas. */
import * as THREE from "three";
import { rng, smoothstep, type CircuitModel } from "@/lib/replay/circuit";
import { TOWNS } from "@/lib/replay/places";
import { ownColour, ownPars, ownUniforms, type Own } from "./own";
import { Builder, liteTier, worldify, type WorldUniforms } from "./shared";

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
  const order: [string, string][] = [["city", "#00ff00"], ["wood", "#0000ff"], ["scrub", "#000090"], ["urban", "#004800"], ["grass", "#000000"], ["paved", "#00ff00"], ["gravel", "#ff0000"]];
  for (const [k, col] of order) for (const a of c.file.areas) if (a.k === k) poly(a.p, col);
  for (const a of c.file.areas) if (a.k === "lawn" || a.k === "tarmac") poly(a.p, a.k === "lawn" ? "#000000" : "#00ff00");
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
  // a light blur turns the stair-steps of the raster into smooth outlines
  for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
    const i = (y * pw + x) * 4, l = x ? -4 : 0, r = x < pw - 1 ? 4 : 0, u = y ? -pw * 4 : 0, d = y < ph - 1 ? pw * 4 : 0;
    for (let k = i; k < i + 3; k++)
      out[k] = (px[k] * 4 + (px[k + l] + px[k + r] + px[k + u] + px[k + d]) * 2 + px[k + l + u] + px[k + r + u] + px[k + l + d] + px[k + r + d]) >> 4;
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
  temperate: { a: "#37452a", b: "#465533", dry: "#6b6845", wood: "#282e1e", bump: 1 },
  tropical: { a: "#3b4b2b", b: "#4d5e36", dry: "#746c48", wood: "#2f3a20", bump: 1 },
  mediterranean: { a: "#6b7038", b: "#83823f", dry: "#a3925a", wood: "#474a26", bump: 1 },
  desert: { a: "#a5957c", b: "#b6a68d", dry: "#96836a", wood: "#7d7a50", bump: 0.5 },
};

export function groundMaterial(c: CircuitModel, W: WorldUniforms, theirs: Own | null = null) {
  const own = theirs?.ground ? theirs : null; // structures alone leave the land as it is
  const pal = BASE[c.biome];
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  return worldify(mat, W, {
    uniforms: {
      uA: { value: new THREE.Color(pal.a) },
      uB: { value: new THREE.Color(pal.b) },
      uDry: { value: new THREE.Color(pal.dry) },
      uWood: { value: new THREE.Color(pal.wood) },
      uBump: { value: pal.bump },
      uCity: { value: c.file.areas.some((a) => a.k === "city") ? 1 : 0 },
      uDesert: { value: c.biome === "desert" ? 1 : 0 },
      ...(own ? ownUniforms(own) : {}),
    },
    vertexPars: `attribute vec2 aMow; varying vec2 vMow;`,
    vertex: `vMow = aMow;`,
    fragmentPars: `uniform vec3 uA, uB, uDry, uWood; uniform float uBump, uDesert, uCity; varying vec2 vMow; float gPave, gGrav, gDist, gWet, gRake; ${own ? ownPars(own) : ""}`,
    color: `
      vec2 q = vW.xz;
      gDist = length(vW - cameraPosition);
      vec4 cls = classAt(vW);
      vec2 ruv = (q - uClassRect.xy) * uClassRect.zw;
      if (ruv.x < 0.0 || ruv.y < 0.0 || ruv.x > 1.0 || ruv.y > 1.0) cls = vec4(0.0, uCity * (1.0 - smoothstep(35.0, 90.0, vW.y)), 0.0, 0.0);
      vec4 n1 = texture2D(uNoise, q * 0.0021), n2 = texture2D(uNoise, q * 0.023), n3 = texture2D(uNoise, q * 0.27);
      float edge = (n3.g - 0.5) * 0.5;
      // where tarmac and gravel meet, one ends where the other begins: nothing grows in between
      float both = cls.r + cls.g, seam = smoothstep(0.5, 0.75, both);
      gPave = smoothstep(0.44, 0.56, mix(cls.g, cls.g / max(both, 0.01), seam) + edge * 0.18);
      gGrav = mix(smoothstep(0.44, 0.56, cls.r + edge * 0.34), 1.0 - gPave, seam);
      float open = (1.0 - gPave) * (1.0 - gGrav);
      vec3 col = vec3(0.0);
      if (open > 0.0) {
        vec3 g = grain(3, q * 0.62);
        #ifndef LITE
        g = mix(g, vec3(1.0), 0.35 * smoothstep(20.0, 120.0, gDist)) * mix(vec3(1.0), grain(3, q.yx * 0.093 + 0.2), 0.55);
        #endif
        if (uDesert > 0.5) col = mix(uA, uB, n1.r) * (0.84 + 0.3 * n2.g) * mix(vec3(1.0), g, 0.8);
        else {
          vec3 grass = mix(uA, uB, smoothstep(0.25, 0.75, n1.r * 0.6 + n2.r * 0.4));
          #ifdef LITE
            float clump = 0.0;
          #else
            // clumps the size of a hand, a stride and a car: what grass shows once single blades are too small to see
            float c1 = texture2D(uNoise, q * 0.83).g - 0.5, c2 = texture2D(uNoise, q.yx * 0.171 + 0.37).g - 0.5, c3 = texture2D(uNoise, q * 0.052 + 0.11).g - 0.5;
            float clump = c1 * 0.75 * (1.0 - smoothstep(40.0, 160.0, gDist)) + c2 * 0.8 + c3 * 0.45;
            // fields beyond the circuit: each cut at its own time and in its own direction, hedges between them
            float wild = (1.0 - smoothstep(0.12, 0.42, cls.a)) * (1.0 - smoothstep(0.2, 0.5, cls.b));
            ${(own && !own.rim) || TOWNS[c.file.key] ? "wild = 0.0; // no farm fields round a circuit in a city" : ""}
            if (wild > 0.01) {
              vec2 f = q / 145.0 + (n1.rg - 0.5) * 0.5, id = floor(f), fr = fract(f), best = vec2(0.0); float d1 = 9.0, d2 = 9.0;
              for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
                vec2 o = vec2(float(i), float(j)), k = id + o; vec2 h = fract(sin(vec2(dot(k, vec2(127.1, 311.7)), dot(k, vec2(269.5, 183.3)))) * 43758.5453);
                float d = length(o + 0.15 + 0.7 * h - fr); if (d < d1) { d2 = d1; d1 = d; best = h; } else if (d < d2) d2 = d;
              }
              float a = best.x * 3.1416, row = dot(q, vec2(cos(a), sin(a))) * 0.62, line = sin(row) * (1.0 - clamp(fwidth(row) * 0.6, 0.0, 1.0));
              vec3 field = mix(uA * 0.9, uB * 1.18, best.y);
              field = mix(field, uDry * 1.25, step(0.74, fract(best.x * 7.7)) * 0.75);
              field *= 1.0 + 0.09 * line;
              field = mix(field, uWood * 0.62, 1.0 - smoothstep(0.012, 0.028, d2 - d1 + (c2 + c3) * 0.02));
              grass = mix(grass, field, wild * 0.9);
            }
          #endif
          grass = mix(grass, uDry, smoothstep(0.56, 0.86, n1.g * 0.5 + n2.g * 0.5 + clump * 0.35) * 0.42);
          // bare, trodden patches break up the lawn
          grass = mix(grass, vec3(0.13, 0.10, 0.065), smoothstep(0.68, 0.86, n2.g * 0.6 + n3.r * 0.4) * 0.34);
          grass *= vec3(1.0 + 0.62 * clump, 1.0 + 0.5 * clump, 1.0 + 0.42 * clump);
          // mown in strips alongside the road
          grass *= 1.0 + 0.2 * (smoothstep(0.42, 0.58, abs(fract(vMow.y / 5.2) - 0.5) * 2.0) - 0.5) * smoothstep(0.4, 1.2, vMow.y) * step(0.5, vMow.x);
          col = grass * g;
        }
        col = mix(col, uWood * (0.5 + 0.5 * g), smoothstep(0.3, 0.7, cls.b + edge));
      }
      if (gPave > 0.0) {
        vec3 g = mix(vec3(1.0), grain(1, q * 0.5), 0.7) * mix(vec3(1.0), grain(1, q.yx * 0.117), 0.4);
        col = mix(col, mix(0.078, 0.125, n2.r * 0.6 + n1.g * 0.4) * g * (0.9 + 0.2 * n3.g), gPave);
      }
      if (gGrav > 0.0) {
        vec3 g = mix(grain(2, q * 0.55), vec3(1.0), 0.3 * smoothstep(20.0, 120.0, gDist));
        // raked into furrows, scuffed where cars have run through
        float bend = dot(q, vec2(0.83, 0.56)) + (n2.r - 0.5) * 5.0, far = clamp(fwidth(bend) * 1.6, 0.0, 1.0);
        gRake = sin(bend * 9.0) * (1.0 - far) * smoothstep(0.25, 0.55, n2.g);
        vec3 stone = mix(vec3(0.205, 0.180, 0.143), vec3(0.315, 0.280, 0.228), n2.r * 0.6 + n1.g * 0.4) * g;
        stone *= (1.0 + 0.16 * gRake) * (0.82 + 0.36 * n3.g) * (1.0 - 0.28 * smoothstep(0.55, 0.8, n2.g));
        col = mix(col, stone, gGrav);
      }
      // between the blades it is darker than on top of them
      if (uPlan < 0.5 && uLawn.y > 0.0 && uDesert < 0.5) col *= 1.0 - 0.3 * open * (1.0 - smoothstep(0.6, 1.0, cls.b)) * (1.0 - smoothstep(uLawn.y * 0.12, uLawn.y * 0.8, gDist * uLawn.x));
      ${own ? ownColour(own) : ""}
      gWet = uWet * (1.0 - 0.3 * gGrav);
      col *= mix(1.0, 0.58, gWet);
      diffuseColor.rgb = col;`,
    plan: `gGrav > 0.5 ? 0.25 : open > 0.5 && cls.b < 0.6 ? uDesert > 0.5 ? 0.0 : clamp(0.78 + 0.5 * (n2.r - 0.5) + 0.3 * (n3.g - 0.5) - 0.3 * smoothstep(0.6, 0.8, n2.g * 0.6 + n3.r * 0.4) - 0.1 * step(0.5, vMow.x) * step(vMow.y, 6.0), 0.54, 1.0) : 0.0`,
    rough: `
      roughnessFactor = mix(0.97, 0.84, gPave);
      roughnessFactor = mix(roughnessFactor, 0.62, gWet * open);
      roughnessFactor = mix(roughnessFactor, 0.2, uWet * gPave * smoothstep(0.35, 0.65, n2.r * 0.6 + n1.g * 0.4));`,
    normal: liteTier() ? "" : `
      { float fade = 1.0 - smoothstep(12.0, 110.0, gDist);
        if (fade > 0.0) {
          vec3 r = gGrav > 0.5 ? relief(2, vW.xz * 0.55) * vec3(1.2, 1.2, 1.0) : gPave > 0.5 ? relief(1, vW.xz * 0.5) * mix(1.0, 0.4, uWet) : relief(3, vW.xz * 0.62) * uBump;
          if (gGrav > 0.5) r.xy += vec2(0.83, -0.56) * gRake * 0.35;
          normal = normalize(normal + (viewMatrix * vec4(r.x * fade, 0.0, -r.y * fade, 0.0)).xyz);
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
      mesh.renderOrder = 3;
      out.add(mesh);
    }
  out.add(farLand(c, mat));
  return out;
}

/** Height of the sea in the circuit's own frame, whose zero is the lowest point of the road. */
export const seaLevel = (c: CircuitModel) => c.file.sea_m ?? -c.file.altitude_m;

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
        z = z < seaLevel(c) - 0.5 ? z - 8 * f : z + hill * flat * f; // the sea stays flat to the horizon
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
  mesh.renderOrder = 4;
  return mesh;
}

export function buildWater(c: CircuitModel, W: WorldUniforms): THREE.Group | null {
  const out = new THREE.Group();
  for (const kind of ["water", "sea"] as const) { const m = sheet(c, W, kind); if (m) out.add(m); }
  return out.children.length ? out : null;
}
function sheet(c: CircuitModel, W: WorldUniforms, kind: "water" | "sea"): THREE.Mesh | null {
  const b = new Builder(), sea = seaLevel(c);
  for (const a of c.file.areas) {
    if (a.k !== kind) continue;
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i < a.p.length - 2; i += 2) pts.push(new THREE.Vector2(a.p[i] / 10, a.p[i + 1] / 10));
    if (pts.length < 3) continue;
    const lv = a.k === "sea" ? sea : a.z !== undefined ? a.z : pts.map((p) => c.ground(p.x, p.y)).sort((x, y) => x - y)[Math.floor(pts.length * 0.25)] + 0.25;
    const base = b.count;
    if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
    for (const p of pts) b.vert([p.x, lv, -p.y], [0, 1, 0]);
    for (const f of THREE.ShapeUtils.triangulateShape(pts, [])) b.tri(base + f[0], base + f[1], base + f[2]);
  }
  if (!b.count) return null;
  const mat = worldify(new THREE.MeshStandardMaterial(kind === "sea" ? { color: "#0f4560", roughness: 0.16, metalness: 0, envMapIntensity: 0.45 } : { color: "#16262a", roughness: 0.06, metalness: 0 }), W, {
    normal: `{ vec2 u = vW.xz * 0.05; float t = uTime * 0.02;
      vec2 a = texture2D(uNoise, u + t).rg + texture2D(uNoise, u * 2.3 - t).gr - 1.0;
      normal = normalize((viewMatrix * vec4(a.x * 0.07, 1.0, a.y * 0.07, 0.0)).xyz); }`,
  });
  const mesh = new THREE.Mesh(b.build(), mat);
  mesh.receiveShadow = true;
  return mesh;
}
