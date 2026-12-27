/**
 * Small modelling kernel for the car: smooth solids described by distance
 * functions, surface extraction, mesh reduction and baked ambient shading.
 * Everything is built for z >= 0 and mirrored when the file is loaded.
 */
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const mix = (a, b, t) => a + (b - a) * t;
export const step01 = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
export const smax = (a, b, k) => -smin(-a, -b, k);

/** Smooth curve through keys [x, v0, v1, ...], ascending in x. */
export function curve(keys, x) {
  const n = keys.length;
  if (x <= keys[0][0]) return keys[0].slice(1);
  if (x >= keys[n - 1][0]) return keys[n - 1].slice(1);
  let i = 0;
  while (keys[i + 1][0] < x) i++;
  const a = keys[Math.max(0, i - 1)], b = keys[i], c = keys[i + 1], d = keys[Math.min(n - 1, i + 2)];
  const h = c[0] - b[0], u = (x - b[0]) / h, u2 = u * u, u3 = u2 * u;
  const out = new Array(b.length - 1);
  for (let k = 1; k < b.length; k++) {
    const m1 = i === 0 ? c[k] - b[k] : ((c[k] - a[k]) / (c[0] - a[0])) * h;
    const m2 = i + 2 >= n ? c[k] - b[k] : ((d[k] - b[k]) / (d[0] - b[0])) * h;
    out[k - 1] = (2 * u3 - 3 * u2 + 1) * b[k] + (u3 - 2 * u2 + u) * m1 + (3 * u2 - 2 * u3) * c[k] + (u3 - u2) * m2;
  }
  return out;
}

/** Cubic B-spline through half-section control points that start and end on the centre line. */
function soften(pts, sub) {
  const K = pts.length, out = [];
  const at = (i) => (i < 0 ? [pts[-i][0], -pts[-i][1]] : i >= K ? [pts[2 * K - 2 - i][0], -pts[2 * K - 2 - i][1]] : pts[i]);
  for (let k = 0; k < K - 1; k++)
    for (let j = 0; j < sub + (k === K - 2 ? 1 : 0); j++) {
      const t = j / sub, a = at(k - 1), b = at(k), c = at(k + 1), d = at(k + 2);
      const w0 = (1 - t) ** 3 / 6, w1 = (3 * t ** 3 - 6 * t * t + 4) / 6, w2 = (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, w3 = t ** 3 / 6;
      out.push([a[0] * w0 + b[0] * w1 + c[0] * w2 + d[0] * w3, a[1] * w0 + b[1] * w1 + c[1] * w2 + d[1] * w3]);
    }
  return out;
}

/** Signed distance from (p, q >= 0) to the outline P[o..], negative inside. Points run from one end of the axis to the other. */
function outlineDist(A, oa, B, ob, f, M, p, q) {
  let best = 1e9, inside = false;
  let y0 = A[oa] + (B[ob] - A[oa]) * f, z0 = A[oa + 1] + (B[ob + 1] - A[oa + 1]) * f;
  for (let k = 1; k < M; k++) {
    const i = oa + 2 * k, j = ob + 2 * k;
    const y1 = A[i] + (B[j] - A[i]) * f, z1 = A[i + 1] + (B[j + 1] - A[i + 1]) * f;
    const ey = y1 - y0, ez = z1 - z0, wy = p - y0, wz = q - z0;
    const l = ey * ey + ez * ez;
    let t = l > 1e-12 ? (wy * ey + wz * ez) / l : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dy = wy - ey * t, dz = wz - ez * t, d = dy * dy + dz * dz;
    if (d < best) best = d;
    if (y0 > p !== y1 > p && q < z0 + ((p - y0) / ey) * ez) inside = !inside;
    y0 = y1;
    z0 = z1;
  }
  return inside ? -Math.sqrt(best) : Math.sqrt(best);
}

/** Solid swept along x through half-sections [[y, z], ...]. */
export class Loft {
  constructor(stations, { dx = 0.006, sub = 12 } = {}) {
    const s = [...stations].sort((a, b) => a[0] - b[0]), flat = s.map(([x, p]) => [x, ...p.flat()]);
    this.x0 = s[0][0];
    this.x1 = s[s.length - 1][0];
    this.n = Math.ceil((this.x1 - this.x0) / dx);
    this.dx = (this.x1 - this.x0) / this.n;
    const K = s[0][1].length;
    this.M = (K - 1) * sub + 1;
    this.reach = Math.max(...s.map(([, p]) => Math.max(...p.map((q) => q[1]))));
    this.P = new Float32Array((this.n + 1) * this.M * 2);
    for (let i = 0; i <= this.n; i++) {
      const c = curve(flat, this.x0 + i * this.dx), pts = Array.from({ length: K }, (_, k) => [c[2 * k], c[2 * k + 1]]);
      soften(pts, sub).forEach(([y, z], k) => { const q = (i * this.M + k) * 2; this.P[q] = y; this.P[q + 1] = z; });
    }
  }
  /** distance within the section at x */
  at(x, y, z) {
    const near = Math.abs(z) - this.reach;
    if (near > 0.1) return near;
    const f = clamp((x - this.x0) / this.dx, 0, this.n - 1e-6), i = Math.floor(f), w = this.M * 2;
    return outlineDist(this.P, i * w, this.P, (i + 1) * w, f - i, this.M, y, Math.abs(z));
  }
  d(x, y, z) {
    const a = this.at(x, y, z), b = Math.max(this.x0 - x, x - this.x1);
    return a > 0 && b > 0 ? Math.hypot(a, b) : Math.max(a, b);
  }
}

/** Closed plan shape, symmetric about q = 0. */
export function outline(pts, sub = 6) {
  const P = Float32Array.from(soften(pts, sub).flat()), M = P.length / 2;
  return (p, q) => outlineDist(P, 0, P, 0, 0, M, p, Math.abs(q));
}

/** Resample a path smoothly. */
export function smoothPath(pts, n) {
  const keys = [];
  let s = 0;
  pts.forEach((p, i) => { if (i) s += Math.hypot(...p.map((v, k) => v - pts[i - 1][k])); keys.push([s, ...p]); });
  return Array.from({ length: n + 1 }, (_, i) => curve(keys, (s * i) / n));
}

/** Tube round a path; `r(t)` gives the radius, `flat` squashes it along each axis. */
export function chain(path, r, flat = [1, 1, 1]) {
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (const p of path) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  const n = path.length - 1;
  return (x, y, z) => {
    const bx = Math.max(lo[0] - x, 0, x - hi[0]), by = Math.max(lo[1] - y, 0, y - hi[1]), bz = Math.max(lo[2] - z, 0, z - hi[2]);
    const far = Math.hypot(bx, by, bz);
    if (far > 0.16) return far - 0.05;
    let best = 1e9;
    for (let i = 0; i < n; i++) {
      const a = path[i], b = path[i + 1];
      const ex = (b[0] - a[0]) * flat[0], ey = (b[1] - a[1]) * flat[1], ez = (b[2] - a[2]) * flat[2];
      const wx = (x - a[0]) * flat[0], wy = (y - a[1]) * flat[1], wz = (z - a[2]) * flat[2];
      const t = clamp((wx * ex + wy * ey + wz * ez) / (ex * ex + ey * ey + ez * ez || 1), 0, 1);
      const d = Math.hypot(wx - ex * t, wy - ey * t, wz - ez * t) - r((i + t) / n);
      if (d < best) best = d;
    }
    return best / Math.max(...flat);
  };
}

export const roundBox = (x, y, z, a, b, c, r) => {
  const p = Math.abs(x) - a + r, q = Math.abs(y) - b + r, s = Math.abs(z) - c + r;
  return Math.hypot(Math.max(p, 0), Math.max(q, 0), Math.max(s, 0)) + Math.min(Math.max(p, q, s), 0) - r;
};
export const ellipsoid = (x, y, z, a, b, c) => {
  const k0 = Math.hypot(x / a, y / b, z / c), k1 = Math.hypot(x / (a * a), y / (b * b), z / (c * c));
  return k1 < 1e-9 ? -Math.min(a, b, c) : (k0 * (k0 - 1)) / k1;
};

export function gradient(f, x, y, z, e = 0.0012) {
  const g = [f(x + e, y, z) - f(x - e, y, z), f(x, y + e, z) - f(x, y - e, z), f(x, y, z + e) - f(x, y, z - e)];
  return g.map((v) => v / (2 * e));
}

/** Smooth surface where f = 0, for a solid that is symmetric about z = 0 (`half`) or free-standing. */
export function polygonise(f, lo, hi, h, half = true) {
  const nx = Math.ceil((hi[0] - lo[0]) / h) + 1, ny = Math.ceil((hi[1] - lo[1]) / h) + 1;
  const z0 = half ? -h / 2 : lo[2], nz = Math.ceil((hi[2] - z0) / h) + 1;
  const V = new Float32Array(nx * ny * nz), id = (i, j, k) => (k * ny + j) * nx + i;
  const B = 4, reach = B * h * 0.87 * 1.7;
  for (let k = 0; k < nz; k += B) for (let j = 0; j < ny; j += B) for (let i = 0; i < nx; i += B) {
    const c = f(lo[0] + (i + (B - 1) / 2) * h, lo[1] + (j + (B - 1) / 2) * h, z0 + (k + (B - 1) / 2) * h), far = Math.abs(c) > reach;
    for (let c2 = k; c2 < Math.min(nz, k + B); c2++) for (let b = j; b < Math.min(ny, j + B); b++) for (let a = i; a < Math.min(nx, i + B); a++)
      V[id(a, b, c2)] = far ? c : f(lo[0] + a * h, lo[1] + b * h, z0 + c2 * h);
  }
  const cell = new Int32Array(nx * ny * nz).fill(-1), pos = [];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let m = 0;
    for (let q = 0; q < 8; q++) if (V[id(i + (q & 1), j + ((q >> 1) & 1), k + (q >> 2))] < 0) m |= 1 << q;
    if (m === 0 || m === 255) continue;
    let x = 0, y = 0, z = 0, n = 0;
    for (let q = 0; q < 8; q++) for (const b of [1, 2, 4]) {
      if (q & b) continue;
      const r = q | b;
      if (((m >> q) & 1) === ((m >> r) & 1)) continue;
      const va = V[id(i + (q & 1), j + ((q >> 1) & 1), k + (q >> 2))], vb = V[id(i + (r & 1), j + ((r >> 1) & 1), k + (r >> 2))], t = va / (va - vb);
      x += (q & 1) + (b === 1 ? t : 0);
      y += ((q >> 1) & 1) + (b === 2 ? t : 0);
      z += (q >> 2) + (b === 4 ? t : 0);
      n++;
    }
    cell[id(i, j, k)] = pos.length / 3;
    pos.push(lo[0] + (i + x / n) * h, lo[1] + (j + y / n) * h, half && k === 0 ? 0 : z0 + (k + z / n) * h);
  }
  const idx = [], quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d); };
  for (let k = half ? 1 : 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const s = V[id(i, j, k)] < 0;
    if (j > 0 && k > 0 && V[id(i + 1, j, k)] < 0 !== s) quad(cell[id(i, j - 1, k - 1)], cell[id(i, j, k - 1)], cell[id(i, j, k)], cell[id(i, j - 1, k)], !s);
    if (i > 0 && k > 0 && V[id(i, j + 1, k)] < 0 !== s) quad(cell[id(i - 1, j, k - 1)], cell[id(i - 1, j, k)], cell[id(i, j, k)], cell[id(i, j, k - 1)], !s);
    if (i > 0 && j > 0 && V[id(i, j, k + 1)] < 0 !== s) quad(cell[id(i - 1, j - 1, k)], cell[id(i, j - 1, k)], cell[id(i, j, k)], cell[id(i - 1, j, k)], !s);
  }
  const m = { pos: Float64Array.from(pos), idx: Uint32Array.from(idx) };
  settle(f, m, h * 0.6, half);
  return m;
}

/** Pull vertices exactly onto the surface. */
export function settle(f, m, limit, half) {
  const p = m.pos;
  for (let v = 0; v < p.length; v += 3) {
    const flat = half && p[v + 2] === 0;
    let moved = 0;
    for (let it = 0; it < 4; it++) {
      const d = f(p[v], p[v + 1], p[v + 2]);
      if (Math.abs(d) < 2e-5) break;
      const g = gradient(f, p[v], p[v + 1], p[v + 2]);
      if (flat) g[2] = 0;
      const l = g[0] * g[0] + g[1] * g[1] + g[2] * g[2];
      if (l < 0.04) break;
      const s = clamp((d / l) * Math.sqrt(l), -limit, limit) / Math.sqrt(l);
      moved += Math.abs(s);
      if (moved > limit * 2) break;
      p[v] -= g[0] * s;
      p[v + 1] -= g[1] * s;
      p[v + 2] = flat ? 0 : Math.max(half ? 0 : -9, p[v + 2] - g[2] * s);
    }
  }
}

/** Quadric edge collapse down to `target` triangles. Vertices on z = 0 stay on it. */
export function reduce(m, target) {
  const nv = m.pos.length / 3, P = Float64Array.from(m.pos), T = Int32Array.from(m.idx), nt = T.length / 3;
  const Q = new Float64Array(nv * 10), adj = Array.from({ length: nv }, () => []), dead = new Uint8Array(nt), ver = new Int32Array(nv), gone = new Uint8Array(nv);
  const plane = (v, a, b, c, d, w) => { const q = v * 10; Q[q] += w * a * a; Q[q + 1] += w * a * b; Q[q + 2] += w * a * c; Q[q + 3] += w * a * d; Q[q + 4] += w * b * b; Q[q + 5] += w * b * c; Q[q + 6] += w * b * d; Q[q + 7] += w * c * c; Q[q + 8] += w * c * d; Q[q + 9] += w * d * d; };
  const normal = (t, o, x, y, z) => {
    const g = (i, k) => (T[t * 3 + i] === o ? [x, y, z][k] : P[T[t * 3 + i] * 3 + k]);
    const ax = g(1, 0) - g(0, 0), ay = g(1, 1) - g(0, 1), az = g(1, 2) - g(0, 2), bx = g(2, 0) - g(0, 0), by = g(2, 1) - g(0, 1), bz = g(2, 2) - g(0, 2);
    return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
  };
  let live = 0;
  for (let t = 0; t < nt; t++) {
    const [a, b, c] = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]], n = normal(t, -1), l = Math.hypot(...n);
    if (a === b || b === c || a === c || l < 1e-14) { dead[t] = 1; continue; }
    live++;
    const d = -(n[0] * P[a * 3] + n[1] * P[a * 3 + 1] + n[2] * P[a * 3 + 2]) / l;
    for (const v of [a, b, c]) { plane(v, n[0] / l, n[1] / l, n[2] / l, d, l); adj[v].push(t); }
  }
  // open edges resist being pulled inwards
  const count = new Map(), ek = (a, b) => (a < b ? a * nv + b : b * nv + a);
  for (let t = 0; t < nt; t++) if (!dead[t]) for (let i = 0; i < 3; i++) { const k = ek(T[t * 3 + i], T[t * 3 + ((i + 1) % 3)]); count.set(k, (count.get(k) ?? 0) + 1); }
  const rim = new Uint8Array(nv);
  for (let t = 0; t < nt; t++) if (!dead[t]) for (let i = 0; i < 3; i++) {
    const a = T[t * 3 + i], b = T[t * 3 + ((i + 1) % 3)];
    if (count.get(ek(a, b)) !== 1) continue;
    rim[a] = rim[b] = 1;
    const n = normal(t, -1), e = [P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]];
    const s = [n[1] * e[2] - n[2] * e[1], n[2] * e[0] - n[0] * e[2], n[0] * e[1] - n[1] * e[0]], l = Math.hypot(...s) || 1, w = (e[0] ** 2 + e[1] ** 2 + e[2] ** 2) * 6;
    const d = -(s[0] * P[a * 3] + s[1] * P[a * 3 + 1] + s[2] * P[a * 3 + 2]) / l;
    plane(a, s[0] / l, s[1] / l, s[2] / l, d, w);
    plane(b, s[0] / l, s[1] / l, s[2] / l, d, w);
  }
  const err = (a, b, x, y, z) => {
    const i = a * 10, j = b * 10, q = (k) => Q[i + k] + Q[j + k];
    return q(0) * x * x + 2 * q(1) * x * y + 2 * q(2) * x * z + 2 * q(3) * x + q(4) * y * y + 2 * q(5) * y * z + 2 * q(6) * y + q(7) * z * z + 2 * q(8) * z + q(9);
  };
  const heap = [];
  const up = (e) => { let i = heap.length; heap.push(e); while (i) { const p = (i - 1) >> 1; if (heap[p].c <= e.c) break; heap[i] = heap[p]; i = p; } heap[i] = e; };
  const pop = () => {
    const top = heap[0], e = heap.pop();
    if (heap.length) { let i = 0; for (;;) { let j = 2 * i + 1; if (j >= heap.length) break; if (j + 1 < heap.length && heap[j + 1].c < heap[j].c) j++; if (heap[j].c >= e.c) break; heap[i] = heap[j]; i = j; } heap[i] = e; }
    return top;
  };
  const offer = (a, b) => {
    const ra = rim[a], rb = rim[b];
    if (ra && rb && count.get(ek(a, b)) !== 1 && P[a * 3 + 2] === 0 && P[b * 3 + 2] === 0) return;
    const A = [P[a * 3], P[a * 3 + 1], P[a * 3 + 2]], B = [P[b * 3], P[b * 3 + 1], P[b * 3 + 2]], mid = A.map((v, k) => (v + B[k]) / 2);
    const cand = ra && !rb ? [A] : rb && !ra ? [B] : [mid, A, B];
    if (ra === rb) {
      const i = a * 10, j = b * 10, q = (k) => Q[i + k] + Q[j + k];
      const m0 = q(4) * q(7) - q(5) * q(5), m1 = q(2) * q(5) - q(1) * q(7), m2 = q(1) * q(5) - q(2) * q(4), det = q(0) * m0 + q(1) * m1 + q(2) * m2;
      const tr = q(0) + q(4) + q(7);
      if (!ra && Math.abs(det) > 1e-4 * tr ** 3) {
        const x = -(q(3) * m0 + q(6) * m1 + q(8) * m2) / det, y = -(q(3) * m1 + q(6) * (q(0) * q(7) - q(2) * q(2)) + q(8) * (q(1) * q(2) - q(0) * q(5))) / det;
        const z = -(q(3) * m2 + q(6) * (q(1) * q(2) - q(0) * q(5)) + q(8) * (q(0) * q(4) - q(1) * q(1))) / det;
        if (Math.hypot(x - mid[0], y - mid[1], z - mid[2]) < Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2])) cand.unshift([x, y, z]);
      }
    }
    let best = null, bc = Infinity;
    for (const c of cand) { const e = err(a, b, ...c); if (e < bc) { bc = e; best = c; } }
    const L = (A[0] - B[0]) ** 2 + (A[1] - B[1]) ** 2 + (A[2] - B[2]) ** 2;
    up({ c: Math.max(0, bc) + L * L * 2e-4, a, b, va: ver[a], vb: ver[b], p: best });
  };
  for (const k of count.keys()) offer(Math.floor(k / nv), k % nv);
  const ring = (v) => { const s = new Set(); for (const t of adj[v]) if (!dead[t]) for (let i = 0; i < 3; i++) s.add(T[t * 3 + i]); s.delete(v); return s; };
  while (live > target && heap.length) {
    const e = pop();
    if (gone[e.a] || gone[e.b] || ver[e.a] !== e.va || ver[e.b] !== e.vb) continue;
    const { a, b } = e, [x, y, z] = e.p, ra = ring(a), rb = ring(b);
    let shared = 0;
    for (const v of ra) if (rb.has(v)) shared++;
    if (shared > 2) continue;
    let ok = true;
    for (const [v, o] of [[a, b], [b, a]]) for (const t of adj[v]) {
      if (dead[t] || T[t * 3] === o || T[t * 3 + 1] === o || T[t * 3 + 2] === o) continue;
      const n0 = normal(t, -1), n1 = normal(t, v, x, y, z), l0 = Math.hypot(...n0), l1 = Math.hypot(...n1);
      if (l1 < 1e-12 || n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2] < 0.35 * l0 * l1) { ok = false; break; }
    }
    if (!ok) continue;
    P[a * 3] = x; P[a * 3 + 1] = y; P[a * 3 + 2] = P[a * 3 + 2] === 0 && P[b * 3 + 2] === 0 && rim[a] ? 0 : z;
    for (let k = 0; k < 10; k++) Q[a * 10 + k] += Q[b * 10 + k];
    rim[a] |= rim[b];
    gone[b] = 1;
    ver[a]++;
    for (const t of adj[b]) {
      if (dead[t]) continue;
      if (T[t * 3] === a || T[t * 3 + 1] === a || T[t * 3 + 2] === a) { dead[t] = 1; live--; continue; }
      for (let i = 0; i < 3; i++) if (T[t * 3 + i] === b) T[t * 3 + i] = a;
      adj[a].push(t);
    }
    adj[a] = adj[a].filter((t) => !dead[t]);
    for (const v of ring(a)) { if (rim[a] && rim[v]) { let c = 0; for (const t of adj[a]) if (T[t * 3] === v || T[t * 3 + 1] === v || T[t * 3 + 2] === v) c++; count.set(ek(a, v), c); } offer(a, v); }
  }
  const map = new Int32Array(nv).fill(-1), pos = [], idx = [];
  for (let t = 0; t < nt; t++) if (!dead[t]) for (let i = 0; i < 3; i++) {
    const v = T[t * 3 + i];
    if (map[v] < 0) { map[v] = pos.length / 3; pos.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); }
    idx.push(map[v]);
  }
  return { pos: Float64Array.from(pos), idx: Uint32Array.from(idx) };
}

/** Growable mesh with the attributes the replay reads. */
export class Mesh {
  constructor() { this.pos = []; this.nor = []; this.zone = []; this.kind = []; this.weight = []; this.mask = []; this.ao = null; this.idx = []; }
  get count() { return this.pos.length / 3; }
  vert(p, n, zone, kind = 0, weight = 0, mask = 0) {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.zone.push(zone); this.kind.push(kind); this.weight.push(weight); this.mask.push(mask);
    return this.count - 1;
  }
  /** Add a solid's surface; normals come from its distance function. */
  solid(f, m, zone, { kind = 0, weight = null, mask = null, half = true, soft = 0.0016 } = {}) {
    const b = this.count, p = m.pos;
    for (let v = 0; v < p.length; v += 3) {
      const g = gradient(f, p[v], p[v + 1], p[v + 2], soft);
      if (half && p[v + 2] === 0) g[2] = 0;
      const l = Math.hypot(...g) || 1, q = [p[v], p[v + 1], p[v + 2]];
      this.vert(q, g.map((k) => k / l), typeof zone === "function" ? zone(...q) : zone, kind, weight ? weight(...q) : 0, mask ? clamp(mask(...q), 0, 1) : 0);
    }
    for (const i of m.idx) this.idx.push(b + i);
  }
  /** Skin closed loops of points. Normals are averaged from the faces. */
  loops(rows, zone, { kind = 0, weight = null, caps = [false, false], mask = null } = {}) {
    const n = rows[0].length, R = rows.length, P = (i, j) => rows[i][(j + n) % n];
    const F = (i, j) => {
      const a = P(i, j), b = P(i, j + 1), c = P(i + 1, j + 1), d = P(i + 1, j);
      const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], v = [d[0] - b[0], d[1] - b[1], d[2] - b[2]];
      return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    };
    // orientation from the enclosed volume
    let vol = 0;
    for (let i = 0; i + 1 < R; i++) for (let j = 0; j < n; j++) { const a = P(i, j), f = F(i, j); vol += a[0] * f[0] + a[1] * f[1] + a[2] * f[2]; }
    for (const [i, s] of [[0, -1], [R - 1, 1]]) {
      const m = centre(rows[i]);
      for (let j = 0; j < n; j++) { const a = P(i, j), b = P(i, j + 1); vol += s * (m[0] * (a[1] * b[2] - a[2] * b[1]) + m[1] * (a[2] * b[0] - a[0] * b[2]) + m[2] * (a[0] * b[1] - a[1] * b[0])); }
    }
    const s = vol < 0 ? -1 : 1, base = this.count, seen = new Map();
    const N = rows.map((r) => r.map(() => [0, 0, 0]));
    const key = (p) => `${Math.round(p[0] * 2e5)},${Math.round(p[1] * 2e5)},${Math.round(p[2] * 2e5)}`;
    for (let i = 0; i + 1 < R; i++) for (let j = 0; j < n; j++) {
      const f = F(i, j);
      for (const [a, b] of [[i, j], [i, (j + 1) % n], [i + 1, (j + 1) % n], [i + 1, j]]) for (let k = 0; k < 3; k++) N[a][b][k] += f[k] * s;
    }
    rows.forEach((r, i) => r.forEach((p, j) => { const k = `${i}|${key(p)}`, o = seen.get(k); if (!o) seen.set(k, N[i][j]); else if (o !== N[i][j]) { for (let q = 0; q < 3; q++) o[q] += N[i][j][q]; N[i][j] = o; } }));
    rows.forEach((r, i) => r.forEach((p, j) => { const v = N[i][j], l = Math.hypot(...v) || 1; this.vert(p, [v[0] / l, v[1] / l, v[2] / l], typeof zone === "function" ? zone(...p) : zone, kind, weight ? weight(i / (R - 1), ...p) : 0, mask ? mask(...p) : 0); }));
    for (let i = 0; i + 1 < R; i++) for (let j = 0; j < n; j++) {
      const a = base + i * n + j, b = base + i * n + ((j + 1) % n), c = b + n, d = a + n;
      if (s > 0) this.idx.push(a, b, c, a, c, d); else this.idx.push(a, c, b, a, d, c);
    }
    for (const [e, i, dir] of [[0, 0, -1], [1, R - 1, 1]]) if (caps[e]) {
      const r = rows[i], m = centre(r), z = typeof zone === "function" ? zone(...m) : zone;
      let q = [0, 0, 0];
      for (let j = 0; j < n; j++) { const a = r[j], b = r[(j + 1) % n], u = a.map((v, k) => v - m[k]), v = b.map((w, k) => w - m[k]); q[0] += u[1] * v[2] - u[2] * v[1]; q[1] += u[2] * v[0] - u[0] * v[2]; q[2] += u[0] * v[1] - u[1] * v[0]; }
      const l = Math.hypot(...q) || 1;
      q = q.map((v) => (v / l) * dir * s);
      const w = weight ? weight(e, ...m) : 0, o = this.vert(m, q, z, kind, w), ids = r.map((p) => this.vert(p, q, z, kind, w));
      for (let j = 0; j < n; j++) if (dir * s > 0) this.idx.push(o, ids[j], ids[(j + 1) % n]); else this.idx.push(o, ids[(j + 1) % n], ids[j]);
    }
  }
  /**
   * Thin part: `mid(u, v)` is its middle surface, `th(u, v)` its thickness.
   * u runs front to back, v along the span.
   */
  shell(mid, th, us, vs, zone, o = {}) {
    const E = 1e-3, rows = vs.map((v) => {
      const top = [], bot = [];
      for (const u of us) {
        const p = mid(u, v), a = mid(Math.max(0, u - E), v), b = mid(Math.min(1, u + E), v), c = mid(u, Math.max(0, v - E)), d = mid(u, Math.min(1, v + E));
        const e = b.map((k, i) => k - a[i]), f = d.map((k, i) => k - c[i]);
        const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], l = Math.hypot(...n) || 1, t = th(u, v) / 2;
        top.push(p.map((k, i) => k + (n[i] / l) * t));
        bot.push(p.map((k, i) => k - (n[i] / l) * t));
      }
      return [...top.reverse(), ...bot.slice(1)];
    });
    this.loops(rows, zone, o);
  }
  tube(path, r, sides, zone, o = {}) {
    let ref = [0, 1, 0];
    const rows = path.map((p, i) => {
      const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)];
      let t = b.map((v, k) => v - a[k]);
      const l = Math.hypot(...t) || 1;
      t = t.map((v) => v / l);
      if (Math.abs(t[0] * ref[0] + t[1] * ref[1] + t[2] * ref[2]) > 0.94) ref = [1, 0, 0];
      let s = [t[1] * ref[2] - t[2] * ref[1], t[2] * ref[0] - t[0] * ref[2], t[0] * ref[1] - t[1] * ref[0]];
      const m = Math.hypot(...s) || 1;
      s = s.map((v) => v / m);
      const u = [s[1] * t[2] - s[2] * t[1], s[2] * t[0] - s[0] * t[2], s[0] * t[1] - s[1] * t[0]], R = typeof r === "function" ? r(i / (path.length - 1)) : r;
      return Array.from({ length: sides }, (_, k) => { const g = (k / sides) * Math.PI * 2; return p.map((v, q) => v + (s[q] * Math.cos(g) + u[q] * Math.sin(g)) * R); });
    });
    this.loops(rows, zone, o);
  }
  add(o) {
    const b = this.count;
    for (const k of ["pos", "nor", "zone", "kind", "weight", "mask"]) for (const v of o[k]) this[k].push(v);
    for (const i of o.idx) this.idx.push(b + i);
  }
}
const centre = (r) => [0, 1, 2].map((k) => r.reduce((s, p) => s + p[k], 0) / r.length);

/** Sampling along a chord, dense near both edges. */
export const cosine = (n) => Array.from({ length: n + 1 }, (_, i) => (1 - Math.cos((i / n) * Math.PI)) / 2);
export const even = (n) => Array.from({ length: n + 1 }, (_, i) => i / n);
/** Edge rounding for flat parts: samples and thickness profile. `r` is the rounded share of the chord. */
export const plateU = (n, r) => [0, r * 0.12, r * 0.45, r, ...Array.from({ length: n - 1 }, (_, i) => mix(r, 1 - r, (i + 1) / n)), 1 - r, 1 - r * 0.45, 1 - r * 0.12, 1];
export const plateT = (t, r) => (u) => { const e = Math.min(u, 1 - u) / r; return e >= 1 ? t : t * Math.sqrt(Math.max(0, 1 - (1 - e) ** 2)); };
/** NACA-style thickness, closing to a 1 mm trailing edge. */
export const foilT = (t, chord) => (u) => 10 * t * chord * (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u ** 3 - 0.1015 * u ** 4) + 0.0012 * u;

/** Share of the sky each vertex sees, from rays through a voxel copy of the whole car. */
export class Shade {
  constructor(meshes, h = 0.009) {
    this.h = h;
    this.o = [-2.62, 0, -1.04];
    this.n = [Math.ceil(5.75 / h), Math.ceil(1.12 / h), Math.ceil(2.08 / h)];
    this.V = new Uint8Array(this.n[0] * this.n[1] * this.n[2]);
    for (const { m, mirror = true, at = [0, 0, 0] } of meshes) for (let t = 0; t < m.idx.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((i) => [0, 1, 2].map((k) => m.pos[m.idx[t + i] * 3 + k] + at[k]));
      const s = Math.ceil(Math.max(dist(a, b), dist(b, c), dist(a, c)) / (h * 0.8));
      for (let i = 0; i <= s; i++) for (let j = 0; j <= s - i; j++) {
        const u = i / s, v = j / s, p = a.map((k, q) => k + (b[q] - k) * u + (c[q] - k) * v);
        this.mark(p[0], p[1], p[2]);
        if (mirror) this.mark(p[0], p[1], -p[2]);
      }
    }
    const D = 160, g = Math.PI * (3 - Math.sqrt(5));
    this.dirs = Array.from({ length: D }, (_, i) => { const y = 1 - (2 * (i + 0.5)) / D, r = Math.sqrt(1 - y * y); return [Math.cos(g * i) * r, y, Math.sin(g * i) * r]; });
  }
  cell(x, y, z) {
    const i = Math.floor((x - this.o[0]) / this.h), j = Math.floor((y - this.o[1]) / this.h), k = Math.floor((z - this.o[2]) / this.h);
    return i < 0 || j < 0 || k < 0 || i >= this.n[0] || j >= this.n[1] || k >= this.n[2] ? -1 : (k * this.n[1] + j) * this.n[0] + i;
  }
  mark(x, y, z) { const c = this.cell(x, y, z); if (c >= 0) this.V[c] = 1; }
  bake(m, at = [0, 0, 0], reach = 0.55) {
    m.ao = new Float32Array(m.count);
    const h = this.h;
    for (let v = 0; v < m.count; v++) {
      const n = [m.nor[v * 3], m.nor[v * 3 + 1], m.nor[v * 3 + 2]], p = [0, 1, 2].map((k) => m.pos[v * 3 + k] + at[k] + n[k] * h * 1.9);
      let sum = 0, tot = 0;
      for (const d of this.dirs) {
        const c = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
        if (c < 0.06) continue;
        tot += c;
        let hit = 0;
        for (let s = h; s < reach; s += h) {
          const y = p[1] + d[1] * s;
          if (y < 0) { hit = 0.3; break; }
          if (y > 1.1) break;
          const q = this.cell(p[0] + d[0] * s, y, p[2] + d[2] * s);
          if (q >= 0 && this.V[q]) { hit = 1 - 0.55 * (s / reach); break; }
        }
        sum += c * (1 - hit);
      }
      m.ao[v] = tot ? sum / tot : 1;
    }
  }
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Put triangles that share corners next to each other, then number vertices in order of use. */
function arrange(m) {
  const n = m.count, nt = m.idx.length / 3, adj = Array.from({ length: n }, () => []);
  for (let t = 0; t < nt; t++) for (let i = 0; i < 3; i++) adj[m.idx[t * 3 + i]].push(t);
  const done = new Uint8Array(nt), order = [], live = Int32Array.from(adj, (a) => a.length), stamp = new Int32Array(n).fill(-99);
  let time = 0, cur = 0, scan = 0;
  while (cur >= 0) {
    const near = [];
    for (const t of adj[cur]) if (!done[t]) {
      done[t] = 1;
      order.push(t);
      for (let i = 0; i < 3; i++) { const v = m.idx[t * 3 + i]; live[v]--; near.push(v); if (time - stamp[v] > 20) stamp[v] = time++; }
    }
    let best = -1, bp = -1;
    for (const v of near) if (live[v] > 0) { const p = time - stamp[v] + 2 * live[v] <= 20 ? time - stamp[v] : 0; if (p > bp) { bp = p; best = v; } }
    if (best < 0) { while (scan < n && live[scan] === 0) scan++; best = scan < n ? scan : -1; }
    cur = best;
  }
  const map = new Int32Array(n).fill(-1), from = [], idx = new Uint32Array(nt * 3);
  order.forEach((t, k) => { for (let i = 0; i < 3; i++) { const v = m.idx[t * 3 + i]; if (map[v] < 0) { map[v] = from.length; from.push(v); } idx[k * 3 + i] = map[v]; } });
  return { from, idx };
}

/**
 * Compact form, read by `loadCar` in the replay: per part a vertex and index
 * count, then byte planes. Positions are 1/5000 m, stored as differences.
 */
export function pack(parts) {
  const head = [], chunks = [];
  for (const [name, m] of Object.entries(parts)) {
    const { from, idx } = arrange(m), n = from.length;
    head.push([name, n, idx.length]);
    const lo = new Uint8Array(n * 3), hi = new Uint8Array(n * 3), rest = new Uint8Array(n * 8);
    for (let k = 0; k < 3; k++) {
      let last = 0;
      from.forEach((v, i) => { const q = Math.round(m.pos[v * 3 + k] * 5000), d = q - last, z = (d << 1) ^ (d >> 31); last = q; lo[k * n + i] = z & 255; hi[k * n + i] = (z >> 8) & 255; });
    }
    from.forEach((v, i) => {
      for (let k = 0; k < 3; k++) rest[k * n + i] = Math.round(m.nor[v * 3 + k] * 127) & 255;
      rest[3 * n + i] = m.zone[v];
      rest[4 * n + i] = Math.round(clamp(m.ao ? m.ao[v] : 1, 0, 1) * 255);
      rest[5 * n + i] = m.kind[v];
      rest[6 * n + i] = Math.round(clamp(m.weight[v], 0, 1) * 255);
      rest[7 * n + i] = Math.round(clamp(m.mask[v], 0, 1) * 255);
    });
    // index: distance back from the highest vertex seen so far
    const il = new Uint8Array(idx.length), ih = new Uint8Array(idx.length);
    let top = 0;
    idx.forEach((v, i) => { const d = top - v; il[i] = d & 255; ih[i] = d >> 8; if (d === 0) top++; });
    chunks.push(lo, hi, rest, il, ih);
  }
  const h = Buffer.from(JSON.stringify(head)), len = Buffer.alloc(4);
  len.writeUInt32LE(h.length);
  return Buffer.concat([len, h, ...chunks]);
}
