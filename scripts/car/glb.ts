/** Reads the geometry and plain material values of a .glb file in Node. Textures are left out. */
import { readFileSync } from "node:fs";

export interface Raw { pos: Float32Array; nor: Float32Array | null; uv: Float32Array | null; idx: Uint32Array; material: number; name: string }
type M4 = number[];
const mul = (a: M4, b: M4) => Array.from({ length: 16 }, (_, i) => { const c = i >> 2, r = i & 3; return a[r] * b[c * 4] + a[r + 4] * b[c * 4 + 1] + a[r + 8] * b[c * 4 + 2] + a[r + 12] * b[c * 4 + 3]; });
const local = (n: any): M4 => {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], [a, b, c] = n.scale ?? [1, 1, 1], [p, q, r] = n.translation ?? [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0, 2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0, 2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0, p, q, r, 1];
};

export function readGlb(file: string): { shapes: Raw[]; materials: any[]; extras: any } {
  const raw = readFileSync(file), jl = raw.readUInt32LE(12), g = JSON.parse(raw.toString("utf8", 20, 20 + jl)), base = raw.byteOffset + 28 + jl, buf = raw.buffer, shapes: Raw[] = [];
  const floats = (id: number, w: number) => {
    const a = g.accessors[id], v = g.bufferViews[a.bufferView], step = (v.byteStride ?? w * 4) / 4, src = new Float32Array(buf.slice(base + (v.byteOffset ?? 0) + (a.byteOffset ?? 0), base + (v.byteOffset ?? 0) + (a.byteOffset ?? 0) + ((a.count - 1) * step + w) * 4));
    if (step === w) return src;
    const out = new Float32Array(a.count * w);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < w; k++) out[i * w + k] = src[i * step + k];
    return out;
  };
  const whole = (id: number) => { const a = g.accessors[id], v = g.bufferViews[a.bufferView], T = a.componentType === 5125 ? Uint32Array : a.componentType === 5123 ? Uint16Array : Uint8Array, o = base + (v.byteOffset ?? 0) + (a.byteOffset ?? 0); return Uint32Array.from(new T(buf.slice(o, o + a.count * T.BYTES_PER_ELEMENT))); };
  const walk = (i: number, m: M4) => {
    const n = g.nodes[i], w = mul(m, local(n));
    if (n.mesh !== undefined) for (const p of g.meshes[n.mesh].primitives) {
      const src = floats(p.attributes.POSITION, 3), nor = p.attributes.NORMAL === undefined ? null : floats(p.attributes.NORMAL, 3), pos = new Float32Array(src.length);
      const flip = w[0] * (w[5] * w[10] - w[6] * w[9]) - w[4] * (w[1] * w[10] - w[2] * w[9]) + w[8] * (w[1] * w[6] - w[2] * w[5]) < 0;
      for (let k = 0; k < src.length; k += 3) for (let j = 0; j < 3; j++) pos[k + j] = w[j] * src[k] + w[j + 4] * src[k + 1] + w[j + 8] * src[k + 2] + w[j + 12];
      if (nor) for (let k = 0; k < nor.length; k += 3) { const v = [0, 1, 2].map((j) => w[j] * nor[k] + w[j + 4] * nor[k + 1] + w[j + 8] * nor[k + 2]), l = Math.hypot(...v) || 1; for (let j = 0; j < 3; j++) nor[k + j] = v[j] / l; }
      const idx = p.indices === undefined ? Uint32Array.from({ length: pos.length / 3 }, (_, k) => k) : whole(p.indices);
      if (flip) for (let k = 0; k < idx.length; k += 3) { const t = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = t; }
      shapes.push({ pos, nor, uv: p.attributes.TEXCOORD_0 === undefined ? null : floats(p.attributes.TEXCOORD_0, 2), idx, material: p.material ?? -1, name: n.name ?? "" });
    }
    for (const c of n.children ?? []) walk(c, w);
  };
  for (const r of g.scenes[g.scene ?? 0].nodes) walk(r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  return { shapes, materials: g.materials ?? [], extras: g.asset?.extras ?? {} };
}
