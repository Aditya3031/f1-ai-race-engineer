/**
 * Lettering for boards, gantries and garages. Only names that belong to the race
 * itself (circuit, event, country, team), so no sponsor's mark is copied or invented.
 */
import * as THREE from "three";
import { Builder, worldify, type WorldUniforms } from "./shared";
import type { Frame } from "./works";

export interface Sign { u0: number; v0: number; u1: number; v1: number; aspect: number }

const W = 2048, ROW = 128;

export class Signs {
  private g: CanvasRenderingContext2D;
  private x = 0;
  private y = 0;
  private known = new Map<string, Sign>();
  private b = new Builder();

  /** `H` is the height of the sheet, 128 for every row of lettering */
  constructor(private H = 2048) {
    const el = document.createElement("canvas");
    el.width = W;
    el.height = H;
    this.g = el.getContext("2d")!;
  }

  /** `wide` is width over height. `bar` paints a slanted band at both ends. */
  make(text: string, bg: string, fg: string, wide = 6, bar?: string): Sign {
    const key = [text, bg, fg, wide, bar].join("|");
    const old = this.known.get(key);
    if (old) return old;
    const g = this.g, w = Math.min(W, Math.round(ROW * wide));
    if (this.x + w > W) { this.x = 0; this.y += ROW; }
    if (this.y + ROW > this.H) return this.known.values().next().value!;
    g.save();
    g.beginPath();
    g.rect(this.x, this.y, w, ROW);
    g.clip();
    g.translate(this.x, this.y);
    g.fillStyle = bg;
    g.fillRect(0, 0, w, ROW);
    let pad = 30;
    if (bar) {
      g.fillStyle = bar;
      for (const s of [0, 1]) {
        g.beginPath();
        if (s) { g.moveTo(w, 0); g.lineTo(w - 74, 0); g.lineTo(w - 38, ROW); g.lineTo(w, ROW); } else { g.moveTo(0, 0); g.lineTo(38, 0); g.lineTo(74, ROW); g.lineTo(0, ROW); }
        g.fill();
      }
      pad = 92;
    }
    g.fillStyle = fg;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = "italic 800 92px 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif";
    g.fillText(text, w / 2, ROW / 2 + 5, w - pad * 2);
    g.restore();
    const s = { u0: (this.x + 1) / W, u1: (this.x + w - 1) / W, v0: 1 - (this.y + ROW - 1) / this.H, v1: 1 - (this.y + 1) / this.H, aspect: w / ROW };
    this.known.set(key, s);
    this.x += w;
    return s;
  }

  /** Hang a sign in a frame: lower-left corner (u, h), at distance d, reading left to right as seen from outside. */
  hang(f: Frame, s: Sign, u: number, h: number, d: number, width: number, height = width / s.aspect, mirror = false) {
    const [a, b] = mirror ? [u + width, u] : [u, u + width];
    const p = [f(a, h, d), f(b, h, d), f(b, h + height, d), f(a, h + height, d)];
    const e = p[1].map((v, i) => v - p[0][i]), k = p[3].map((v, i) => v - p[0][i]);
    const n = [e[1] * k[2] - e[2] * k[1], e[2] * k[0] - e[0] * k[2], e[0] * k[1] - e[1] * k[0]], l = Math.hypot(n[0], n[1], n[2]) || 1;
    const q = this.b.vert(p[0], n.map((v) => v / l), s.u0, s.v0);
    this.b.vert(p[1], n.map((v) => v / l), s.u1, s.v0);
    this.b.vert(p[2], n.map((v) => v / l), s.u1, s.v1);
    this.b.vert(p[3], n.map((v) => v / l), s.u0, s.v1);
    this.b.quad(q, q + 1, q + 2, q + 3);
  }

  /** Any quad, corners lower-left first and counter-clockwise. */
  patch(p: ArrayLike<number>[], n: number[], s: Sign) {
    const q = this.b.vert(p[0], n, s.u0, s.v0);
    this.b.vert(p[1], n, s.u1, s.v0);
    this.b.vert(p[2], n, s.u1, s.v1);
    this.b.vert(p[3], n, s.u0, s.v1);
    this.b.quad(q, q + 1, q + 2, q + 3);
  }

  build(world: WorldUniforms, night: boolean): THREE.Mesh | null {
    if (!this.b.count) return null;
    const t = new THREE.CanvasTexture(this.g.canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    const mat = worldify(new THREE.MeshStandardMaterial({ map: t, roughness: 0.42, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), world, {
      color: `{ vec4 n = texture2D(uNoise, vW.xz * 0.09 + vW.y * 0.2); diffuseColor.rgb *= 0.84 + 0.2 * n.g; }`,
      emissive: night ? `totalEmissiveRadiance += diffuseColor.rgb * 0.16;` : "",
    });
    const m = new THREE.Mesh(this.b.build(), mat);
    m.receiveShadow = true;
    m.name = "signs";
    m.userData.noShadow = true;
    return m;
  }
}
