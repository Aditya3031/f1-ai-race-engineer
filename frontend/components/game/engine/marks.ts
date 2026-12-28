/**
 * What tyres leave behind: black lines where they slide, brown ruts in grass and gravel, bright
 * scratches where a corner without a wheel drags over the road. Strips lie on the ground and darken
 * whatever is there, so shadows and light stay as they are. They fade slowly, and those made after
 * the moment on screen are not seen, which is what turning back the clock needs.
 */
import * as THREE from "three";
import { AXLE_F, AXLE_R, TRACK_F, TRACK_R } from "@/components/replay/engine/car";
import type { CarPose } from "@/components/replay/engine/field";
import { touch, type Touch, type Track } from "@/lib/game/track";
import { smoothstep } from "@/lib/replay/circuit";
import type { CarState } from "@/lib/replay/motion";

/** numbers per corner: place, across -1 .. 1, metres along, strength, kind, when */
const WIDE = 8, QUAD = 4 * WIDE;
const RUBBER = 0, EARTH = 1, STONES = 2, SCRATCH = 3;
/** a strip may be drawn as one piece for so long, m, while it runs straight */
const LONG = 5;

interface Trail { on: boolean; x: number; z: number; /** the edges at its end */ e: Float32Array; dx: number; dz: number; a: number; kind: number; quad: number; from: number; along: number; /** the ground under both edges */ l: Touch; r: Touch }
interface Ring { at: number; size: number; next: number; lo: number; hi: number }

export class Marks {
  readonly mesh: THREE.Mesh;
  private readonly data: Float32Array<ArrayBuffer>;
  private readonly buf: THREE.InterleavedBuffer;
  private readonly rings: Ring[];
  private readonly trails: Trail[];
  private readonly now = { value: 0 };

  /** `many`: strips kept in all; a third of them belongs to the car `me` */
  constructor(private readonly track: Track, cars: number, private readonly me: number, many: number) {
    const g = new THREE.BufferGeometry(), idx = new Uint32Array(many * 6), own = Math.round(many * 0.35);
    this.data = new Float32Array(many * QUAD);
    this.buf = new THREE.InterleavedBuffer(this.data, WIDE).setUsage(THREE.DynamicDrawUsage) as THREE.InterleavedBuffer;
    g.setAttribute("position", new THREE.InterleavedBufferAttribute(this.buf, 3, 0));
    g.setAttribute("aA", new THREE.InterleavedBufferAttribute(this.buf, 4, 3));
    g.setAttribute("aB", new THREE.InterleavedBufferAttribute(this.buf, 1, 7));
    for (let i = 0; i < many; i++) idx.set([0, 1, 2, 1, 3, 2].map((k) => i * 4 + k), i * 6);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.rings = [[0, own], [own, many - own]].map(([at, size]) => ({ at, size, next: 0, lo: 1e9, hi: -1 }));
    this.trails = Array.from({ length: cars * 5 }, () => ({ on: false, x: 1e9, z: 0, e: new Float32Array(6), dx: 1, dz: 0, a: 0, kind: 0, quad: -1, from: 0, along: 0, l: touch(), r: touch() }));
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6, uniforms: { uNow: this.now, uEarth: { value: track.c.biome === "desert" ? new THREE.Vector3(0.66, 0.6, 0.53) : new THREE.Vector3(0.46, 0.37, 0.27) } },
      // the road is multiplied by the colour of the mark; the alpha channel tells the picture where cars are and stays
      blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: `attribute vec4 aA; attribute float aB; varying vec3 vA; flat varying float vKind, vBorn; void main(){ vA = aA.xyz; vKind = aA.w; vBorn = aB; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uNow; uniform vec3 uEarth; varying vec3 vA; flat varying float vKind, vBorn;
        float h(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + 1.0), f.x), f.y); }
        void main(){
          float age = uNow - vBorn, a = vA.z, side = abs(vA.x), blur = fwidth(vA.y);
          if (age < 0.0 || a < 0.004) discard;
          // streaks along the way and grain in it, gone where they are too small to see
          vec2 at = vec2(vA.x, vA.y) + vBorn * vec2(3.1, 7.7);
          float streak = mix(n(at * vec2(4.5, 0.3)), 0.5, smoothstep(0.8, 3.0, blur)), grain = mix(n(at * vec2(8.0, 9.0)), 0.5, smoothstep(0.04, 0.16, blur)), edge = smoothstep(1.0, 0.72, side);
          vec3 c;
          if (vKind < 0.5) { a *= edge * (0.66 + 0.5 * streak) * (0.8 + 0.4 * grain) * (0.86 + 0.2 * side); c = vec3(0.24, 0.24, 0.25); }
          else if (vKind < 1.5) { a *= smoothstep(1.0, 0.55, side + 0.5 * (grain - 0.5)); c = mix(uEarth, uEarth * 1.45, grain); }
          else if (vKind < 2.5) { float rim = smoothstep(0.55, 0.8, side) * smoothstep(1.0, 0.86, side); a *= smoothstep(1.0, 0.8, side); c = mix(mix(vec3(0.52), vec3(0.74), grain), vec3(1.2), rim); }
          else { a *= edge * smoothstep(0.25, 0.7, streak * 0.6 + grain * 0.5); c = vec3(2.1, 2.05, 1.95); }
          // a faint line is gone after a minute or two, a black one stays for a good while
          float stays = vKind < 0.5 ? mix(70.0, 420.0, smoothstep(0.1, 0.6, vA.z)) : 600.0;
          a *= 1.0 - smoothstep(0.35 * stays, stays, age);
          gl_FragColor = vec4(mix(vec3(1.0), c, clamp(a, 0.0, 1.0)), 1.0); }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 0;
    this.mesh.name = "marks";
  }

  /** `t`: the moment on screen; `dt`: seconds since the picture before, 0 or less while nothing new happens. */
  update(cars: CarState[], poses: CarPose[], t: number, dt: number, wet: number) {
    this.now.value = t;
    if (dt <= 0) return;
    const dry = 1 - smoothstep(0.05, 0.3, wet);
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i], p = poses[i];
      if (!c.slip || !c.under || !p) continue;
      const h = c.harm, v = Math.hypot(c.vx, c.vy);
      for (let w = 0; w < 5; w++) {
        const q = this.trails[i * 5 + w];
        if (!q) continue;
        if (!c.shown || c.served) { q.on = false; q.x = 1e9; continue; }
        let a = 0, kind = RUBBER, half = 0.15, x: number, z: number;
        if (w === 4) {
          // on its side or its roof
          if (!c.quat || (c.scrape ?? 0) < 0.02) { q.on = false; q.x = 1e9; continue; }
          x = c.px; z = -c.py; half = 0.5;
          kind = c.under[0] >= 3 ? (c.under[0] === 4 ? STONES : EARTH) : SCRATCH;
          a = kind === SCRATCH ? 0.5 : 0.75;
        } else {
          if (c.quat) { q.on = false; q.x = 1e9; continue; }
          const front = w < 2, s = w % 2 ? 1 : -1, bare = !!h && !!(h.lost & (16 << w)), slip = c.slip[w], on = c.under[w];
          P.set(front ? AXLE_F : AXLE_R, 0, s * (front ? TRACK_F : TRACK_R) * (bare ? 0.72 : 1)).applyMatrix4(p.m);
          x = P.x; z = P.z;
          if (on >= 3) { kind = on === 4 ? STONES : EARTH; a = Math.max(smoothstep(0.6, 5, v), smoothstep(0.8, 2.5, slip)) * (on === 4 ? 0.85 : 0.35 + 0.45 * smoothstep(0.6, 1.4, slip)); }
          else if (bare) { kind = SCRATCH; a = smoothstep(1, 6, v); }
          else { a = dry * (on === 1 ? 0.6 : 1) * (0.16 * smoothstep(0.58, 0.92, slip) + 0.74 * smoothstep(0.92, 1.9, slip)); if (h && h.flat[w] > 0.3) a = Math.max(a, 0.4 * dry * smoothstep(2, 12, v)); }
          half = bare ? 0.045 : front ? 0.15 : 0.2;
          if (!bare && v > 1) { const b = Math.abs((c.vx * Math.cos(c.heading) + c.vy * Math.sin(c.heading)) / v); half = half * b + 0.1 * Math.sqrt(1 - Math.min(1, b * b)); }
        }
        this.lay(q, i === this.me ? this.rings[0] : this.rings[1], x, z, a, kind, half, t);
      }
    }
    for (const r of this.rings) if (r.hi >= r.lo) { this.buf.addUpdateRange((r.at + r.lo) * QUAD, (r.hi - r.lo + 1) * QUAD); this.buf.needsUpdate = true; r.lo = 1e9; r.hi = -1; }
  }

  private lay(q: Trail, r: Ring, x: number, z: number, a: number, kind: number, half: number, t: number) {
    const dx = x - q.x, dz = z - q.z, d = Math.hypot(dx, dz);
    if (d < 0.1) return;
    const far = d > 14, fresh = !q.on || far || kind !== q.kind;
    if (far || (a < 0.015 && (!q.on || q.a < 0.015))) { q.on = false; q.x = x; q.z = z; q.a = 0; return; }
    const ux = dx / d, uz = dz / d, sx = -uz * half, sz = ux * half, { e } = q, up = kind === EARTH || kind === STONES ? 0.045 : 0.012, high = (px: number, pz: number, o: Touch) => this.track.probe(px, -pz, o).z + up;
    if (fresh) {
      e[0] = q.x + sx; e[2] = q.z + sz; e[3] = q.x - sx; e[5] = q.z - sz;
      e[1] = high(e[0], e[2], q.l); e[4] = high(e[3], e[5], q.r);
      q.along = 0; q.a = 0; q.quad = -1;
    }
    // straight on: the last piece grows instead of a new one being laid
    const grows = !fresh && q.quad >= 0 && ux * q.dx + uz * q.dz > 0.9998 && q.along + d - q.from < LONG && Math.abs(a - q.a) < 0.08;
    if (!grows) {
      const k = r.next;
      r.next = (k + 1) % r.size;
      // whoever still draws on this piece begins a new one
      for (const o of this.trails) if (o !== q && o.quad === r.at + k) o.quad = -1;
      q.quad = r.at + k;
      q.from = q.along;
      this.edge(q.quad, 0, e, q.along, q.a, kind, t);
      q.dx = ux; q.dz = uz;
    }
    e[0] = x + sx; e[2] = z + sz; e[1] = high(e[0], e[2], q.l); e[3] = x - sx; e[5] = z - sz; e[4] = high(e[3], e[5], q.r);
    q.along += d;
    this.edge(q.quad, 1, e, q.along, a, kind, grows ? this.data[q.quad * QUAD + 7] : t);
    const k = q.quad - r.at;
    r.lo = Math.min(r.lo, k); r.hi = Math.max(r.hi, k);
    q.on = true; q.x = x; q.z = z; q.a = a; q.kind = kind;
  }
  /** both corners at one end of a piece */
  private edge(quad: number, end: number, e: Float32Array, along: number, a: number, kind: number, t: number) {
    const o = quad * QUAD + end * 2 * WIDE;
    this.data.set([e[0], e[1], e[2], -1, along, a, kind, t, e[3], e[4], e[5], 1, along, a, kind, t], o);
  }

  /** The race goes on from the moment t: what was laid after it has never been. */
  forget(t: number) {
    const { data } = this;
    for (let o = 0; o < data.length; o += QUAD) if (data[o + 7] > t) for (let k = 0; k < 4; k++) data[o + k * WIDE + 5] = 0;
    for (const q of this.trails) { q.on = false; q.x = 1e9; q.quad = -1; }
    this.buf.clearUpdateRanges();
    this.buf.needsUpdate = true;
  }

  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
const P = new THREE.Vector3();
