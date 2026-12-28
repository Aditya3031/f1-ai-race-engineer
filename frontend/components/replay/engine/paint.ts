/** Textures the cars wear: one livery sheet per team, shut lines, and lettering. */
import * as THREE from "three";
import { liveryFor, type Livery } from "@/lib/replay/livery";
import type { Manifest } from "@/lib/replay/types";
import { dashPrint } from "./dash";

export interface CarPaint {
  /** a layer per team */
  sheets: THREE.DataArrayTexture;
  detail: THREE.Texture;
  /** R: lettering, G: its outline */
  text: THREE.Texture;
  /** the steering wheel's face and digits: see dash.ts */
  dash: THREE.Texture;
  teams: { team: string; look: Livery }[];
}

/** Lettering atlas, in pixels: the size of each kind of cell, and the row where each kind starts. The shader in carlook.ts reads the same numbers. */
export const TEXT = { w: 2048, h: 2080, num: [256, 160], word: [1024, 160], digit: [128, 64], ring: [1024, 96], code: [256, 96] } as const;
export const TEXT_TOP = { num: 0, word: 480, digit: 1440, ring: 1504, code: 1792 } as const;
export const COMPOUNDS = ["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"] as const;

const picture = async (name: string) => {
  const r = await fetch(`/replay/car/${name}.webp`);
  if (!r.ok) throw new Error(`Car texture ${name} is missing (${r.status})`);
  return createImageBitmap(await r.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
};

/** For a team without a painted sheet: its colours in a plain scheme on the same layout. */
function plainSheet(g: CanvasRenderingContext2D, l: Livery, w: number, h: number) {
  const k = w / 2048, body = (512 * h) / 768;
  g.fillStyle = l.primary;
  g.fillRect(0, 0, w, h);
  g.fillStyle = l.secondary;
  g.beginPath();
  g.moveTo(0, body);
  for (const [x, y] of [[0, 120], [240, 300], [700, 270], [1200, 265], [1300, 330], [2048, 330], [2048, 512]]) g.lineTo(x * k, y * k);
  g.fill();
  g.fillRect(1024 * k, 640 * k, 512 * k, 128 * k);
  g.fillStyle = l.accent;
  for (const [x, y, a, b] of [[0, 716, 1024, 52], [1536, 512, 256, 60], [1792, 512, 256, 50], [1140, 268, 700, 5]]) g.fillRect(x * k, y * k, a * k, b * k);
}

/** All the teams' sheets in one texture array. Alpha means paint over bare carbon, not transparency. */
export async function loadPaint(m: Manifest, small: boolean): Promise<CarPaint> {
  const teams = [...new Set(m.drivers.map((d) => d.team))].map((team) => ({ team, look: liveryFor(team, m.drivers.find((d) => d.team === team)!.color, m.year) }));
  const w = small ? 1024 : 2048, h = small ? 384 : 768;
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const g = cv.getContext("2d", { willReadFrequently: true })!;
  const pics = await Promise.all(teams.map(({ look }) => (look.sheet ? picture(look.sheet) : null)));
  const px = new Uint8Array(w * h * 4 * teams.length);
  teams.forEach(({ look }, i) => {
    g.clearRect(0, 0, w, h);
    const p = pics[i];
    if (p) { g.drawImage(p, 0, 0, w, h); p.close(); } else plainSheet(g, look, w, h);
    px.set(g.getImageData(0, 0, w, h).data, i * w * h * 4);
  });
  const sheets = new THREE.DataArrayTexture(px, w, h, teams.length);
  sheets.format = THREE.RGBAFormat;
  sheets.colorSpace = THREE.SRGBColorSpace;
  sheets.magFilter = THREE.LinearFilter;
  sheets.minFilter = THREE.LinearMipmapLinearFilter;
  sheets.generateMipmaps = true;
  sheets.anisotropy = small ? 2 : 8;
  sheets.needsUpdate = true;

  const detail = new THREE.Texture(await picture("detail"));
  detail.flipY = false;
  detail.minFilter = THREE.LinearMipmapLinearFilter;
  detail.anisotropy = small ? 2 : 8;
  detail.needsUpdate = true;
  return { sheets, detail, text: lettering(m, teams.map((t) => t.look.word)), dash: dashPrint(small), teams };
}

function lettering(m: Manifest, words: string[]) {
  const c = document.createElement("canvas");
  c.width = TEXT.w;
  c.height = TEXT.h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, TEXT.w, TEXT.h);
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  const write = (s: string, x: number, y: number, w: number, outline: number) => {
    if (outline) { g.strokeStyle = "#0f0"; g.lineWidth = outline; g.strokeText(s, x, y, w); g.fillStyle = "#ff0"; } else g.fillStyle = "#f00";
    g.fillText(s, x, y, w);
  };
  g.font = "italic 800 150px 'Arial Narrow', 'Roboto Condensed', Arial, sans-serif";
  m.drivers.forEach((d, i) => write(String(d.number), (i % 8) * 256 + 122, Math.floor(i / 8) * 160 + 86, 216, 12));
  g.font = "italic 800 138px 'Arial Narrow', 'Roboto Condensed', Arial, sans-serif";
  words.forEach((s, i) => {
    const x = (i % 2) * 1024 + 512, y = TEXT_TOP.word + Math.floor(i / 2) * 160 + 86;
    // stretch the word to the same length for every team
    const k = Math.min(1.7, 960 / g.measureText(s).width);
    g.save();
    g.translate(x, y);
    g.scale(k, 1);
    write(s, 0, 0, 2000, 0);
    g.restore();
  });
  g.font = "700 60px Arial, sans-serif";
  "N12345678".split("").forEach((s, i) => write(s, i * 128 + 64, TEXT_TOP.digit + 34, 110, 0));
  // the driver's three letters, beside the cockpit
  g.font = "italic 800 92px 'Arial Narrow', 'Roboto Condensed', Arial, sans-serif";
  m.drivers.forEach((d, i) => write(d.code, (i % 8) * 256 + 128, TEXT_TOP.code + Math.floor(i / 8) * 96 + 52, 236, 0));
  // tyre lettering: half a turn per strip
  COMPOUNDS.forEach((s, i) => {
    const x = (i % 2) * 1024, y = TEXT_TOP.ring + Math.floor(i / 2) * 96;
    g.font = "italic 900 84px 'Arial Black', Arial, sans-serif";
    g.save();
    g.translate(x + 512, y + 50);
    write(s === "INTERMEDIATE" ? "INTER" : s, 0, 0, 400, 0);
    g.restore();
  });
  // two channels are enough, and a quarter of the memory of the canvas
  const px = g.getImageData(0, 0, TEXT.w, TEXT.h).data, rg = new Uint8Array(TEXT.w * TEXT.h * 2);
  for (let i = 0, k = 0; i < px.length; i += 4) { rg[k++] = px[i]; rg[k++] = px[i + 1]; }
  const t = new THREE.DataTexture(rg, TEXT.w, TEXT.h, THREE.RGFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
