/**
 * How a car model is put together, when its file does not say so. Car files off the web
 * rarely name their parts, and many are sorted by material, with all four wheels in one
 * piece. So the geometry itself is asked: it falls into connected bits, the tyres are the
 * four round ones at the corners, and whatever lies inside a tyre belongs to that wheel.
 *
 * Everything is returned in car space: metres, +x forward, +y up, +z right, origin on
 * the ground midway between the axles. No three.js here, so scripts can use it too.
 */

export interface Shape { pos: Float32Array; idx: Uint32Array }
export interface WheelFit { at: V3; axle: V3; r: number; inner: number; outer: number }
export type V3 = [number, number, number];

export interface Fit {
  /** from the file's space to car space: car = scale * turn(file) + move */
  turn: 0 | 1 | 2 | 3; scale: number; move: V3;
  /** front left, front right, rear left, rear right; null when they cannot be told apart from the body */
  wheels: WheelFit[] | null;
  /** for every triangle of every shape: BODY, SPIN + wheel, HOLD + wheel, HELM or SKIP */
  part: Uint8Array[];
  size: V3;
  /** the steering wheel and the direction of its column, towards the driver */
  helm: { at: V3; axle: V3 } | null;
  /** clear of the bodywork: over the airbox looking ahead, behind it looking back, on the nose */
  cams: { tcam: [number, number]; rear: [number, number]; nose: [number, number] };
}
export const BODY = 0, SPIN = 1, HOLD = 5, HELM = 9, SKIP = 10;

/** a connected bit of one shape */
interface Bit { shape: number; tris: number; lo: V3; hi: V3; id: number }

const turned = (t: number, x: number, z: number): [number, number] => (t === 0 ? [x, z] : t === 1 ? [z, -x] : t === 2 ? [-x, -z] : [-z, x]);

/** Which bit each triangle belongs to: triangles are joined where they share a corner in space. */
function bitsOf(s: Shape, grid: number): { of: Uint32Array; count: number } {
  const n = s.pos.length / 3, size = 1 << Math.ceil(Math.log2(n * 2 + 16)), slots = new Int32Array(size).fill(-1), same = new Uint32Array(n), q = new Int32Array(n * 3);
  for (let i = 0; i < n * 3; i++) q[i] = Math.round(s.pos[i] / grid);
  for (let i = 0; i < n; i++) {
    const a = q[i * 3], b = q[i * 3 + 1], c = q[i * 3 + 2];
    let h = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & (size - 1);
    for (;;) {
      const j = slots[h];
      if (j < 0) { slots[h] = i; same[i] = i; break; }
      if (q[j * 3] === a && q[j * 3 + 1] === b && q[j * 3 + 2] === c) { same[i] = j; break; }
      h = (h + 1) & (size - 1);
    }
  }
  const up = new Uint32Array(n);
  for (let i = 0; i < n; i++) up[i] = i;
  const root = (i: number) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  const { idx } = s, T = idx.length / 3;
  for (let t = 0; t < T; t++) {
    const a = root(same[idx[t * 3]]), b = root(same[idx[t * 3 + 1]]), c = root(same[idx[t * 3 + 2]]), m = Math.min(a, b, c);
    up[a] = up[b] = up[c] = m;
  }
  const name = new Int32Array(n).fill(-1), of = new Uint32Array(T);
  let count = 0;
  for (let t = 0; t < T; t++) { const r = root(same[idx[t * 3]]); if (name[r] < 0) name[r] = count++; of[t] = name[r]; }
  return { of, count };
}

/** The direction in which a round thing is thinnest: its axle, from the spread of its surface. @param p centre and area of each triangle */
function axleOf(p: Float64Array, v: V3 = [0, 0, 1]): V3 {
  const n = p.length / 4, m = [0, 0, 0], c = [0, 0, 0, 0, 0, 0];
  let sum = 0;
  for (let i = 0; i < n; i++) { sum += p[i * 4 + 3]; for (let k = 0; k < 3; k++) m[k] += p[i * 4 + k] * p[i * 4 + 3]; }
  for (let i = 0; i < n; i++) { const x = p[i * 4] - m[0] / sum, y = p[i * 4 + 1] - m[1] / sum, z = p[i * 4 + 2] - m[2] / sum, a = p[i * 4 + 3]; c[0] += x * x * a; c[1] += x * y * a; c[2] += x * z * a; c[3] += y * y * a; c[4] += y * z * a; c[5] += z * z * a; }
  // turn a guess towards the smallest spread
  const big = c[0] + c[3] + c[5], guess = v;
  for (let k = 0; k < 60; k++) {
    const w: V3 = [big * v[0] - (c[0] * v[0] + c[1] * v[1] + c[2] * v[2]), big * v[1] - (c[1] * v[0] + c[3] * v[1] + c[4] * v[2]), big * v[2] - (c[2] * v[0] + c[4] * v[1] + c[5] * v[2])], l = Math.hypot(...w);
    v = [w[0] / l, w[1] / l, w[2] / l];
  }
  return v[0] * guess[0] + v[1] * guess[1] + v[2] * guess[2] < 0 ? [-v[0], -v[1], -v[2]] : v;
}

/** @param about how the person has turned the car, in quarter turns, on top of what was found */
export function fit(shapes: Shape[], about = 0): Fit {
  const lo: V3 = [1e9, 1e9, 1e9], hi: V3 = [-1e9, -1e9, -1e9];
  for (const s of shapes) for (let i = 0; i < s.idx.length; i++) for (let k = 0; k < 3; k++) { const v = s.pos[s.idx[i] * 3 + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
  const long = hi[2] - lo[2] >= hi[0] - lo[0] ? 2 : 0, L = hi[long] - lo[long] || 1;
  // metres for a start: the length of a Formula car, corrected by the wheels below
  let scale = 5.4 / L;
  let turn = (long === 2 ? 1 : 0) as Fit["turn"];

  // the bits, in a car space that may still be back to front
  const bits: Bit[] = [], owner = shapes.map((s) => bitsOf(s, L * 1e-5)), first: number[] = [];
  shapes.forEach((s, k) => {
    first.push(bits.length);
    const at = bits.length;
    for (let i = 0; i < owner[k].count; i++) bits.push({ shape: k, id: i, tris: 0, lo: [1e9, 1e9, 1e9], hi: [-1e9, -1e9, -1e9] });
    for (let t = 0; t < owner[k].of.length; t++) {
      const b = bits[at + owner[k].of[t]];
      b.tris++;
      for (let c = 0; c < 3; c++) {
        const i = s.idx[t * 3 + c] * 3, [x, z] = turned(turn, s.pos[i], s.pos[i + 2]), p = [x * scale, s.pos[i + 1] * scale, z * scale];
        for (let j = 0; j < 3; j++) { if (p[j] < b.lo[j]) b.lo[j] = p[j]; if (p[j] > b.hi[j]) b.hi[j] = p[j]; }
      }
    }
  });
  const [xa, za] = turned(turn, (lo[0] + hi[0]) / 2, (lo[2] + hi[2]) / 2), mid: V3 = [xa * scale, lo[1] * scale, za * scale];
  const span = (b: Bit, k: number) => b.hi[k] - b.lo[k], centre = (b: Bit, k: number) => (b.hi[k] + b.lo[k]) / 2 - mid[k];

  // tyres: as long as they are tall, of the right size, at the corners
  const round = bits.filter((b) => span(b, 0) > 0.52 && span(b, 0) < 0.86 && Math.abs(span(b, 0) - span(b, 1)) < 0.07 * span(b, 0) && span(b, 2) > 0.02 && span(b, 2) < 0.55 && Math.abs(centre(b, 2)) > 0.42 && Math.abs(centre(b, 0)) > 0.9 && b.tris > 60);
  const corners: (Bit | null)[] = [[1, -1], [1, 1], [-1, -1], [-1, 1]].map(([x, z]) => {
    const here = round.filter((b) => centre(b, 0) * x > 0 && centre(b, 2) * z > 0), most = Math.max(0, ...here.map((b) => span(b, 0)));
    // of the round bits that reach the road, the widest is the tread
    return here.filter((b) => span(b, 0) > most * 0.985).sort((a, b) => span(b, 2) - span(a, 2))[0] ?? null;
  });

  let wheels: WheelFit[] | null = null, back = false;
  if (corners.every((b) => b)) {
    const tyres = corners as Bit[], wide = (b: Bit) => Math.max(...round.filter((o) => Math.abs(centre(o, 0) - centre(b, 0)) < 0.1 && centre(o, 2) * centre(b, 2) > 0).map((o) => span(o, 2)));
    // rear tyres are the wider ones
    back = wide(tyres[0]) + wide(tyres[1]) > wide(tyres[2]) + wide(tyres[3]) + 0.02;
    if (Math.abs(wide(tyres[0]) - wide(tyres[2])) < 0.01) back = tall(bits, mid, 1) > tall(bits, mid, -1);
  } else back = tall(bits, mid, 1) > tall(bits, mid, -1);
  const extra = ((back ? 2 : 0) + about) & 3;
  if (extra) {
    turn = ((turn + extra) & 3) as Fit["turn"];
    for (const b of bits) { const p = turned(extra, b.lo[0], b.lo[2]), q = turned(extra, b.hi[0], b.hi[2]); b.lo[0] = Math.min(p[0], q[0]); b.hi[0] = Math.max(p[0], q[0]); b.lo[2] = Math.min(p[1], q[1]); b.hi[2] = Math.max(p[1], q[1]); }
    [mid[0], mid[2]] = turned(extra, mid[0], mid[2]);
  }

  const unit = scale, part = shapes.map((s) => new Uint8Array(s.idx.length / 3)), move: V3 = [-mid[0], -mid[1], -mid[2]];
  const points = (b: Bit) => {
    const s = shapes[b.shape], out: number[] = [], seen = new Set<number>(), of = owner[b.shape].of;
    for (let t = 0; t < of.length; t++) if (of[t] === b.id) for (let c = 0; c < 3; c++) { const i = s.idx[t * 3 + c]; if (!seen.has(i)) { seen.add(i); const [x, z] = turned(turn, s.pos[i * 3], s.pos[i * 3 + 2]); out.push(x * scale, s.pos[i * 3 + 1] * scale, z * scale); } }
    return Float64Array.from(out);
  };
  const faces = (b: Bit) => {
    const s = shapes[b.shape], out: number[] = [], of = owner[b.shape].of, v = [0, 1, 2].map(() => [0, 0, 0]);
    for (let t = 0; t < of.length; t++) if (of[t] === b.id) {
      for (let c = 0; c < 3; c++) { const i = s.idx[t * 3 + c] * 3, [x, z] = turned(turn, s.pos[i], s.pos[i + 2]); v[c] = [x * scale, s.pos[i + 1] * scale, z * scale]; }
      const [a, q, r] = v, e = [q[0] - a[0], q[1] - a[1], q[2] - a[2]], f = [r[0] - a[0], r[1] - a[1], r[2] - a[2]];
      out.push((a[0] + q[0] + r[0]) / 3, (a[1] + q[1] + r[1]) / 3, (a[2] + q[2] + r[2]) / 3, Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / 2);
    }
    return Float64Array.from(out);
  };
  if (corners.every((b) => b) && extra % 2 === 0) {
    const tyres = (extra === 2 ? [corners[3], corners[2], corners[1], corners[0]] : corners) as Bit[];
    const R = tyres.reduce((a, b) => a + (span(b, 0) + span(b, 1)) / 16, 0);
    wheels = tyres.map((b) => ({ at: [0, 1, 2].map((k) => (b.lo[k] + b.hi[k]) / 2) as V3, axle: axleOf(faces(b)), r: Math.max(span(b, 0), span(b, 1)) / 2, inner: -span(b, 2) / 2, outer: span(b, 2) / 2 }));
    // sidewalls, rims and covers may stand out further than the tread
    wheels.forEach((w, j) => { for (const o of round) if (Math.abs((o.lo[0] + o.hi[0]) / 2 - w.at[0]) < 0.05 && (o.lo[2] + o.hi[2] - 2 * mid[2]) * (w.at[2] - mid[2]) > 0) { const s = j % 2 ? 1 : -1, a = s > 0 ? o.lo[2] - w.at[2] : w.at[2] - o.hi[2], c = s > 0 ? o.hi[2] - w.at[2] : w.at[2] - o.lo[2]; w.inner = Math.min(w.inner, a); w.outer = Math.max(w.outer, c); } });

    // everything inside a tyre is part of the wheel; what sits round it is carried along
    for (const b of bits) {
      const j = wheels.findIndex((w) => Math.abs((b.lo[0] + b.hi[0]) / 2 - w.at[0]) < w.r && Math.abs((b.lo[2] + b.hi[2]) / 2 - w.at[2]) < 0.34);
      if (j < 0) continue;
      const w = wheels[j], side = j % 2 ? 1 : -1, p = points(b);
      let far = 0, inside = 1e9, outside = -1e9, sx = 0, sy = 0, sr = 0;
      for (let i = 0; i < p.length; i += 3) {
        const x = p[i] - w.at[0], y = p[i + 1] - w.at[1], z = p[i + 2] - w.at[2], along = x * w.axle[0] + y * w.axle[1] + z * w.axle[2], u = x - along * w.axle[0], v = y - along * w.axle[1], d = Math.hypot(u, v, z - along * w.axle[2]);
        far = Math.max(far, d); inside = Math.min(inside, along * side); outside = Math.max(outside, along * side);
        sx += u; sy += v; sr += d;
      }
      const n = p.length / 3, off = Math.hypot(sx, sy) / Math.max(1e-6, sr), fits = far < w.r * 1.012 && inside > w.inner - 0.05 && outside < w.outer + 0.05;
      let k = 0;
      // turning: evenly spread about the axle, or on the outer face like a nut or a sticker
      if (fits) k = (off < 0.12 && n > 8) || inside > 0.01 ? SPIN + j : HOLD + j;
      else if (far < w.r * 1.32 && inside > w.inner - 0.06 && outside < w.outer + 0.07 && b.hi[1] - w.at[1] > w.r * 0.4) k = HOLD + j;
      if (!k) continue;
      const of = owner[b.shape].of, to = part[b.shape];
      for (let t = 0; t < of.length; t++) if (of[t] === b.id) to[t] = k;
    }
    // full size: racing tyres stand 72 cm tall
    const k = Math.abs(R - 0.36) > 0.02 ? 0.36 / R : 1;
    scale *= k;
    const low = Math.min(...tyres.map((b) => b.lo[1])) * k, x = (wheels[0].at[0] + wheels[1].at[0] + wheels[2].at[0] + wheels[3].at[0]) / 4 * k, z = (wheels[0].at[2] + wheels[1].at[2] + wheels[2].at[2] + wheels[3].at[2]) / 4 * k;
    move[0] = -x; move[1] = -low; move[2] = -z;
    for (const w of wheels) { w.at = [w.at[0] * k - x, w.at[1] * k - low, w.at[2] * k - z]; w.r *= k; w.inner *= k; w.outer *= k; }
  }
  const done = { turn, scale, move } as Fit;
  // the steering wheel: a hand's width deep, 25 cm across, in front of the driver on the centre line
  const box = (b: Bit) => [0, 1, 2].map((k) => [(b.lo[k] / unit) * scale + move[k], (b.hi[k] / unit) * scale + move[k]]);
  let helm: Fit["helm"] = null, most = 700;
  for (const b of bits) {
    const [x, y, z] = box(b), at: V3 = [(x[0] + x[1]) / 2, (y[0] + y[1]) / 2, (z[0] + z[1]) / 2];
    if (b.tris > most && Math.abs(at[2]) < 0.03 && at[0] > 0.15 && at[0] < 0.95 && at[1] > 0.42 && at[1] < 0.82 && z[1] - z[0] > 0.2 && z[1] - z[0] < 0.33 && y[1] - y[0] > 0.1 && y[1] - y[0] < 0.21 && x[1] - x[0] < 0.13) { most = b.tris; helm = { at, axle: [-0.9131, 0.4078, 0] }; }
  }
  if (helm) for (const b of bits) {
    const [x, y, z] = box(b), { at, axle } = helm, far = (z2: number, y2: number) => Math.hypot(z2 - at[2], y2 - at[1]);
    const along = ((x[0] + x[1]) / 2 - at[0]) * axle[0] + ((y[0] + y[1]) / 2 - at[1]) * axle[1], of = owner[b.shape].of, to = part[b.shape];
    // some files push the end of the column out through the display
    if (Math.max(-z[0], z[1]) < 0.03 && x[0] < at[0] - 0.02 && x[0] > at[0] - 0.12 && x[1] > at[0] + 0.03 && x[1] < at[0] + 0.25 && y[1] - y[0] < 0.05 && Math.abs((y[0] + y[1]) / 2 - at[1]) < 0.07) { for (let t = 0; t < of.length; t++) if (of[t] === b.id) to[t] = SKIP; continue; }
    if (Math.abs(along) > 0.06 || x[1] - x[0] > 0.14 || Math.max(far(z[0], y[0]), far(z[1], y[0]), far(z[0], y[1]), far(z[1], y[1])) > 0.2 || Math.abs((x[0] + x[1]) / 2 - at[0]) > 0.1) continue;
    for (let t = 0; t < of.length; t++) if (of[t] === b.id) to[t] = HELM;
  }
  const cams = views(shapes, done);
  const size: V3 = [L * scale, (hi[1] - lo[1]) * scale, (hi[long === 2 ? 0 : 2] - lo[long === 2 ? 0 : 2]) * scale];
  return { turn, scale, move, wheels, part, size, helm, cams };
}

/** Where a camera has a clear view. */
function views(shapes: Shape[], done: Fit): Fit["cams"] {
  const p: V3 = [0, 0, 0];
  let top = 0, nose = 0, from = 9, until = -9;
  for (const s of shapes) for (const i of s.idx) {
    toCar(done, s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2], p);
    if (Math.abs(p[2]) < 0.3 && p[0] > -1.4 && p[0] < 0.4 && p[1] > top) top = p[1];
    if (Math.abs(p[2]) < 0.07 && Math.abs(p[0] - 1.6) < 0.06 && p[1] > nose) nose = p[1];
  }
  for (const s of shapes) for (const i of s.idx) { toCar(done, s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2], p); if (Math.abs(p[2]) < 0.3 && p[0] > -1.4 && p[0] < 0.4 && p[1] > top - 0.08) { from = Math.min(from, p[0]); until = Math.max(until, p[0]); } }
  return { tcam: [Math.min(until, 0.05) + 0.04, top - 0.015], rear: [from - 0.06, top + 0.02], nose: [1.6, nose + 0.1] };
}

const WHEELS = ["Front_L", "Front_R", "Rear_L", "Rear_R"];
/** A file whose parts are named as scripts/car writes them needs no guessing: it is in metres, facing +x, on the ground. */
export function named(shapes: (Shape & { of: string })[]): Fit | null {
  if (!shapes.every((s) => s.of) || !WHEELS.every((w) => shapes.some((s) => s.of === `Wheel_${w}`))) return null;
  const box = (l: Shape[]) => {
    const lo: V3 = [1e9, 1e9, 1e9], hi: V3 = [-1e9, -1e9, -1e9];
    for (const s of l) for (const i of s.idx) for (let k = 0; k < 3; k++) { const v = s.pos[i * 3 + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
    return { lo, hi };
  };
  const faces = (l: Shape[]) => {
    const out: number[] = [];
    for (const { pos: p, idx } of l) for (let t = 0; t < idx.length; t += 3) {
      const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3], e = [0, 1, 2].map((k) => p[b + k] - p[a + k]), f = [0, 1, 2].map((k) => p[c + k] - p[a + k]);
      out.push((p[a] + p[b] + p[c]) / 3, (p[a + 1] + p[b + 1] + p[c + 1]) / 3, (p[a + 2] + p[b + 2] + p[c + 2]) / 3, Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / 2);
    }
    return Float64Array.from(out);
  };
  const wheels = WHEELS.map((w): WheelFit => {
    const all = shapes.filter((s) => s.of === `Wheel_${w}`), tall = (s: Shape) => { const b = box([s]); return b.hi[1] - b.lo[1]; }, most = Math.max(...all.map(tall));
    // the tyre is what stands tallest; what else turns lies inside it
    const tyre = all.filter((s) => tall(s) > most * 0.985), { lo, hi } = box(tyre), wide = box(all), z = (lo[2] + hi[2]) / 2, side = z > 0 ? 1 : -1;
    return { at: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, z], axle: axleOf(faces(tyre)), r: Math.max(hi[0] - lo[0], hi[1] - lo[1]) / 2, inner: side > 0 ? wide.lo[2] - z : z - wide.hi[2], outer: side > 0 ? wide.hi[2] - z : z - wide.lo[2] };
  });
  const hand = shapes.filter((s) => s.of === "Steering"), h = hand.length ? box(hand) : null, whole = box(shapes);
  const part = shapes.map((s) => { const j = WHEELS.findIndex((w) => s.of.endsWith(w)); return new Uint8Array(s.idx.length / 3).fill(s.of === "Steering" ? HELM : j < 0 ? BODY : (s.of.startsWith("Wheel") ? SPIN : HOLD) + j); });
  const f: Fit = { turn: 0, scale: 1, move: [0, 0, 0], wheels, part, size: [0, 1, 2].map((k) => whole.hi[k] - whole.lo[k]) as V3, helm: h && { at: [0, 1, 2].map((k) => (h.lo[k] + h.hi[k]) / 2) as V3, axle: [-0.9131, 0.4078, 0] }, cams: { tcam: [0, 0], rear: [0, 0], nose: [0, 0] } };
  f.cams = views(shapes, f);
  return f;
}

/** How high the car stands over its last few centimetres at one end: the rear wing gives the tail away. */
function tall(bits: Bit[], mid: V3, end: number) {
  let top = 0;
  for (const b of bits) if (((end > 0 ? b.hi[0] : b.lo[0]) - mid[0]) * end > 2.35 && b.hi[0] - b.lo[0] < 1.2) top = Math.max(top, b.hi[1] - mid[1]);
  return top;
}

/** A point of the file in car space. */
export function toCar(f: Fit, x: number, y: number, z: number, out: V3 = [0, 0, 0]): V3 {
  const [a, b] = turned(f.turn, x, z);
  out[0] = a * f.scale + f.move[0]; out[1] = y * f.scale + f.move[1]; out[2] = b * f.scale + f.move[2];
  return out;
}
/** A direction of the file in car space. */
export function toCarDir(f: Fit, x: number, y: number, z: number, out: V3 = [0, 0, 0]): V3 { const [a, b] = turned(f.turn, x, z); out[0] = a; out[1] = y; out[2] = b; return out; }
