/**
 * node scripts/car/pack.mjs <folder>: what scripts/car/blender/export.py wrote there
 *   car.raw   -> frontend/public/replay/car/car.bin.gz
 *   skin.f32  -> scripts/car/skin.bin.gz, for paint_liveries.py
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { pack } from "./kernel.mjs";

const from = process.argv[2], b = readFileSync(`${from}/car.raw`), hl = b.readUInt32LE(0), parts = {};
let o = 4 + hl;
const take = (T, n) => { const a = new T(b.buffer.slice(b.byteOffset + o, b.byteOffset + o + n * 4)); o += n * 4; return a; };
for (const [name, n, ni] of JSON.parse(b.subarray(4, 4 + hl).toString())) {
  const f = (k) => take(Float32Array, n * k);
  parts[name] = { count: n, pos: f(3), nor: f(3), zone: f(1), ao: f(1), kind: f(1), weight: f(1), mask: f(1), idx: take(Uint32Array, ni) };
}
const out = new URL("../../frontend/public/replay/car/", import.meta.url), raw = pack(parts), gz = gzipSync(raw, { level: 9 });
mkdirSync(fileURLToPath(out), { recursive: true });
writeFileSync(new URL("car.bin.gz", out), gz);
// (y, z) in 1/5000 m, 160 angles x 550 stations, each row as differences
const s = readFileSync(`${from}/skin.f32`), S = new Float32Array(s.buffer.slice(s.byteOffset, s.byteOffset + s.length)), D = new Int16Array(S.length);
for (let k = 0; k < 2; k++) for (let j = 0; j < 160; j++) for (let i = 0, last = 0; i < 550; i++) { const q = Math.round(S[(j * 550 + i) * 2 + k] * 5000); D[(k * 160 + j) * 550 + i] = q - last; last = q; }
writeFileSync(new URL("skin.bin.gz", import.meta.url), gzipSync(Buffer.from(D.buffer), { level: 9 }));
console.log(`raw ${(raw.length / 1e6).toFixed(2)} MB, file ${(gz.length / 1e3).toFixed(0)} kB`);
