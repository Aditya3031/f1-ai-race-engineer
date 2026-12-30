/**
 * The racing line: the path between the edges of the road whose tightest places are as
 * wide as they can be, because those set the speed. Kerbs go where that line meets the
 * edge, and the line may then use them. The same calculation runs in the browser and on
 * the server.
 */
import { walkBarriers } from "@/lib/replay/barriers";
import { smoothLoop, type CircuitModel } from "@/lib/replay/circuit";

export interface Line {
  /** metres left of the middle at each station */
  lat: Float32Array;
  /** curvature of the line, 1/m, + = left */
  k: Float32Array;
  /** how strongly the road curves upwards along it, 1/m, + = a dip that presses the car down */
  dip: Float32Array;
  /** slope, + = uphill */
  grade: Float32Array;
  /** metres driven along the line per station */
  ds: Float32Array;
  /** the line itself: places, direction, and metres along it (one entry more than stations: the last is its length) */
  x: Float64Array; y: Float64Array; tx: Float64Array; ty: Float64Array; far: Float64Array;
  /** road between the line and the white lines to its left and right, square to the line, m */
  left: Float32Array; right: Float32Array;
}

/** Half a car, plus the hand's breadth a good driver leaves. */
const HALF = 1.05;
/** Half the pit lane, m, with the strip in front of the boxes. */
export const PIT_HALF = 5.2;
/** 0 = least bending overall; higher evens out the tightest places */
const PEAK = 2.2;

/** How near a wall lets the middle of the car come, metres left and right of the middle of the road: half a car and a hand's breadth. */
function wallRoom(c: CircuitModel): [Float32Array, Float32Array] {
  const n = c.centre.n, out: [Float32Array, Float32Array] = [new Float32Array(n).fill(99), new Float32Array(n).fill(99)], NEAR = 2.25;
  for (const run of walkBarriers(c)) for (const s of run) {
    if (s.edge > 3) continue;
    const side = out[s.lat > 0 ? 0 : 1], at = Math.abs(s.lat) - NEAR;
    for (let j = -4; j <= 4; j++) { const i = (s.near + j + n) % n; side[i] = Math.min(side[i], at); }
  }
  // the wall between road and pit lane, where the track puts it
  const pit = c.pit, P = { i: 0, s: 0, lat: 0, dist: 0 };
  if (pit) for (let m = Math.round(pit.n * 0.16); m < pit.n * 0.84; m++) {
    c.centre.project(pit.x[m], pit.y[m], P);
    const w = (P.lat > 0 ? c.left : c.right)[P.i], gap = Math.abs(P.lat) - w - PIT_HALF;
    if (gap < 1.4 || gap > 6 || P.dist > 60) continue;
    const side = out[P.lat > 0 ? 0 : 1], at = w + gap - Math.min(gap * 0.5, 1.2) - NEAR;
    for (let j = -4; j <= 4; j++) { const i = (P.i + j + n) % n; side[i] = Math.min(side[i], at); }
  }
  return out;
}

export function racingLine(c: CircuitModel): { line: Line; kerbL: Float32Array; kerbR: Float32Array } {
  const p = c.centre, n = p.n;
  const [wl, wr] = wallRoom(c);
  let { lat, k: bend } = even(c, solve(c, (i) => Math.min(wl[i], c.left[i] - HALF), (i) => Math.min(wr[i], c.right[i] - HALF), new Float32Array(n)));
  const kerb = (side: 1 | -1) => {
    const w = side > 0 ? c.left : c.right, k = new Float32Array(n);
    for (let i = 0; i < n; i++) if (w[i] - lat[i] * side < HALF + 0.55 && Math.abs(bend[i]) > 0.0011) k[i] = 1;
    const wide = k.slice();
    for (let i = 0; i < n; i++) if (k[i]) for (let j = -7; j <= 9; j++) wide[(i + j + n) % n] = 1;
    return smoothLoop(wide, 3);
  };
  const kerbL = kerb(1), kerbR = kerb(-1);
  // on a village road eight metres wide the houses stand at the kerb: nobody uses the last half metre there
  const reach = (i: number, wide: number, kerb: number) => wide - HALF + (c.left[i] + c.right[i] < 8.6 ? -0.45 : 0.6 * Math.max(0, kerb * 2 - 1));
  const path = even(c, solve(c, (i) => Math.min(wl[i], reach(i, c.left[i], kerbL[i])), (i) => Math.min(wr[i], reach(i, c.right[i], kerbR[i])), lat));
  ({ lat, k: bend } = path);
  const dip = new Float32Array(n), grade = new Float32Array(n), R = 6;
  for (let i = 0; i < n; i++) {
    const a = p.z[(i - R + n) % n], b = p.z[(i + R) % n], h = R * p.step;
    dip[i] = (a - 2 * p.z[i] + b) / (h * h);
    grade[i] = (b - a) / (2 * h);
  }
  return { line: { lat, k: bend, dip: smoothLoop(dip, 3), grade, ...frame(c, path) }, kerbL, kerbR };
}

/** The line as a curve of its own, and how much road there is on both sides of it. */
function frame(c: CircuitModel, { lat, x, y, tx, ty, s, long }: ReturnType<typeof even>) {
  const p = c.centre, n = p.n, far = new Float64Array(n + 1), ds = new Float32Array(n), left = new Float32Array(n), right = new Float32Array(n);
  // stations nearly fall together on the inside of a hairpin, but never quite
  for (let i = 0; i < n; i++) { ds[i] = Math.max(0.02, i + 1 < n ? s[i + 1] - s[i] : s[0] + long - s[i]); far[i + 1] = far[i] + ds[i]; }
  const room = (i: number, side: 1 | -1) => {
    const W = side > 0 ? c.left : c.right, at = (m: number) => { const q = (m + n) % n, w = W[q] * side, ex = p.x[q] - p.ty[q] * w - x[i], ey = p.y[q] + p.tx[q] * w - y[i]; return [ex * tx[i] + ey * ty[i], (-ex * ty[i] + ey * tx[i]) * side]; };
    let best = W[i] - side * lat[i], near = Infinity, a = at(i - 25);
    for (let m = i - 24; m <= i + 25; m++) {
      const b = at(m);
      if (a[0] <= 0 && b[0] > 0) { const w = a[1] + ((b[1] - a[1]) * -a[0]) / (b[0] - a[0]), g = Math.abs(m - i); if (g < near) { near = g; best = w; } }
      a = b;
    }
    return best;
  };
  for (let i = 0; i < n; i++) { left[i] = room(i, 1); right[i] = room(i, -1); }
  return { x, y, tx, ty, far, ds, left, right };
}

/**
 * Stations crowd together on the inside of a tight corner, which leaves small kinks.
 * Lay the path out again in equal steps, iron it, and read it back at each station.
 */
function even(c: CircuitModel, lat: Float32Array) {
  const p = c.centre, n = p.n, px = new Float64Array(n), py = new Float64Array(n), far = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { px[i] = p.x[i] - p.ty[i] * lat[i]; py[i] = p.y[i] + p.tx[i] * lat[i]; }
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; far[i + 1] = far[i] + Math.hypot(px[j] - px[i], py[j] - py[i]); }
  const m = Math.round(far[n] / 2), d = far[n] / m;
  let x = new Float64Array(m), y = new Float64Array(m);
  for (let j = 0, i = 0; j < m; j++) {
    while (far[i + 1] < j * d) i++;
    const f = (j * d - far[i]) / (far[i + 1] - far[i] || 1), b = (i + 1) % n;
    x[j] = px[i] + (px[b] - px[i]) * f;
    y[j] = py[i] + (py[b] - py[i]) * f;
  }
  // smooth without shrinking corners: a pass inwards, then one outwards
  const iron = (v: Float64Array, w: number) => v.map((q, j) => q + w * ((v[(j + 1) % m] + v[(j - 1 + m) % m]) / 2 - q));
  for (let r = 0; r < 26; r++) { x = iron(iron(x, 0.6), -0.61); y = iron(iron(y, 0.6), -0.61); }
  const bend = new Float64Array(m);
  for (let j = 0; j < m; j++) {
    const a = (j - 2 + m) % m, b = (j + 2) % m, ux = x[j] - x[a], uy = y[j] - y[a], vx = x[b] - x[j], vy = y[b] - y[j];
    bend[j] = (2 * (ux * vy - uy * vx)) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) * Math.hypot(ux + vx, uy + vy) || 1);
  }
  const out = new Float32Array(n), k = new Float32Array(n), s = new Float64Array(n), ox = new Float64Array(n), oy = new Float64Array(n), tx = new Float64Array(n), ty = new Float64Array(n);
  // a smooth curve through the points, so that nothing about it depends on where they happen to lie
  const at = (v: Float64Array, j: number, f: number) => { const a = v[(j - 1 + m) % m], b = v[j % m], e = v[(j + 1) % m], g = v[(j + 2) % m]; return b + 0.5 * f * (e - a + f * (2 * a - 5 * b + 4 * e - g + f * (3 * (b - e) + g - a))); };
  const going = (v: Float64Array, j: number, f: number) => { const a = v[(j - 1 + m) % m], b = v[j % m], e = v[(j + 1) % m], g = v[(j + 2) % m]; return 0.5 * (e - a + f * (2 * (2 * a - 5 * b + 4 * e - g) + 3 * f * (3 * (b - e) + g - a))); };
  let j = 0;
  for (let i = 0; i < n; i++) {
    // where the path crosses this station's cross-section
    const side = (q: number) => (x[q % m] - p.x[i]) * p.tx[i] + (y[q % m] - p.y[i]) * p.ty[i];
    if (!i) { let bd = Infinity; for (let q = 0; q < m; q++) { const e = Math.hypot(x[q] - px[0], y[q] - py[0]); if (e < bd) { bd = e; j = q; } } j = (j - 3 + m) % m; }
    for (let g = 0; g < 12 && side(j + 1) <= 0; g++) j++;
    const s0 = side(j), s1 = side(j + 1), a = j % m, b = (j + 1) % m;
    let f = Math.max(0, Math.min(1, s0 / (s0 - s1 || 1)));
    for (let r = 0; r < 3; r++) {
      const off = (at(x, a, f) - p.x[i]) * p.tx[i] + (at(y, a, f) - p.y[i]) * p.ty[i], by = going(x, a, f) * p.tx[i] + going(y, a, f) * p.ty[i];
      if (Math.abs(by) > 1e-3) f = Math.max(0, Math.min(1, f - off / by));
    }
    const gx = going(x, a, f), gy = going(y, a, f), h = Math.hypot(gx, gy);
    ox[i] = at(x, a, f); oy[i] = at(y, a, f);
    tx[i] = gx / h; ty[i] = gy / h;
    s[i] = (j + f) * d;
    out[i] = -(ox[i] - p.x[i]) * p.ty[i] + (oy[i] - p.y[i]) * p.tx[i];
    k[i] = bend[a] + (bend[b] - bend[a]) * f;
  }
  return { lat: out, k, x: ox, y: oy, tx, ty, s, long: m * d };
}

/** Curvature of the path `lat` metres beside the middle. */
export function curvature(c: CircuitModel, lat: ArrayLike<number>): Float32Array {
  const p = c.centre, n = p.n, out = new Float32Array(n), D = 3;
  const x = (i: number) => p.x[i] - p.ty[i] * lat[i], y = (i: number) => p.y[i] + p.tx[i] * lat[i];
  for (let i = 0; i < n; i++) {
    const a = (i - D + n) % n, b = (i + D) % n, ux = x(i) - x(a), uy = y(i) - y(a), vx = x(b) - x(i), vy = y(b) - y(i), wx = x(b) - x(a), wy = y(b) - y(a);
    out[i] = (2 * (ux * vy - uy * vx)) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) * Math.hypot(wx, wy) || 1);
  }
  return out;
}

/** Coarse to fine: long sweeps settle on few points, then the detail is filled in. */
function solve(c: CircuitModel, L: (i: number) => number, R: (i: number) => number, start: Float32Array): Float32Array {
  const p = c.centre, n = p.n;
  let lat = start;
  for (const skip of [16, 8, 4, 2, 1]) {
    const m = Math.floor(n / skip), at = (j: number) => Math.round((j * n) / m) % n;
    const cx = new Float64Array(m), cy = new Float64Array(m), nx = new Float64Array(m), ny = new Float64Array(m), lo = new Float64Array(m), hi = new Float64Array(m), v = new Float64Array(m), x = new Float64Array(m), y = new Float64Array(m);
    for (let j = 0; j < m; j++) {
      const i = at(j);
      cx[j] = p.x[i]; cy[j] = p.y[i]; nx[j] = -p.ty[i]; ny[j] = p.tx[i];
      // the tightest edge within this stretch counts
      let l = Infinity, r = Infinity;
      for (let k = -(skip >> 1); k <= skip >> 1; k++) { l = Math.min(l, L((i + k + n) % n)); r = Math.min(r, R((i + k + n) % n)); }
      hi[j] = Math.max(0, l); lo[j] = -Math.max(0, r);
      v[j] = Math.min(hi[j], Math.max(lo[j], lat[i]));
      x[j] = cx[j] + nx[j] * v[j]; y[j] = cy[j] + ny[j] * v[j];
    }
    // bending is measured per metre of path, so points that bunch up on the inside of a corner cannot hide any
    const A = new Float64Array(m), W = new Float64Array(m), T = new Float64Array(m), rounds = skip >= 8 ? 900 : skip === 4 ? 500 : skip === 2 ? 260 : 100, relax = 1.5;
    for (let r = 0; r < rounds; r++) {
      if (r % 12 === 0) {
        for (let j = 0; j < m; j++) { const a = j ? j - 1 : m - 1; A[j] = 1 / Math.max(0.4, Math.hypot(x[j] - x[a], y[j] - y[a])); }
        for (let j = 0; j < m; j++) W[j] = 2 / (1 / A[j] + 1 / A[j + 1 === m ? 0 : j + 1]);
        // counting tight places more than their bending alone turns peaks into even arcs
        if (r) {
          for (let j = 0; j < m; j++) {
            const a = j ? j - 1 : m - 1, b = j + 1 === m ? 0 : j + 1;
            const kx = ((x[b] - x[j]) * A[b] - (x[j] - x[a]) * A[j]) * W[j], ky = ((y[b] - y[j]) * A[b] - (y[j] - y[a]) * A[j]) * W[j];
            T[j] += ((Math.min(0.05, Math.hypot(kx, ky)) + 0.004) ** PEAK - T[j]) * 0.5;
          }
          for (let j = 0; j < m; j++) W[j] *= 0.25 * T[j ? j - 1 : m - 1] + 0.5 * T[j] + 0.25 * T[j + 1 === m ? 0 : j + 1];
        } else T.fill(0.01 ** PEAK);
      }
      for (let j = 0; j < m; j++) {
        const a = j ? j - 1 : m - 1, b = j + 1 === m ? 0 : j + 1, a2 = a ? a - 1 : m - 1, b2 = b + 1 === m ? 0 : b + 1;
        const Aa = A[a], Aj = A[j], Ab = A[b], Ac = A[b2], pa = W[a] * Aj, pj = W[j] * (Aj + Ab), pb = W[b] * Ab;
        const den = pa * Aj + pj * (Aj + Ab) + pb * Ab;
        const tx = (pa * ((Aa + Aj) * x[a] - Aa * x[a2]) + pj * (Aj * x[a] + Ab * x[b]) + pb * ((Ab + Ac) * x[b] - Ac * x[b2])) / den - cx[j];
        const ty = (pa * ((Aa + Aj) * y[a] - Aa * y[a2]) + pj * (Aj * y[a] + Ab * y[b]) + pb * ((Ab + Ac) * y[b] - Ac * y[b2])) / den - cy[j];
        const want = tx * nx[j] + ty * ny[j], t = Math.min(hi[j], Math.max(lo[j], v[j] + relax * (want - v[j])));
        v[j] = t;
        x[j] = cx[j] + nx[j] * t;
        y[j] = cy[j] + ny[j] * t;
      }
    }
    const next = new Float32Array(n);
    for (let j = 0; j < m; j++) {
      const i0 = at(j), i1 = j + 1 === m ? n : at(j + 1), w = v[(j + 1) % m];
      for (let i = i0; i < i1; i++) next[i] = v[j] + ((w - v[j]) * (i - i0)) / (i1 - i0);
    }
    lat = next;
  }
  return lat;
}
