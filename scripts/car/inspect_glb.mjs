/**
 * What is inside a car model: size, parts, materials, textures, licence, and
 * whether its wheels can turn on their own.
 *
 *   node scripts/car/inspect_glb.mjs <file.glb> [...]
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const mul = (a, b) => Array.from({ length: 16 }, (_, i) => { const c = i >> 2, r = i & 3; return a[r] * b[c * 4] + a[r + 4] * b[c * 4 + 1] + a[r + 8] * b[c * 4 + 2] + a[r + 12] * b[c * 4 + 3]; });
const local = (n) => {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], [a, b, c] = n.scale ?? [1, 1, 1], [p, q, r] = n.translation ?? [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0, 2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0, 2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0, p, q, r, 1];
};
const pixels = (b) => {
  if (b[0] === 0x89) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.toString("latin1", 8, 12) === "WEBP") return ["webp", "?"];
  for (let i = 2; i + 9 < b.length;) { if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1]; if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + b.readUInt16BE(i + 2); }
  return ["?", "?"];
};

for (const file of process.argv.slice(2)) {
  const raw = readFileSync(file), jl = raw.readUInt32LE(12), g = JSON.parse(raw.toString("utf8", 20, 20 + jl)), bin = raw.subarray(28 + jl);
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], parts = [];
  let tris = 0, depth = 0;
  const walk = (i, m, d) => {
    const n = g.nodes[i], w = mul(m, local(n));
    depth = Math.max(depth, d);
    if (n.mesh !== undefined) {
      const a = [1e9, 1e9, 1e9], b = [-1e9, -1e9, -1e9];
      let t = 0;
      for (const p of g.meshes[n.mesh].primitives) {
        const acc = g.accessors[p.attributes.POSITION];
        t += (p.indices === undefined ? acc.count : g.accessors[p.indices].count) / 3;
        for (let k = 0; k < 8; k++) {
          const v = [0, 1, 2].map((j) => (k >> j) & 1 ? acc.max[j] : acc.min[j]);
          for (let j = 0; j < 3; j++) { const x = w[j] * v[0] + w[j + 4] * v[1] + w[j + 8] * v[2] + w[j + 12]; a[j] = Math.min(a[j], x); b[j] = Math.max(b[j], x); lo[j] = Math.min(lo[j], x); hi[j] = Math.max(hi[j], x); }
        }
      }
      tris += t;
      parts.push({ name: n.name ?? g.meshes[n.mesh].name ?? "", t, size: b.map((x, j) => x - a[j]), mid: b.map((x, j) => (x + a[j]) / 2) });
    }
    for (const c of n.children ?? []) walk(c, w, d + 1);
  };
  for (const r of g.scenes[g.scene ?? 0].nodes) walk(r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 1);
  const size = hi.map((x, j) => x - lo[j]), long = size.indexOf(Math.max(...size)), L = size[long], unit = L > 50 ? L / 5.6 : L > 20 ? 10 : 1;
  // a wheel is a part about as long as it is tall, near a corner of the car, 60-80 cm across on a 5.6 m car
  const k = 5.6 / L, wheels = parts.filter((p) => { const s = p.size.map((x) => x * k), up = 1, a = s[long], b = s[up]; return Math.abs(a - b) < 0.06 && a > 0.55 && a < 0.85; });
  const named = (re) => parts.filter((p) => re.test(p.name)).length;
  const tex = (g.images ?? []).map((im) => { const v = g.bufferViews[im.bufferView]; return pixels(bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength)); });
  const most = tex.reduce((a, t) => Math.max(a, +t[0] || 0), 0), mats = g.materials ?? [], has = (f) => mats.filter(f).length;
  console.log(`\n${basename(file)}  ${(raw.length / 1e6).toFixed(1)} MB`);
  console.log(`  licence   ${g.asset?.extras?.license ?? "none stated"}  by ${g.asset?.extras?.author ?? "?"}`);
  console.log(`  geometry  ${Math.round(tris).toLocaleString("en")} triangles in ${parts.length} parts, tree depth ${depth}, ${(g.animations ?? []).length} animations, ${(g.skins ?? []).length} skins`);
  console.log(`  size      ${size.map((x) => x.toFixed(2)).join(" x ")} (longest axis ${"xyz"[long]}, unit about 1/${unit.toFixed(0)} m)`);
  console.log(`  materials ${mats.length}: ${has((m) => m.pbrMetallicRoughness?.baseColorTexture)} with colour maps, ${has((m) => m.normalTexture)} normal, ${has((m) => m.pbrMetallicRoughness?.metallicRoughnessTexture)} rough/metal, ${has((m) => m.occlusionTexture)} occlusion`);
  console.log(`  textures  ${tex.length}, largest ${most || "-"} px`);
  console.log(`  wheels    ${wheels.length} separate round parts (${wheels.slice(0, 4).map((w) => w.name).join(", ")}); named: wheel/tyre ${named(/wheel|tyre|tire|rim/i)}, steering ${named(/steer/i)}, suspension ${named(/susp|wishbone|arm|rod/i)}, brake ${named(/brake|disc|calip/i)}, halo ${named(/halo/i)}, wing ${named(/wing|flap/i)}`);
  console.log(`  names     ${parts.slice().sort((a, b) => b.t - a.t).slice(0, 7).map((p) => `${p.name.slice(0, 34)} ${Math.round(p.t)}`).join(" | ")}`);
}
