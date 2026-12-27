/**
 * A 2022-25 ground-effect F1 car, built from lofted sections in code. It is a
 * generic chassis to the regulation dimensions (wheelbase 3.6 m, width 2.0 m,
 * 18-inch wheels), not a copy of any team's bodywork; liveries are approximate
 * team colours without sponsors.
 *
 * Car space: +x forward, +y up, +z right, origin on the ground between the axles.
 */
import * as THREE from "three";
import { Builder } from "./shared";

export const AXLE_F = 1.8, AXLE_R = -1.8, WHEEL_R = 0.36;
export const TRACK_F = 0.835, TRACK_R = 0.785;

/** Material zones. 12 and up are painted surfaces whose livery is drawn per pixel in the shader. */
export const Z = { carbon: 0, primary: 1, secondary: 2, accent: 3, black: 4, metal: 5, helmet: 6, visor: 7, light: 8, tcam: 9, glow: 10, screen: 11, hull: 12, cover: 13, pod: 14, plate: 15 } as const;

type V3 = [number, number, number];
type ZoneOf = (x: number, y: number, z: number, u: number) => number;

class Body extends Builder {
  constructor() { super({ aZone: 1 }); }

  /** Skin a series of closed or open point rows. */
  loft(rows: V3[][], zone: ZoneOf | number, flip = false, closeU = false) {
    const nu = rows[0].length, base = this.count;
    const at = (i: number, j: number) => rows[Math.min(rows.length - 1, Math.max(0, i))][closeU ? (j + nu) % nu : Math.min(nu - 1, Math.max(0, j))];
    for (let i = 0; i < rows.length; i++)
      for (let j = 0; j < nu; j++) {
        const p = rows[i][j];
        const a = at(i - 1, j), b = at(i + 1, j), c = at(i, j - 1), d = at(i, j + 1);
        const e: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], f: V3 = [d[0] - c[0], d[1] - c[1], d[2] - c[2]];
        let n: V3 = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
        const l = Math.hypot(...n) || 1;
        n = n.map((v) => (v / l) * (flip ? -1 : 1)) as V3;
        this.vert(p, n, j / (nu - 1), i / (rows.length - 1), { aZone: [typeof zone === "number" ? zone : zone(p[0], p[1], p[2], j / (nu - 1))] });
      }
    const cols = closeU ? nu : nu - 1;
    for (let i = 0; i + 1 < rows.length; i++)
      for (let j = 0; j < cols; j++) {
        const j1 = (j + 1) % nu;
        const q = [base + i * nu + j, base + (i + 1) * nu + j, base + (i + 1) * nu + j1, base + i * nu + j1];
        if (flip) this.quad(q[0], q[3], q[2], q[1]);
        else this.quad(q[0], q[1], q[2], q[3]);
      }
  }

  /** Flat fan closing the end of a loft. */
  cap(row: V3[], n: V3, zone: number, reverse = false) {
    const m: V3 = [0, 0, 0];
    for (const p of row) for (let k = 0; k < 3; k++) m[k] += p[k] / row.length;
    const c = this.vert(m, n, 0, 0, { aZone: [zone] });
    const ids = row.map((p) => this.vert(p, n, 0, 0, { aZone: [zone] }));
    for (let i = 0; i < ids.length; i++) {
      const a = ids[i], b = ids[(i + 1) % ids.length];
      if (reverse) this.tri(c, b, a);
      else this.tri(c, a, b);
    }
  }

  tube(path: V3[], radius: number | ((t: number) => number), zone: ZoneOf | number, sides = 8, flat = 1) {
    const pts = path.map((p) => new THREE.Vector3(...p));
    const rows: V3[][] = [];
    let ref = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < pts.length; i++) {
      const t = pts[Math.min(i + 1, pts.length - 1)].clone().sub(pts[Math.max(i - 1, 0)]).normalize();
      if (Math.abs(t.dot(ref)) > 0.95) ref = new THREE.Vector3(1, 0, 0);
      const a = new THREE.Vector3().crossVectors(t, ref).normalize(), b = new THREE.Vector3().crossVectors(a, t);
      const r = typeof radius === "number" ? radius : radius(i / (pts.length - 1));
      rows.push(Array.from({ length: sides + 1 }, (_, k) => {
        const th = (k / sides) * Math.PI * 2;
        return pts[i].clone().addScaledVector(a, Math.cos(th) * r).addScaledVector(b, Math.sin(th) * r * flat).toArray() as V3;
      }));
    }
    this.loft(rows, zone, true);
  }

  box(c: V3, s: V3, zone: number, yaw = 0) {
    const g = new THREE.BoxGeometry(...s).rotateY(yaw).translate(...c);
    this.geo(g, zone);
  }

  geo(g: THREE.BufferGeometry, zone: number | ZoneOf) {
    const p = g.getAttribute("position"), n = g.getAttribute("normal"), base = this.count;
    for (let i = 0; i < p.count; i++)
      this.vert([p.getX(i), p.getY(i), p.getZ(i)], [n.getX(i), n.getY(i), n.getZ(i)], 0, 0, { aZone: [typeof zone === "number" ? zone : zone(p.getX(i), p.getY(i), p.getZ(i), 0)] });
    const ix = g.getIndex();
    if (ix) for (let i = 0; i < ix.count; i++) this.idx.push(base + ix.getX(i));
    else for (let i = 0; i < p.count; i++) this.idx.push(base + i);
  }
}

/** Interpolate keyed parameters with a smooth (Catmull-Rom) curve. */
function keyed(keys: number[][], x: number): number[] {
  // keys sorted by descending x
  let i = 0;
  while (i + 2 < keys.length && keys[i + 1][0] > x) i++;
  const a = keys[Math.max(0, i - 1)], b = keys[i], c = keys[i + 1], d = keys[Math.min(keys.length - 1, i + 2)];
  const u = Math.min(1, Math.max(0, (x - b[0]) / (c[0] - b[0])));
  return b.map((_, k) => {
    const h = c[0] - b[0];
    const m1 = c[0] === a[0] ? 0 : ((c[k] - a[k]) / (c[0] - a[0])) * h, m2 = d[0] === b[0] ? 0 : ((d[k] - b[k]) / (d[0] - b[0])) * h;
    const u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * b[k] + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * c[k] + (u3 - u2) * m2;
  });
}

/** Closed superellipse section, starting at the bottom centre. */
function section(x: number, y0: number, y1: number, half: number, pow: number, n: number, zc = 0, tuck = 0): V3[] {
  const cy = (y0 + y1) / 2, h = (y1 - y0) / 2;
  return Array.from({ length: n + 1 }, (_, i) => {
    const th = (i / n) * Math.PI * 2 - Math.PI / 2;
    const c = Math.cos(th), s = Math.sin(th);
    const e = 2 / pow;
    const yy = Math.sign(s) * Math.abs(s) ** e;
    const w = half * (1 - tuck * Math.max(0, -yy) ** 1.2);
    return [x, cy + yy * h, zc + Math.sign(c) * Math.abs(c) ** e * w] as V3;
  });
}

// x, yBottom, yTop, halfWidth, squareness
const HULL = [
  [2.86, 0.2, 0.29, 0.085, 2.4],
  [2.74, 0.19, 0.335, 0.125, 2.6],
  [2.4, 0.205, 0.42, 0.15, 3],
  [1.95, 0.225, 0.505, 0.175, 3.4],
  [1.5, 0.215, 0.565, 0.215, 3.6],
  [1.1, 0.17, 0.6, 0.27, 3.8],
  [0.72, 0.11, 0.62, 0.33, 4],
  [0.3, 0.075, 0.64, 0.365, 4],
  [-0.15, 0.06, 0.66, 0.37, 3.6],
  [-0.45, 0.06, 0.66, 0.35, 3.2],
];

const COVER = [
  [-0.12, 0.5, 0.93, 0.115, 2.6],
  [-0.3, 0.45, 0.955, 0.15, 2.5],
  [-0.6, 0.3, 0.925, 0.2, 2.2],
  [-1.0, 0.2, 0.83, 0.235, 2],
  [-1.45, 0.17, 0.68, 0.2, 2],
  [-1.85, 0.18, 0.53, 0.14, 2.1],
  [-2.15, 0.22, 0.43, 0.085, 2.2],
];

// sidepod: x, yBottom, yTop, half width, squareness, z centre, undercut
const POD = [
  [0.52, 0.34, 0.6, 0.2, 4.5, 0.535, 0.1],
  [0.4, 0.29, 0.615, 0.235, 4.2, 0.55, 0.18],
  [0.05, 0.17, 0.615, 0.28, 3.8, 0.545, 0.34],
  [-0.4, 0.11, 0.585, 0.29, 3.4, 0.5, 0.36],
  [-0.85, 0.09, 0.5, 0.265, 3, 0.42, 0.28],
  [-1.25, 0.08, 0.385, 0.21, 2.6, 0.33, 0.15],
  [-1.6, 0.08, 0.27, 0.13, 2.4, 0.25, 0],
];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Aerofoil spanning z0..z1, shaped by per-station chord, height and angle. */
function foil(b: Body, z0: number, z1: number, spans: number, f: (t: number) => { x: number; y: number; chord: number; angle: number }, zone: ZoneOf | number, thick = 0.09, n = 10) {
  const rows: V3[][] = [];
  for (let i = 0; i <= spans; i++) {
    const t = i / spans, s = f(t), z = lerp(z0, z1, t);
    const row: V3[] = [];
    for (let j = 0; j <= n * 2; j++) {
      const top = j <= n, u = top ? 1 - j / n : (j - n) / n;
      const th = thick * 2.6 * (Math.sqrt(u) * 0.6 - u * 0.25 - u * u * 0.35) * s.chord;
      const camber = -0.32 * u * (1 - u) * s.chord;
      const lx = -u * s.chord, ly = camber + (top ? th : -th * 0.6);
      const ca = Math.cos(s.angle), sa = Math.sin(s.angle);
      row.push([s.x + lx * ca + ly * sa, s.y - lx * sa + ly * ca, z]);
    }
    rows.push(row);
  }
  b.loft(rows, zone, z1 < z0);
}

function plate(b: Body, outline: [number, number][], z: number, t: number, zone: number | ZoneOf) {
  const sh = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, z - t / 2);
  b.geo(g, zone);
}

export interface CarGeometry { body: THREE.BufferGeometry; flap: THREE.BufferGeometry; wheelF: THREE.BufferGeometry; wheelR: THREE.BufferGeometry; numbers: THREE.BufferGeometry }

/** Pivot of the DRS flap in car space. */
export const FLAP: V3 = [-2.3, 0.905, 0];

export function buildCar(detail: 0 | 1): CarGeometry {
  const hi = detail === 0;
  const b = new Body();
  const n = hi ? 32 : 14;

  // --- survival cell and nose, with a real cockpit opening
  const X0 = 0.62, X1 = -0.3, FLOOR = 0.24;
  const inner = (x: number) => 0.255 * Math.min(1, Math.sqrt(Math.max(0, (X0 - x) / 0.34)), Math.sqrt(Math.max(0, (x - X1) / 0.12 + 0.35)));
  const hullX: number[] = [];
  const hs = hi ? 44 : 16;
  for (let i = 0; i <= hs; i++) hullX.push(lerp(2.86, -0.45, i / hs));
  if (hi) hullX.push(X0 + 0.002, X0 - 0.012, X0 - 0.05, X0 - 0.12, X1 + 0.02, X1 - 0.004);
  hullX.sort((p, q) => q - p);
  const rows = hullX.map((x) => {
    const [, y0, y1, h, pw] = keyed(HULL, x);
    const r = section(x, y0, y1, h, pw, n);
    if (hi && x < X0 && x > X1) {
      const w = inner(x);
      for (const p of r) if (p[1] > (y0 + y1) / 2 + 0.05) {
        const k = Math.min(1, Math.max(0, (w - Math.abs(p[2])) / 0.018));
        p[1] = lerp(p[1], FLOOR, k);
        if (k > 0 && k < 1) p[1] = lerp(y1, FLOOR, k);
      }
    }
    return r;
  });
  b.loft(rows, (x, y, z) => (hi && x < X0 + 0.01 && x > X1 - 0.01 && Math.abs(z) < inner(Math.min(X0 - 0.001, Math.max(X1 + 0.001, x))) - 0.004 && y < 0.6 && y > 0.2 ? Z.black : Z.hull));
  b.cap(rows[0], [1, 0, 0], Z.secondary);

  // --- engine cover, airbox, shark fin
  const cs = hi ? 30 : 10;
  const cover = Array.from({ length: cs + 1 }, (_, i) => {
    const x = lerp(-0.12, -2.15, i / cs);
    const [, y0, y1, h, pw] = keyed(COVER, x);
    return section(x, y0, y1, h, pw, n);
  });
  b.loft(cover, Z.cover);
  b.cap(cover[0], [1, 0, 0], Z.black);
  if (hi) {
    // intake lip and roll-hoop blade
    b.tube(section(-0.105, 0.72, 0.945, 0.105, 2.6, 24), 0.012, Z.carbon, 6);
    plate(b, [[-0.95, 0.8], [-1.35, 0.79], [-2.02, 0.74], [-2.08, 0.47], [-1.85, 0.5], [-1.4, 0.66]], 0, 0.012, Z.primary);
  }

  // --- sidepods
  for (const s of [1, -1]) {
    const ps = hi ? 24 : 8;
    const pod = Array.from({ length: ps + 1 }, (_, i) => {
      const x = lerp(0.52, -1.6, i / ps);
      const [, y0, y1, h, pw, zc, tk] = keyed(POD, x);
      return section(x, y0, y1, h, pw, n, zc * s, tk);
    });
    b.loft(pod, Z.pod);
    b.cap(pod[0].map(([x, y, z]) => [x - 0.03, lerp(0.47, y, 0.86), lerp(0.535 * s, z, 0.86)] as V3), [1, 0, 0], Z.black);
    const lip = pod[0].map(([x, y, z]) => [x, y, z] as V3);
    const inn = pod[0].map(([x, y, z]) => [x - 0.03, lerp(0.47, y, 0.86), lerp(0.535 * s, z, 0.86)] as V3);
    b.loft([inn, lip], Z.primary);

    // --- floor edge, fences
    b.loft(
      [0.95, 0.7, 0.3, -0.6, -1.15, -1.42].map((x) => {
        const w = x > 0.6 ? lerp(0.42, 0.68, (0.95 - x) / 0.35) : x > 0.2 ? 0.74 : x > -0.7 ? 0.79 : x > -1.2 ? 0.76 : 0.55;
        const lift = x > 0.6 ? 0.13 : 0.075;
        return [[x, 0.04, 0], [x, lift - 0.02, (w - 0.09) * s], [x, lift + 0.03, w * s], [x, lift + 0.045, (w - 0.012) * s], [x, lift + 0.012, (w - 0.1) * s], [x, 0.09, 0]] as V3[];
      }),
      Z.carbon, s > 0,
    );
    if (hi) for (const o of [0.2, 0.34, 0.48]) plate(b, [[1.05, 0.05], [1.02, 0.24], [0.8, 0.24], [0.55, 0.12], [0.55, 0.05]], o * s, 0.008, Z.carbon);

    // --- diffuser wall
    plate(b, [[-1.5, 0.04], [-2.2, 0.27], [-2.2, 0.33], [-1.5, 0.12]], 0.5 * s, 0.012, Z.carbon);

    // --- front wing half
    const el = hi ? 4 : 2;
    for (let k = 0; k < el; k++) {
      const q = k / el, w = 1 / el;
      foil(b, 0.02 * s, 0.965 * s, hi ? 14 : 5, (t) => {
        const out = Math.max(0, (t - 0.12) / 0.88);
        const sweep = 0.2 * t * t;
        const chord = (hi ? 0.18 : 0.33) * lerp(1, 0.82, t) * (k ? 1 : 1.18);
        const arch = Math.sin(Math.min(1, out * 1.05) * Math.PI) * 0.03;
        return { x: 2.99 - sweep - q * (0.42 + 0.04 * (1 - t)), y: 0.105 + arch + q * lerp(0.1, 0.24, Math.min(1, out * 2.2)) * (1 - 0.35 * Math.max(0, t - 0.6) / 0.4), chord, angle: lerp(0.06, 0.52, q + w * 0.5) * lerp(0.6, 1, Math.min(1, out * 2)) };
      }, k === 0 ? Z.carbon : k === el - 1 ? Z.primary : (_x, _y, z) => (Math.abs(z) > 0.6 ? Z.secondary : Z.carbon), 0.075, hi ? 7 : 3);
    }
    // endplate curling outwards
    b.loft(
      Array.from({ length: 7 }, (_, i) => {
        const t = i / 6, x = lerp(2.86, 2.28, t);
        const top = lerp(0.16, 0.335, Math.min(1, t * 1.8));
        const flare = 0.022 * t;
        return [[x, 0.055, (0.975 + flare) * s], [x, top, (0.962 - flare * 0.4) * s], [x - 0.002, top, (0.972 - flare * 0.4) * s], [x, 0.055, (0.99 + flare) * s]] as V3[];
      }),
      Z.secondary, s > 0,
    );
    // nose pylons join the first flap
    if (hi) plate(b, [[2.8, 0.13], [2.79, 0.24], [2.6, 0.26], [2.6, 0.16]], 0.1 * s, 0.014, Z.secondary);

    // --- rear wing endplate and beam wing
    b.loft(
      Array.from({ length: 9 }, (_, i) => {
        const t = i / 8, y = lerp(0.36, 0.955, t);
        const inn2 = 0.5 - 0.1 * (1 - t) ** 2;
        const xf = lerp(-2.0, -2.02, t) - (t > 0.85 ? (t - 0.85) * 0.5 : 0), xb = lerp(-2.32, -2.6, Math.min(1, t * 1.6));
        return [[xf, y, inn2 * s], [xb, y, inn2 * s], [xb, y, (inn2 + 0.014) * s], [xf, y, (inn2 + 0.014) * s], [xf, y, inn2 * s]] as V3[];
      }),
      Z.plate, s < 0,
    );
    if (hi) for (const k of [0, 1]) foil(b, 0.03 * s, 0.42 * s, 4, () => ({ x: -2.12 - k * 0.12, y: 0.41 + k * 0.055, chord: 0.16, angle: 0.42 + k * 0.25 }), Z.carbon, 0.07, 6);

    // --- suspension
    const F = AXLE_F, R = AXLE_R, r = hi ? 0.015 : 0.02;
    const arms: [V3, V3, number][] = [
      [[F + 0.03, 0.47, 0.66 * s], [F + 0.34, 0.455, 0.14 * s], r],
      [[F + 0.03, 0.47, 0.66 * s], [F - 0.36, 0.49, 0.18 * s], r],
      [[F, 0.21, 0.67 * s], [F + 0.3, 0.27, 0.15 * s], r],
      [[F, 0.21, 0.67 * s], [F - 0.42, 0.25, 0.2 * s], r],
      [[F + 0.12, 0.27, 0.66 * s], [F + 0.18, 0.3, 0.15 * s], r * 0.8],
      [[F, 0.24, 0.64 * s], [F - 0.08, 0.47, 0.19 * s], r],
      [[R, 0.5, 0.6 * s], [R + 0.4, 0.44, 0.16 * s], r],
      [[R, 0.5, 0.6 * s], [R - 0.18, 0.43, 0.09 * s], r],
      [[R, 0.22, 0.61 * s], [R + 0.45, 0.24, 0.18 * s], r],
      [[R, 0.22, 0.61 * s], [R - 0.2, 0.25, 0.1 * s], r],
      [[R - 0.02, 0.36, 0.62 * s], [R - 0.02, 0.33, 0.1 * s], 0.03],
    ];
    for (const [a, c, rad] of arms) b.tube([a, c], rad, Z.carbon, hi ? 8 : 3, 0.5);
    if (hi) {
      // brake drums
      for (const [x, z, rad] of [[F, 0.64, 0.225], [R, 0.58, 0.22]] as const) {
        const g = new THREE.CylinderGeometry(rad, rad * 0.86, 0.13, 24).rotateX(Math.PI / 2).translate(x, WHEEL_R, z * s);
        b.geo(g, Z.carbon);
      }
      // brake duct winglets arched over the front tyres
      b.loft(
        Array.from({ length: 9 }, (_, i) => {
          const a = lerp(0.35, 2.05, i / 8), rr = WHEEL_R + 0.035;
          const x = F + Math.cos(a) * rr, y = WHEEL_R + Math.sin(a) * rr;
          return [[x, y, 0.665 * s], [x * 1.0, y + 0.006, 0.74 * s]] as V3[];
        }),
        Z.carbon, s > 0,
      );
      // mirrors
      b.tube([[0.86, 0.6, 0.28 * s], [0.8, 0.665, 0.5 * s]], 0.01, Z.carbon, 6);
      const mir = [0.86, 0.83, 0.78, 0.76].map((x, i) => section(x, 0.645 - [0, 0.02, 0.028, 0.026][i], 0.69 + [0, 0.02, 0.028, 0.026][i], [0.03, 0.085, 0.1, 0.098][i], 3.4, 16, 0.55 * s));
      b.loft(mir, Z.primary);
      b.cap(mir[3], [-1, 0, 0], Z.metal, true);
      // headrest sides
      b.tube([[0.2, 0.635, 0.235 * s], [-0.05, 0.665, 0.215 * s], [-0.24, 0.68, 0.14 * s]], 0.035, Z.black, 8);
    }
  }
  // diffuser roof
  b.loft([-1.4, -1.7, -2.0, -2.2].map((x, i) => [[x, 0.05 + [0, 0.05, 0.15, 0.24][i], -0.5], [x, 0.05 + [0, 0.05, 0.15, 0.24][i], 0.5]] as V3[]), Z.carbon);
  b.loft([-1.4, -1.7, -2.0, -2.2].map((x, i) => [[x, 0.045 + [0, 0.05, 0.15, 0.24][i], -0.5], [x, 0.045 + [0, 0.05, 0.15, 0.24][i], 0.5]] as V3[]), Z.carbon, true);
  if (hi) for (const o of [-0.25, 0, 0.25]) plate(b, [[-1.6, 0.04], [-2.17, 0.1], [-2.17, 0.27], [-1.6, 0.08]], o, 0.008, Z.carbon);

  // --- rear wing main plane, pylon, rain light, exhaust
  foil(b, -0.49, 0.49, hi ? 12 : 4, (t) => ({ x: -2.02, y: 0.815 - 0.035 * Math.sin(t * Math.PI), chord: 0.3, angle: 0.2 }), Z.carbon, 0.1, hi ? 9 : 4);
  plate(b, [[-1.95, 0.42], [-2.08, 0.42], [-2.2, 0.8], [-2.1, 0.8]], 0, 0.022, Z.carbon);
  b.box([-2.33, 0.31, 0], [0.03, 0.1, 0.075], Z.light);
  b.box([-2.2, 0.31, 0], [0.26, 0.13, 0.12], Z.carbon);
  if (hi) b.tube([[-1.95, 0.4, 0], [-2.26, 0.44, 0]], 0.055, Z.metal, 14);

  // --- halo
  const halo: V3[] = [];
  for (let i = 0; i <= (hi ? 30 : 10); i++) {
    const a = lerp(-1, 1, i / (hi ? 30 : 10)), k = Math.abs(a);
    const th = a * 1.95;
    const x = k < 0.8 ? 0.31 + 0.4 * Math.cos(th) : lerp(0.31 + 0.4 * Math.cos(1.56), -0.26, (k - 0.8) / 0.2);
    halo.push([x, lerp(0.875, 0.8, Math.max(0, k - 0.35) / 0.65) - (k > 0.9 ? (k - 0.9) * 1.1 : 0), Math.sign(a) * Math.min(0.29, 0.31 * Math.abs(Math.sin(th))) ]);
  }
  b.tube(halo, 0.026, Z.carbon, hi ? 10 : 5, 0.85);
  b.tube([[0.71, 0.87, 0], [0.8, 0.78, 0], [0.86, 0.6, 0]], (t) => 0.016 + 0.012 * t, Z.carbon, hi ? 8 : 4, 1.6);

  // --- driver, wheel, cockpit furniture, T-cam
  const helmet = new THREE.SphereGeometry(0.135, hi ? 28 : 10, hi ? 20 : 7).scale(1.08, 1.02, 0.95).translate(0.0, 0.715, 0);
  b.geo(helmet, (x, y) => (x > 0.045 && y > 0.69 && y < 0.765 ? Z.visor : Z.helmet));
  if (hi) {
    b.geo(new THREE.CapsuleGeometry(0.16, 0.14, 4, 12).rotateX(Math.PI / 2).translate(-0.02, 0.47, 0), Z.black);
    b.box([0.4, 0.555, 0], [0.035, 0.12, 0.25], Z.carbon);
    b.box([0.378, 0.572, 0], [0.006, 0.055, 0.1], Z.screen);
    for (const s of [1, -1]) {
      b.geo(new THREE.CapsuleGeometry(0.02, 0.09, 4, 8).translate(0.39, 0.55, 0.137 * s), Z.black);
      b.tube([[0.02, 0.5, 0.2 * s], [0.2, 0.45, 0.21 * s], [0.37, 0.545, 0.14 * s]], 0.042, Z.primary, 10);
      b.geo(new THREE.SphereGeometry(0.045, 10, 8).translate(0.375, 0.55, 0.14 * s), Z.black);
    }
    b.box([-0.36, 1.0, 0], [0.12, 0.05, 0.05], Z.tcam);
    b.box([-0.36, 0.965, 0], [0.05, 0.05, 0.03], Z.carbon);
    b.tube([[1.12, 0.59, 0], [1.13, 0.68, 0]], 0.006, Z.carbon, 5);
  }

  // --- DRS flap, about its own pivot
  const f = new Body();
  foil(f, -0.485, 0.485, hi ? 8 : 3, () => ({ x: 0.03, y: 0, chord: 0.2, angle: 0.72 }), (_x, _y, z) => (Math.abs(z) > 0.3 ? Z.secondary : Z.primary), 0.08, hi ? 7 : 3);

  return { body: b.build(), flap: f.build(), wheelF: wheel(0.305, hi), wheelR: wheel(0.405, hi), numbers: numberPlates() };
}

/** Tyre, rim and cover; +z is the outer face. Channels: 0 rubber, 1 rim, 2 compound band, 3 cover. */
function wheel(width: number, hi: boolean): THREE.BufferGeometry {
  const b = new Builder({ aPart: 1 });
  const seg = hi ? 40 : 16, w = width / 2, R = WHEEL_R;
  // radius, z, part
  const prof: [number, number, number][] = [
    [0.235, w - 0.02, 1], [0.245, w - 0.004, 0], [0.262, w + 0.004, 0], [0.266, w + 0.0045, 2], [0.288, w + 0.0045, 2], [0.292, w + 0.004, 0], [0.325, w - 0.004, 0], [0.349, w - 0.026, 0], [R - 0.001, w - 0.06, 0],
    [R, 0, 0], [R - 0.001, -w + 0.06, 0], [0.349, -w + 0.026, 0], [0.325, -w + 0.004, 0], [0.262, -w - 0.004, 0], [0.235, -w + 0.02, 1],
  ];
  const ringRow = (p: [number, number, number][], outerOnly = false) => {
    for (let k = 0; k + 1 < p.length; k++) {
      const [r0, z0, a] = p[k], [r1, z1, c] = p[k + 1];
      const part = a === c ? a : a === 2 || c === 2 ? 0 : Math.max(a, c);
      const dr = r1 - r0, dz = z1 - z0, l = Math.hypot(dr, dz) || 1;
      const base = b.count;
      for (let i = 0; i <= seg; i++) {
        const t = (i / seg) * Math.PI * 2, co = Math.cos(t), si = Math.sin(t);
        const n = [(-dz / l) * co, (-dz / l) * si, dr / l];
        const nn = outerOnly ? n.map((v) => -v) : n;
        b.vert([co * r0, si * r0, z0], nn, t, r0, { aPart: [part] });
        b.vert([co * r1, si * r1, z1], nn, t, r1, { aPart: [part] });
        if (i < seg) b.quad(base + i * 2, base + i * 2 + 1, base + i * 2 + 3, base + i * 2 + 2);
      }
    }
  };
  ringRow(prof);
  // dished cover with a hub nut
  ringRow([[0, w - 0.035, 3], [0.03, w - 0.035, 3], [0.034, w - 0.06, 3], [0.14, w - 0.052, 3], [0.215, w - 0.026, 3], [0.237, w - 0.02, 1]], false);
  ringRow([[0.237, -w + 0.02, 1], [0, -w + 0.04, 1]], false);
  const g = b.build();
  g.computeVertexNormals();
  return g;
}

/** Decal quads that take the driver's number from an atlas cell. */
function numberPlates(): THREE.BufferGeometry {
  const b = new Builder();
  const quad = (o: V3, u: V3, v: V3) => {
    const n = new THREE.Vector3(...u).cross(new THREE.Vector3(...v)).normalize().toArray();
    const base = b.count;
    for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) b.vert([o[0] + u[0] * s + v[0] * t, o[1] + u[1] * s + v[1] * t, o[2] + u[2] * s + v[2] * t], n, (s + 1) / 2, (t + 1) / 2);
    b.quad(base, base + 1, base + 2, base + 3);
  };
  // nose, read from in front and above
  const y = (x: number) => keyed(HULL, x)[2];
  const xa = 2.02, xb = 2.32;
  quad([(xa + xb) / 2, (y(xa) + y(xb)) / 2 + 0.007, 0], [0, 0, -0.1], [(xa - xb) / 2, (y(xa) - y(xb)) / 2, 0]);
  // both sides of the engine cover fin
  quad([-1.62, 0.665, 0.0075], [0.15, 0.0, 0], [0, 0.075, 0]);
  quad([-1.62, 0.665, -0.0075], [-0.15, 0.0, 0], [0, 0.075, 0]);
  return b.build();
}
