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
 *   R skid strokes   G fine lengthwise streaks   B paving strips and patches   A sealed cracks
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

  const skids = sheet((g) => {
    for (let i = 0; i < 74; i++) {
      const x = (WEAR_W / 2 + (rand() + rand() - 1) * 4.2) * px, y = rand() * h, L = (6 + rand() ** 2 * 52) * py;
      const pair = rand() < 0.45, bend = (rand() - 0.5) * 1.6 * px, a = 0.16 + rand() * 0.5, wide = (0.16 + rand() * 0.16) * px;
      wrapY(g, () => {
        for (const o of pair ? [0, 1.6 * px] : [0]) {
          const grad = g.createLinearGradient(0, y, 0, y + L);
          grad.addColorStop(0, "rgba(255,255,255,0)");
          grad.addColorStop(0.25, `rgba(255,255,255,${a})`);
          grad.addColorStop(0.92, `rgba(255,255,255,${a * 0.9})`);
          grad.addColorStop(1, "rgba(255,255,255,0)");
          g.strokeStyle = grad;
          // two ribs with a paler middle, the way a loaded tyre marks the road
          for (const k of [-0.32, 0.32]) {
            g.lineWidth = wide * 0.42;
            g.beginPath();
            g.moveTo(x + o + k * wide, y);
            g.quadraticCurveTo(x + o + k * wide + bend * 0.2, y + L * 0.6, x + o + k * wide + bend, y + L);
            g.stroke();
          }
        }
      });
    }
  }, "#000");

  const streaks = sheet((g) => {
    for (let i = 0; i < 2600; i++) {
      const x = rand() * w, y = rand() * h, L = (2 + rand() * 26) * py, v = rand() < 0.5 ? 0 : 255;
      g.strokeStyle = `rgba(${v},${v},${v},${0.03 + rand() * 0.1})`;
      g.lineWidth = 1 + rand() * 0.14 * px;
      wrapY(g, () => { g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rand() - 0.5) * 2, y + L); g.stroke(); });
    }
  }, "#808080");

  const paving = sheet((g) => {
    // laid in lanes about 4 m wide, each lorry-load a slightly different shade
    for (let k = 0; k < 5; k++) {
      let y = 0;
      while (y < h) {
        const L = (24 + rand() * 60) * py, v = 128 + (rand() - 0.5) * 34;
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.fillRect((k * 3.9 - 0.7) * px, y, 3.9 * px, Math.min(L, h - y));
        y += L;
      }
    }
    for (let i = 0; i < 5; i++) {
      const v = rand() < 0.7 ? 78 + rand() * 24 : 160 + rand() * 20;
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(rand() * w, rand() * h * 0.92, (0.7 + rand() * 2.2) * px, (2 + rand() * 9) * py);
    }
  }, "#808080");

  const cracks = sheet((g) => {
    g.strokeStyle = "#fff";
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
  for (let i = 0; i < out.length; i += 4) { out[i] = skids[i]; out[i + 1] = streaks[i]; out[i + 2] = paving[i]; out[i + 3] = cracks[i]; }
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
export function floodMap(c: CircuitModel, lamps: Lamp[]): THREE.DataTexture {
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
  return t;
}
