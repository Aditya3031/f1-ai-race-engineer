/**
 * Procedural circuit geometry around the measured centreline.
 *
 * Only the centreline and its elevation are measured. Width, kerbs, run-off,
 * barriers, terrain, grandstands and the pit building are modelled from it
 * with simple rules (kerbs on the inside of each official corner and on the
 * exit, gravel on the outside of tight corners, barriers behind the run-off)
 * so the track reads like a circuit. The page labels them as modelled.
 */
import * as THREE from "three";
import { TRACK_HALF_WIDTH, frameIndex, type LabCorner, type TrackFrame } from "@/lib/lab";

export const KERB_W = 1.6;
export const RUNOFF_W = 20;
const BARRIER_H = 1.2;

/** Fast "distance to nearest centreline point" lookups via a grid hash. */
export class TrackIndex {
  private cells = new Map<string, number[]>();
  constructor(private frame: TrackFrame, private cell = 25) {
    frame.pos.forEach((p, i) => {
      const k = this.key(p.x, p.z);
      (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(i);
    });
  }
  private key(x: number, z: number) {
    return `${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`;
  }
  /** Nearest distance from (x, z) to centreline points, ignoring indices within `skip` of `self`. */
  nearest(x: number, z: number, self = -1, skip = 0): number {
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    let best = Infinity;
    const n = this.frame.n;
    for (let dx = -2; dx <= 2; dx++)
      for (let dz = -2; dz <= 2; dz++) {
        const list = this.cells.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (const i of list) {
          if (self >= 0) {
            const d = Math.abs(i - self);
            if (Math.min(d, n - d) <= skip) continue;
          }
          const p = this.frame.pos[i];
          const dd = Math.hypot(p.x - x, p.z - z);
          if (dd < best) best = dd;
        }
      }
    return best;
  }
}

/** A closed strip between lateral offsets a and b (+ = left), following the surface.
 * Triangles are wound to face up whichever order a and b come in. */
export function ribbon(
  frame: TrackFrame,
  a: number,
  b: number,
  lift: number | ((i: number, side: 0 | 1) => number),
  vScale = 8,
  color?: (i: number, side: 0 | 1) => THREE.Color,
  include?: (i: number) => boolean,
): THREE.BufferGeometry {
  const n = frame.n;
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const liftAt = typeof lift === "number" ? () => lift : lift;
  for (let i = 0; i <= n; i++) {
    const k = i % n;
    const c = frame.pos[k];
    const l = frame.left[k];
    for (const side of [0, 1] as const) {
      const off = side === 0 ? a : b;
      pos.push(c.x + l.x * off, c.y + liftAt(k, side), c.z + l.z * off);
      uv.push(side, (i === n ? frame.length : frame.s[k]) / vScale);
      if (color) {
        const cc = color(k, side);
        col.push(cc.r, cc.g, cc.b);
      }
    }
    if (i < n && (!include || include(k))) {
      const v = i * 2;
      if (a > b) idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      else idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  if (color) g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export interface KerbPlan {
  /** per centreline index: kerb on the left / right edge */
  left: Uint8Array;
  right: Uint8Array;
}

/** Kerbs on the inside through each corner and on the outside of the exit. */
export function planKerbs(frame: TrackFrame, corners: LabCorner[]): KerbPlan {
  const left = new Uint8Array(frame.n);
  const right = new Uint8Array(frame.n);
  const mark = (arr: Uint8Array, s0: number, s1: number) => {
    for (let s = s0; s <= s1; s += frame.length / frame.n) arr[frameIndex(frame, s)] = 1;
  };
  for (const c of corners) {
    const span = Math.min(45, 15 + c.angle_deg * 0.25);
    const inside = c.direction === "L" ? left : right;
    const outside = c.direction === "L" ? right : left;
    mark(inside, c.s_m - span, c.s_m + span * 0.6);
    mark(outside, c.s_m + span * 0.3, c.s_m + span * 1.6);
  }
  return { left, right };
}

export function kerbGeometry(frame: TrackFrame, plan: KerbPlan): THREE.BufferGeometry {
  const red = new THREE.Color("#d0221b");
  const white = new THREE.Color("#f2f2f2");
  const stripe = (i: number) => (Math.floor(frame.s[i] / 2.5) % 2 ? red : white);
  const parts = [
    ribbon(frame, TRACK_HALF_WIDTH + KERB_W, TRACK_HALF_WIDTH - 0.05, (_i, side) => (side === 0 ? 0.03 : 0.1), 2.5, stripe, (i) => plan.left[i] === 1),
    ribbon(frame, -TRACK_HALF_WIDTH + 0.05, -TRACK_HALF_WIDTH - KERB_W, (_i, side) => (side === 0 ? 0.1 : 0.03), 2.5, stripe, (i) => plan.right[i] === 1),
  ];
  return mergeGeometries(parts);
}

/** Run-off colour: gravel on the outside of tight corners, grass elsewhere. */
export function runoffColor(frame: TrackFrame, side: "L" | "R") {
  const gravel = new THREE.Color("#b49a6e");
  const grass = new THREE.Color("#46733b");
  const tmp = new THREE.Color();
  return (i: number) => {
    const k = frame.curvature[i];
    // the outside of a left turn is the right-hand side, and vice versa
    const outside = (side === "R" && k > 0) || (side === "L" && k < 0);
    const tight = Math.min(1, Math.abs(k) * 110);
    return tmp.copy(grass).lerp(gravel, outside ? tight : 0);
  };
}

/** Vertical barrier walls behind the run-off, skipped where they would cut another part of the track. */
export function barrierGeometry(frame: TrackFrame, index: TrackIndex, offset: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const n = frame.n;
  const wall = new THREE.Color("#c9ccd2");
  const band = [new THREE.Color("#d0221b"), new THREE.Color("#f4f4f4")];
  const ok = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const c = frame.pos[i];
    const l = frame.left[i];
    const x = c.x + l.x * offset;
    const z = c.z + l.z * offset;
    ok[i] = index.nearest(x, z, i, 40) > Math.abs(offset) - 2 ? 1 : 0;
  }
  let v = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (!ok[i] || !ok[j]) continue;
    const quad = [i, j];
    for (const k of quad) {
      const c = frame.pos[k];
      const l = frame.left[k];
      const x = c.x + l.x * offset;
      const z = c.z + l.z * offset;
      const top = band[Math.floor(frame.s[k] / 6) % 2];
      pos.push(x, c.y - 0.6, z, x, c.y + BARRIER_H * 0.75, z, x, c.y + BARRIER_H * 0.75, z, x, c.y + BARRIER_H, z);
      col.push(wall.r, wall.g, wall.b, wall.r, wall.g, wall.b, top.r, top.g, top.b, top.r, top.g, top.b);
    }
    // two stacked quads (wall + painted band), both faces drawn via DoubleSide
    idx.push(v, v + 4, v + 1, v + 1, v + 4, v + 5, v + 2, v + 6, v + 3, v + 3, v + 6, v + 7);
    v += 8;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Rolling terrain that meets the track: inverse-distance heights from the centreline. */
export function terrainGeometry(frame: TrackFrame, margin = 600, res = 160): THREE.BufferGeometry {
  const xs = frame.pos.map((p) => p.x);
  const zs = frame.pos.map((p) => p.z);
  const minX = Math.min(...xs) - margin;
  const maxX = Math.max(...xs) + margin;
  const minZ = Math.min(...zs) - margin;
  const maxZ = Math.max(...zs) + margin;
  const g = new THREE.PlaneGeometry(maxX - minX, maxZ - minZ, res, res);
  g.rotateX(-Math.PI / 2);
  g.translate((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
  const step = Math.max(1, Math.floor(frame.n / 300));
  const sx: number[] = [];
  const sy: number[] = [];
  const sz: number[] = [];
  for (let i = 0; i < frame.n; i += step) {
    sx.push(frame.pos[i].x);
    sy.push(frame.pos[i].y);
    sz.push(frame.pos[i].z);
  }
  const p = g.attributes.position as THREE.BufferAttribute;
  const lowest = Math.min(...sy);
  for (let v = 0; v < p.count; v++) {
    const x = p.getX(v);
    const z = p.getZ(v);
    let wsum = 0;
    let hsum = 0;
    let dmin = Infinity;
    for (let k = 0; k < sx.length; k++) {
      const d2 = (sx[k] - x) ** 2 + (sz[k] - z) ** 2 + 400;
      const w = 1 / (d2 * d2);
      wsum += w;
      hsum += w * sy[k];
      dmin = Math.min(dmin, d2);
    }
    const h = hsum / wsum;
    // sink the terrain under the asphalt near the track, ease towards the lowest level far away
    const far = Math.min(1, Math.max(0, (Math.sqrt(dmin) - 120) / 500));
    p.setY(v, h * (1 - far) + lowest * far - 0.6 - 2 * far);
  }
  g.computeVertexNormals();
  return g;
}

export function mergeGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  let base = 0;
  for (const g of parts) {
    const p = g.attributes.position.array;
    const u = g.attributes.uv?.array;
    const c = g.attributes.color?.array;
    for (let i = 0; i < p.length; i++) pos.push(p[i]);
    if (u) for (let i = 0; i < u.length; i++) uv.push(u[i]);
    if (c) for (let i = 0; i < c.length; i++) col.push(c[i]);
    const ix = g.index!.array;
    for (let i = 0; i < ix.length; i++) idx.push(ix[i] + base);
    base += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  if (uv.length) out.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  if (col.length) out.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  out.setIndex(idx);
  out.computeVertexNormals();
  return out;
}

// --- canvas textures ----------------------------------------------------------

function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void, repeat = true) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Asphalt grain with darker rubbered racing groove in the middle. */
export function asphaltTexture() {
  return canvasTexture(256, 256, (ctx) => {
    ctx.fillStyle = "#3a3c42";
    ctx.fillRect(0, 0, 256, 256);
    const img = ctx.getImageData(0, 0, 256, 256);
    for (let i = 0; i < img.data.length; i += 4) {
      const n = (Math.random() - 0.5) * 34;
      img.data[i] += n;
      img.data[i + 1] += n;
      img.data[i + 2] += n;
    }
    ctx.putImageData(img, 0, 0);
    const g = ctx.createLinearGradient(0, 0, 256, 0);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(0.35, "rgba(10,10,12,0.35)");
    g.addColorStop(0.65, "rgba(10,10,12,0.35)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  });
}

export function grassTexture() {
  return canvasTexture(256, 256, (ctx) => {
    ctx.fillStyle = "#4f7a3f";
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 5000; i++) {
      const v = 60 + Math.random() * 70;
      ctx.fillStyle = `rgba(${v * 0.55},${v},${v * 0.45},0.35)`;
      ctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
    }
    // mowing stripes
    for (let y = 0; y < 256; y += 64) {
      ctx.fillStyle = "rgba(255,255,255,0.035)";
      ctx.fillRect(0, y, 256, 32);
    }
  });
}

export function crowdTexture() {
  return canvasTexture(256, 64, (ctx) => {
    ctx.fillStyle = "#2a2d36";
    ctx.fillRect(0, 0, 256, 64);
    const colours = ["#e10600", "#f5f5f5", "#ff8700", "#1e41ff", "#00d2be", "#ffd400", "#6b6b6b", "#2b4562"];
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = colours[Math.floor(Math.random() * colours.length)];
      ctx.fillRect(Math.random() * 256, Math.random() * 64, 2, 3);
    }
  });
}

export function checkerTexture() {
  return canvasTexture(64, 64, (ctx) => {
    for (let x = 0; x < 8; x++)
      for (let y = 0; y < 8; y++) {
        ctx.fillStyle = (x + y) % 2 ? "#111" : "#f5f5f5";
        ctx.fillRect(x * 8, y * 8, 8, 8);
      }
  });
}
