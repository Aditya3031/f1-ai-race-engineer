/**
 * Photo-based ground surfaces (CC0, see public/replay/surfaces/LICENSE.md) and
 * the generated wear sheet of the road.
 *
 * The photos supply grain only: each is divided by its own average colour in the
 * shader, so how light or dark a surface is stays a per-circuit setting.
 */
import * as THREE from "three";
import { rng, type CircuitModel } from "@/lib/replay/circuit";

/** Layers of the surface arrays. */
export const LAYER = { asphalt: 0, pitlane: 1, gravel: 2, ground: 3, concrete: 4 } as const;

/** Average linear colour of one RGBA layer. */
function meanOf(px: Uint8Array) {
  const lin = Float32Array.from({ length: 256 }, (_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  const s = [0, 0, 0];
  for (let i = 0; i < px.length; i += 4) for (let k = 0; k < 3; k++) s[k] += lin[px[i + k]];
  return new THREE.Vector3(...s).multiplyScalar(4 / px.length);
}

export interface Surfaces { colour: THREE.DataArrayTexture; normal: THREE.DataArrayTexture; mean: THREE.Vector3[] }

export async function loadSurfaces(biome: CircuitModel["biome"], size: number): Promise<Surfaces> {
  const names = ["asphalt", "pitlane", "gravel", biome === "desert" ? "sand" : "grass", "concrete"];
  const g = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  g.canvas.width = g.canvas.height = size;
  const read = async (file: string) => {
    const r = await fetch(`/replay/surfaces/${file}.webp`);
    if (!r.ok) throw new Error(`Surface ${file} is missing (${r.status})`);
    return createImageBitmap(await r.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  };
  const pics = await Promise.all(names.flatMap((n) => [read(`${n}_c`), read(`${n}_n`)]));
  const stack = (k: 0 | 1) => {
    const out = new Uint8Array(size * size * 4 * names.length);
    names.forEach((_, i) => {
      g.drawImage(pics[i * 2 + k], 0, 0, size, size);
      out.set(g.getImageData(0, 0, size, size).data, i * size * size * 4);
    });
    const t = new THREE.DataArrayTexture(out, size, size, names.length);
    t.format = THREE.RGBAFormat;
    t.colorSpace = k ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = size > 512 ? 8 : 4;
    t.needsUpdate = true;
    return t;
  };
  const colour = stack(0), px = colour.image.data as Uint8Array, L = size * size * 4;
  const s = { colour, normal: stack(1), mean: names.map((_, i) => meanOf(px.subarray(i * L, (i + 1) * L))) };
  pics.forEach((p) => p.close());
  return s;
}

/** Width (m) across and length (m) along the road that one wear sheet covers. */
export const WEAR_W = 18, WEAR_L = 170;

/**
 * Wear on the road, drawn once and repeated along the lap. Illustrative: nobody
 * surveyed the marks, but the shader only shows skids where the field brakes.
 *   R skid strokes   G the rubbered groove (dark = rubber)   B paving strips, patches, stains   A joints and sealed cracks
 * R and G are read along the racing line, B and A across the road's own width.
 */
export function wearTexture(seed: number, low: boolean): THREE.DataTexture {
  const w = low ? 512 : 1024, h = low ? 1024 : 2048;
  const rand = rng(seed * 7 + 41);
  const px = w / WEAR_W, py = h / WEAR_L;
  const sheet = (paint: (g: CanvasRenderingContext2D) => void, base: string) => {
    const g = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    g.canvas.width = w;
    g.canvas.height = h;
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);
    paint(g);
    return g.getImageData(0, 0, w, h).data;
  };
  const wrapY = (g: CanvasRenderingContext2D, f: () => void) => { for (const o of [-h, 0, h]) { g.save(); g.translate(0, o); f(); g.restore(); } };

  // one tyre mark: fades in, bites, stops
  const mark = (g: CanvasRenderingContext2D, x: number, y: number, L: number, bend: number, width: number, rgb: string, a: number) => {
    const grad = g.createLinearGradient(0, y, 0, y + L);
    grad.addColorStop(0, `rgba(${rgb},0)`);
    grad.addColorStop(0.3, `rgba(${rgb},${a})`);
    grad.addColorStop(0.85, `rgba(${rgb},${a * 0.9})`);
    grad.addColorStop(1, `rgba(${rgb},0)`);
    g.strokeStyle = grad;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + bend * 0.2, y + L * 0.6, x + bend, y + L);
    g.stroke();
  };
  const spread = () => rand() + rand() + rand() - 1.5; // roughly bell-shaped, -1.5..1.5

  const skids = sheet((g) => {
    for (let i = 0; i < 96; i++) {
      const x = (WEAR_W / 2 + spread() * 2.6) * px, y = rand() * h, L = (5 + rand() ** 2 * 60) * py;
      const pair = rand() < 0.45, bend = spread() * 0.9 * px, a = 0.2 + rand() * 0.6, wide = (0.18 + rand() * 0.16) * px;
      wrapY(g, () => {
        // two ribs with a paler middle, the way a loaded tyre marks the road
        for (const o of pair ? [0, 1.6 * px] : [0]) for (const k of [-0.32, 0.32]) mark(g, x + o + k * wide, y, L, bend, wide * 0.42, "255,255,255", a);
      });
    }
  }, "#000");

  // the groove: rubber laid by hundreds of passes that never quite overlap
  const groove = sheet((g) => {
    for (let i = 0; i < 1500; i++) {
      const wander = rand() < 0.8 ? 0.62 : 1.7;
      const x = (WEAR_W / 2 + (rand() < 0.5 ? -0.8 : 0.8) + spread() * wander) * px, y = rand() * h, L = (10 + rand() * 60) * py;
      wrapY(g, () => mark(g, x, y, L, spread() * 0.35 * px, (0.05 + rand() ** 2 * 0.3) * px, "0,0,0", 0.05 + rand() * 0.13));
    }
    for (let i = 0; i < 420; i++) {
      const x = rand() * w, y = rand() * h;
      wrapY(g, () => mark(g, x, y, (4 + rand() * 30) * py, spread() * 0.3 * px, (0.03 + rand() * 0.12) * px, "0,0,0", 0.03 + rand() * 0.07));
    }
  }, "#fff");

  const paving = sheet((g) => {
    // laid in lanes about 4 m wide, each lorry-load a slightly different shade
    for (let k = 0; k < 5; k++) {
      let y = 0;
      while (y < h) {
        const L = (40 + rand() * 90) * py, v = 128 + (rand() - 0.5) * 38;
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.fillRect((k * 3.9 - 0.7) * px, y, 3.9 * px, Math.min(L, h - y));
        y += L;
      }
    }
    for (let i = 0; i < 5; i++) {
      const v = 78 + rand() * 40;
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(rand() * w, rand() * h * 0.92, (0.5 + rand() * 1.4) * px, (3 + rand() * 11) * py);
    }
    // oil, water and dust stains
    for (let i = 0; i < 150; i++) {
      const x = rand() * w, y = rand() * h, r = (0.1 + rand() ** 2 * 0.9) * px, v = rand() < 0.75 ? 0 : 255;
      wrapY(g, () => {
        const grad = g.createRadialGradient(x, y, 0, x, y, r);
        grad.addColorStop(0, `rgba(${v},${v},${v},${0.07 + rand() * 0.16})`);
        grad.addColorStop(1, `rgba(${v},${v},${v},0)`);
        g.fillStyle = grad;
        g.fillRect(x - r, y - r, r * 2, r * 2);
      });
    }
  }, "#808080");

  const cracks = sheet((g) => {
    g.strokeStyle = "#fff";
    // joints between the paving lanes and where one day's work stopped
    g.lineWidth = Math.max(1, 0.03 * px);
    for (let k = 1; k < 5; k++) { g.globalAlpha = 0.16 + rand() * 0.2; g.beginPath(); g.moveTo((k * 3.9 - 0.7) * px, 0); g.lineTo((k * 3.9 - 0.7) * px, h); g.stroke(); }
    g.globalAlpha = 0.3;
    g.lineWidth = Math.max(1, 0.06 * py);
    for (let k = 0; k < 2; k++) { const y = rand() * h; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    for (let i = 0; i < 7; i++) {
      const along = rand() < 0.7;
      let x = rand() * w, y = rand() * h;
      g.lineWidth = Math.max(1, (0.02 + rand() * 0.02) * px);
      g.globalAlpha = 0.4 + rand() * 0.5;
      const pts: [number, number][] = [[x, y]];
      let drift = 0;
      for (let k = 0; k < 40; k++) { drift = drift * 0.7 + (rand() - 0.5) * 0.1; x += (along ? drift : 0.32 + drift) * px; y += (along ? 0.7 : drift * 0.6) * py; pts.push([x, y]); }
      wrapY(g, () => { g.beginPath(); pts.forEach(([a, b]) => g.lineTo(a, b)); g.stroke(); });
    }
  }, "#000");

  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < out.length; i += 4) { out[i] = skids[i]; out[i + 1] = groove[i]; out[i + 2] = paving[i]; out[i + 3] = cracks[i]; }
  const t = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = low ? 4 : 16;
  t.needsUpdate = true;
  return t;
}

export interface Lamp { p: THREE.Vector3; aim: THREE.Vector3 }

/**
 * How floodlights reach the ground: rg = horizontal pull towards the light,
 * b = brightness (1 = the usual level on the road), a = steepness.
 * Lamp positions are modelled (they are not on the map), so the pools are too.
 */
export function floodMap(c: CircuitModel, lamps: Lamp[]): { map: THREE.DataTexture; gain: number } {
  const { n, m, step, x0, y0 } = c.grid;
  const w = (n - 1) * step, h = (m - 1) * step;
  const S = 6, W = Math.ceil(w / S), H = Math.ceil(h / S);
  const E = new Float32Array(W * H), X = new Float32Array(W * H), Z = new Float32Array(W * H), Y = new Float32Array(W * H);
  const R = 150, r = Math.ceil(R / S);
  for (const l of lamps) {
    const ci = Math.round((l.p.x - x0) / S), cj = Math.round((l.p.z + y0 + h) / S);
    const dir = l.aim.clone().sub(l.p).normalize();
    for (let j = Math.max(0, cj - r); j <= Math.min(H - 1, cj + r); j++)
      for (let i = Math.max(0, ci - r); i <= Math.min(W - 1, ci + r); i++) {
        const x = x0 + i * S, z = j * S - (y0 + h);
        const dx = l.p.x - x, dz = l.p.z - z, dy = l.p.y - c.ground(x, -z);
        const d2 = dx * dx + dy * dy + dz * dz, d = Math.sqrt(d2);
        const beam = Math.max(0, -(dx * dir.x + dy * dir.y + dz * dir.z) / d);
        const e = ((beam ** 5 + 0.05) * (dy / d) * 1000) / d2;
        const k = j * W + i;
        E[k] += e;
        X[k] += (dx / d) * e;
        Y[k] += (dy / d) * e;
        Z[k] += (dz / d) * e;
      }
  }
  let sum = 0;
  const p = c.centre;
  for (let i = 0; i < p.n; i++) sum += E[Math.min(H - 1, Math.max(0, Math.round((-p.y[i] + y0 + h) / S))) * W + Math.min(W - 1, Math.max(0, Math.round((p.x[i] - x0) / S)))];
  const norm = p.n / Math.max(sum, 1e-6);
  const out = new Uint16Array(W * H * 4), F = THREE.DataUtils.toHalfFloat;
  for (let k = 0; k < W * H; k++) {
    const e = E[k] || 1e-6;
    out[k * 4] = F(X[k] / e);
    out[k * 4 + 1] = F(Z[k] / e);
    out[k * 4 + 2] = F(Math.min(3, E[k] * norm));
    out[k * 4 + 3] = F(Y[k] / e);
  }
  const t = new THREE.DataTexture(out, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return { map: t, gain: norm * 1000 };
}
