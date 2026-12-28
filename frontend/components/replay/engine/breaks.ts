/**
 * Where a car comes apart. The model is one piece of bodywork; this cuts it along the
 * lines at which a real one breaks: the front wing beside the nose, the nose at the
 * front bulkhead, the rear wing off its pylon. Triangles that lie across a line are
 * divided, and the open ends are closed with broken carbon. Which parts are still there
 * is decided per car in the vertex shader.
 *
 * Car space: +x forward, +y up, +z right.
 */
import * as THREE from "three";
import type { CarLevel } from "./car";

/** parts, in the order of the bits in lib/game/damage: left and right half of the front wing, nose, rear wing */
export const PART = { body: 0, wingL: 1, wingR: 2, nose: 3, rear: 4 } as const;
/** open ends that only show once something has gone: on the body behind the nose, on the nose beside either wing half */
const STUMP = 5, STUMP_L = 6;
/** the nose comes off here, the wing this far from the middle */
export const BULKHEAD = 2.15, WING_AT = 0.21;
/** zone of the cut faces in carlook.ts */
const TORN = 15;

type Arr = Float32Array | Int8Array | Uint8Array;
export interface Raw { /** positions first */ attrs: { array: Arr; size: number }[]; idx: ArrayLike<number> }
/** the closed end of a part: a flat face with its outline's points */
export interface Cap { part: number; pos: number[]; nor: [number, number, number]; idx: number[] }
export interface Cut { attrs: Raw["attrs"]; count: number; /** triangles of each part */ tris: number[][]; caps: Cap[]; /** height and side of every point on the line where the nose came off */ rim: [number, number][] }

/** One divided surface. `rear` says which connected bits of the car, given by their size, belong to the rear wing; only those wholly behind `aft` are asked about. */
export function cut(raw: Raw, rear: (lo: number[], hi: number[], first: number) => boolean, front = BULKHEAD, aft = -1.75): Cut {
  const n0 = raw.attrs[0].array.length / raw.attrs[0].size, extra: number[][] = raw.attrs.map(() => []);
  let n = n0;
  const get = (a: number, i: number, c: number) => { const { array, size } = raw.attrs[a]; return i < n0 ? array[i * size + c] : extra[a][(i - n0) * size + c]; };
  const at = (i: number, c: number) => get(0, i, c);
  const seam = new Map<string, number>();
  /** the point where the edge i-j meets a plane */
  const between = (i: number, j: number, c: number, v: number) => {
    if (i > j) [i, j] = [j, i];
    const key = `${i}/${j}/${c}/${v}`, was = seam.get(key);
    if (was !== undefined) return was;
    const f = (v - at(i, c)) / (at(j, c) - at(i, c));
    raw.attrs.forEach((a, k) => { for (let q = 0; q < a.size; q++) { const p = get(k, i, q), r = get(k, j, q); extra[k].push(a.array instanceof Float32Array ? p + (r - p) * f : Math.round(p + (r - p) * f)); } });
    extra[0][(n - n0) * raw.attrs[0].size + c] = v;
    seam.set(key, n);
    return n++;
  };
  /** Divide triangles at a plane: those with a larger coordinate, those with a smaller one, and the line between them. */
  const divide = (tris: number[], c: number, v: number) => {
    const over: number[] = [], under: number[] = [], line: [number, number][] = [];
    for (let t = 0; t < tris.length; t += 3) {
      const p = [tris[t], tris[t + 1], tris[t + 2]], d = p.map((i) => at(i, c) - v);
      if (d.every((x) => x >= 0)) { over.push(...p); continue; }
      if (d.every((x) => x <= 0)) { under.push(...p); continue; }
      const A: number[] = [], B: number[] = [], ends: number[] = [];
      for (let k = 0; k < 3; k++) {
        const j = (k + 1) % 3;
        if (d[k] >= 0) A.push(p[k]);
        if (d[k] <= 0) B.push(p[k]);
        if (d[k] === 0) ends.push(p[k]);
        if (d[k] * d[j] < 0) { const m = between(p[k], p[j], c, v); A.push(m); B.push(m); ends.push(m); }
      }
      for (let k = 2; k < A.length; k++) over.push(A[0], A[k - 1], A[k]);
      for (let k = 2; k < B.length; k++) under.push(B[0], B[k - 1], B[k]);
      if (ends.length === 2) line.push([ends[0], ends[1]]);
    }
    return { over, under, line };
  };

  // always the same dice, so every part is torn the same way each time
  let seed = 7;
  const dice = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const { wing, rest } = tail(raw, rear, aft), nose = divide(rest, 0, front), right = divide(nose.over, 2, WING_AT), left = divide(right.under, 2, -WING_AT);
  const caps: Cap[] = [];
  const close = (line: [number, number][], axis: 0 | 2, side: number, part: number) => {
    const pos: number[] = [], idx: number[] = [];
    for (const loop of loops(line, at)) {
      const flat = loop.map((i) => new THREE.Vector2(axis === 0 ? at(i, 2) : at(i, 0), at(i, 1))), base = pos.length / 3;
      for (const i of loop) pos.push(at(i, 0), at(i, 1), at(i, 2));
      for (const f of THREE.ShapeUtils.triangulateShape(flat, [])) idx.push(...f.map((k) => base + k));
    }
    // all of them have to face the same way
    for (let t = 0; t < idx.length; t += 3) {
      const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]].map((i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]), u = b.map((x, k) => x - a[k]), w = c.map((x, k) => x - a[k]);
      const face = axis === 0 ? u[1] * w[2] - u[2] * w[1] : u[0] * w[1] - u[1] * w[0];
      if (face * side < 0) { const x = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = x; }
    }
    if (!idx.length) return;
    for (const loop of loops(line, at)) splinter(loop.map((i) => [at(i, 0), at(i, 1), at(i, 2)]), axis, side, pos, idx, dice);
    caps.push({ part, pos, nor: axis === 0 ? [side, 0, 0] : [0, 0, side], idx });
  };
  close(nose.line, 0, 1, STUMP);
  close(nose.line, 0, -1, 10 + PART.nose);
  close(right.line, 2, 1, STUMP_L + 1);
  close(right.line, 2, -1, 10 + PART.wingR);
  close(left.line, 2, -1, STUMP_L);
  close(left.line, 2, 1, 10 + PART.wingL);
  const attrs = raw.attrs.map(({ array, size }, k) => { const out = new (array.constructor as new (n: number) => Arr)(n * size); out.set(array); out.set(extra[k], n0 * size); return { array: out, size }; });
  return { attrs, count: n, tris: [nose.under, left.under, right.over, left.over, wing], caps, rim: nose.line.flat().map((i) => [at(i, 1), at(i, 2)]) };
}

/** Teeth of torn carbon all round an open end, seen from both sides. */
export function splinter(loop: number[][], axis: 0 | 2, side: number, pos: number[], idx: number[], dice: () => number) {
  const mid = [0, 1, 2].map((c) => loop.reduce((s, p) => s + p[c], 0) / loop.length);
  let from = loop[0], gone = 0;
  for (let k = 1; k <= loop.length && gone < 160; k++) {
    const to = loop[k % loop.length], long = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    if (long < 0.012 + 0.016 * dice()) continue;
    // long straight edges get several
    for (let n = Math.max(1, Math.round(long / 0.035)), q = 0; q < n; q++, gone++) {
      const a = from.map((v, c) => v + ((to[c] - v) * q) / n), b = from.map((v, c) => v + ((to[c] - v) * (q + 1)) / n), out = 0.012 + 0.06 * dice() ** 2, in_ = 0.3 * dice() - 0.08, f = 0.2 + 0.6 * dice(), base = pos.length / 3;
      const tip = a.map((v, c) => { const e = v + (b[c] - v) * f; return c === axis ? e + side * out : e + (mid[c] - e) * in_; });
      pos.push(...a, ...b, ...tip);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 1);
    }
    from = to;
  }
}

/** Sorts out the connected bits that make up the rear wing. */
function tail(raw: Raw, rear: (lo: number[], hi: number[], first: number) => boolean, aft: number) {
  const { array: P, size: S } = raw.attrs[0], I = raw.idx, n = P.length / S, up = new Int32Array(n), wing: number[] = [], rest: number[] = [];
  for (let i = 0; i < n; i++) up[i] = i;
  const find = (i: number) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  const same = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const k = ((Math.round(P[i * S] * 2000) + 8000) * 16384 + Math.round(P[i * S + 1] * 2000) + 8000) * 16384 + Math.round(P[i * S + 2] * 2000) + 8000, o = same.get(k);
    if (o === undefined) same.set(k, i); else up[find(i)] = find(o);
  }
  for (let t = 0; t < I.length; t += 3) { up[find(I[t])] = find(I[t + 1]); up[find(I[t + 1])] = find(I[t + 2]); }
  const bits = new Map<number, { lo: number[]; hi: number[] }>();
  for (let t = 0; t < I.length; t++) {
    const r = find(I[t]);
    let b = bits.get(r);
    if (!b) bits.set(r, (b = { lo: [9, 9, 9], hi: [-9, -9, -9] }));
    for (let c = 0; c < 3; c++) { const v = P[I[t] * S + c]; if (v < b.lo[c]) b.lo[c] = v; if (v > b.hi[c]) b.hi[c] = v; }
  }
  const mine = new Map([...bits].map(([r, b]) => [r, b.hi[0] < aft && rear(b.lo, b.hi, r)]));
  for (let t = 0; t < I.length; t += 3) (mine.get(find(I[t])) ? wing : rest).push(I[t], I[t + 1], I[t + 2]);
  return { wing, rest };
}

/** Joins the pieces of a cut into closed outlines. */
function loops(line: [number, number][], at: (i: number, c: number) => number) {
  const key = (i: number) => `${Math.round(at(i, 0) * 4000)},${Math.round(at(i, 1) * 4000)},${Math.round(at(i, 2) * 4000)}`, next = new Map<string, { to: string; i: number; used: boolean }[]>(), out: number[][] = [];
  const add = (a: number, b: number) => { const k = key(a); next.set(k, [...(next.get(k) ?? []), { to: key(b), i: a, used: false }]); };
  for (const [a, b] of line) if (key(a) !== key(b)) { add(a, b); add(b, a); }
  for (const [start, ways] of next) for (const first of ways) {
    if (first.used) continue;
    const loop: number[] = [];
    let k = start, w: { to: string; i: number; used: boolean } | undefined = first;
    while (w && !w.used && loop.length < 4000) {
      w.used = true;
      loop.push(w.i);
      // the same stretch the other way round is spent as well
      const back = next.get(w.to)?.find((x) => !x.used && x.to === k);
      if (back) back.used = true;
      k = w.to;
      w = next.get(k)?.find((x) => !x.used);
    }
    if (k === start && loop.length > 2) out.push(loop);
  }
  return out;
}

/** a rear wing by its shape: high up, or low and wide */
export const wingLike = (lo: number[], hi: number[]) => hi[1] > 0.6 || (lo[1] >= 0.34 && Math.max(hi[2], -lo[2]) > 0.4);

export interface Broken extends CarLevel { /** each part on its own, with its broken end, in the order of PART */ loose: (THREE.BufferGeometry | null)[] }

/** The usual car, ready to come apart. */
export function breakable(g: CarLevel): Broken {
  const src = (b: THREE.BufferGeometry): Raw => ({ attrs: ["position", "normal", "aD"].map((k) => { const a = b.getAttribute(k) as THREE.BufferAttribute; return { array: a.array as Arr, size: a.itemSize }; }), idx: b.index!.array });
  const from = src(g.body), D = from.attrs[2].array, c = cut(from, (lo, hi, i) => D[i * 4] < 32 && wingLike(lo, hi));
  // points used by several parts are given to each of them
  const build = (groups: { tris: number[]; part: number }[], caps: Cap[], more?: Raw) => {
    const pos: number[] = [], nor: number[] = [], dat: number[] = [], own: number[] = [], idx: number[] = [];
    const take = (attrs: Raw["attrs"], tris: ArrayLike<number>, part: number) => {
      const seen = new Map<number, number>(), [P, N, A] = attrs.map((a) => a.array);
      for (let t = 0; t < tris.length; t++) {
        const i = tris[t];
        let to = seen.get(i);
        if (to === undefined) { seen.set(i, (to = pos.length / 3)); pos.push(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); nor.push(N[i * 4], N[i * 4 + 1], N[i * 4 + 2], 0); dat.push(A[i * 4], A[i * 4 + 1], A[i * 4 + 2], A[i * 4 + 3]); own.push(part, 0, 0, 0); }
        idx.push(to);
      }
    };
    for (const { tris, part } of groups) take(c.attrs, tris, part);
    if (more) take(more.attrs, more.idx, PART.rear);
    for (const k of caps) {
      const base = pos.length / 3;
      for (let i = 0; i < k.pos.length; i += 3) { pos.push(k.pos[i], k.pos[i + 1], k.pos[i + 2]); nor.push(...k.nor.map((v) => v * 127), 0); dat.push(TORN, 150, 0, 0); own.push(k.part > 9 ? k.part - 10 : k.part, 0, 0, 0); }
      for (const i of k.idx) idx.push(base + i);
    }
    const o = new THREE.BufferGeometry();
    o.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
    o.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(nor), 4, true));
    o.setAttribute("aD", new THREE.BufferAttribute(new Uint8Array(dat), 4));
    o.setAttribute("aP", new THREE.BufferAttribute(new Uint8Array(own), 4));
    return o.setIndex(new THREE.BufferAttribute(pos.length / 3 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), 1));
  };
  const flap = src(g.flap), f = g.flap.clone(), n = flap.attrs[0].array.length / 3;
  f.setAttribute("aP", new THREE.BufferAttribute(new Uint8Array(n * 4).map((_, i) => (i % 4 ? 0 : PART.rear)), 4));
  return {
    ...g, flap: f, body: build(c.tris.map((tris, part) => ({ tris, part })), c.caps.filter((k) => k.part < 10)),
    loose: [null, ...[1, 2, 3, 4].map((part) => build([{ tris: c.tris[part], part }], c.caps.filter((k) => k.part === 10 + part || (part === PART.nose && k.part >= STUMP_L && k.part < 10)), part === PART.rear ? flap : undefined))],
  };
}

/** Per car: which parts are gone (bits), the halves of the front wing, nose and rear wing, floor and engine; two of those to a number. */
export const twice = (a: number, b: number) => Math.round(Math.max(0, Math.min(1, a)) * 100) + Math.max(0, Math.min(1, b)) * 0.99;

/** The same rule for the picture and for the shadow: gone parts shrink to nothing, damaged ones are bent. */
export const BREAKS = /* glsl */ `
  attribute vec4 aP, iD;
  bool off(float k){ return mod(floor(iD.x / exp2(k) + 0.01), 2.0) > 0.5; }
  /** how badly the part a point belongs to is hurt, 0..1 */
  float hurtOf(){ float k = floor(aP.x + 0.5); return 1.0 - (k < 0.5 ? floor(iD.w) * 0.01 : k < 1.5 ? floor(iD.y) * 0.01 : k < 2.5 ? fract(iD.y) * 1.0101 : k < 3.5 || k > 4.5 ? floor(iD.z) * 0.01 : fract(iD.z) * 1.0101); }
  void breaks(inout vec3 p){
    float k = floor(aP.x + 0.5), kind = floor(aD.x / 32.0 + 0.001);
    // an upright goes with its wheel
    if (kind > 4.5 && off((kind < 5.5 ? 4.0 : 6.0) + (p.z > 0.0 ? 1.0 : 0.0))) { p = vec3(0.0, 0.4, 0.0); return; }
    if (k < 0.5) return;
    if (k < 4.5 ? off(k - 1.0) : k < 5.5 ? !off(2.0) : (!off(k - 6.0) || off(2.0))) { p = vec3(0.0, 0.4, 0.0); return; }
    float h = hurtOf();
    if (k > 4.5 && k < 5.5) return;
    if (k > 3.5 && k < 4.5) {
      // leans back on its pylon and to one side
      vec2 q = p.xy - vec2(-1.95, 0.40); float a = 0.42 * h; p.xy = vec2(-1.95, 0.40) + vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a));
      p.y -= p.z * 0.26 * h; p.x += 0.05 * h * sin(p.z * 9.0);
      return;
    }
    if (k < 2.5) {
      float s = k < 1.5 ? -1.0 : 1.0, out_ = max(0.0, p.z * s - ${WING_AT});
      p.x -= out_ * out_ * 0.55 * h + 0.04 * h * sin(p.z * 21.0); p.y += h * (0.05 * sin(p.z * 14.0 + p.x * 9.0) - 0.12 * out_ + 0.22 * out_ * out_);
      p.y = max(p.y, 0.02);
    }
    float c = 1.0 - floor(iD.z) * 0.01, along = max(0.0, p.x - ${BULKHEAD});
    p.x -= along * along * 0.42 * c; p.y += c * along * (0.05 * sin(p.x * 31.0) - 0.05); p.z += c * along * (0.10 + 0.04 * sin(p.x * 43.0));
  }`;

/** What casts a car's shadow: the same shape as what is seen. */
export function breakShadow() {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\nattribute vec4 aD;${BREAKS}`).replace("#include <begin_vertex>", "vec3 transformed = position; breaks(transformed);"); };
  m.customProgramCacheKey = () => "car-breaks";
  return m;
}
