/**
 * node scripts/car/pack.mjs <folder>: what the scripts in blender/ wrote there
 *   car.raw, safety.raw ... -> frontend/public/replay/car/<name>.bin.gz
 *   skin.f32                -> scripts/car/skin.bin.gz, for paint_liveries.py
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { pack } from "./kernel.mjs";

const from = process.argv[2], out = new URL("../../frontend/public/replay/car/", import.meta.url);
mkdirSync(fileURLToPath(out), { recursive: true });
for (const file of readdirSync(from).filter((f) => f.endsWith(".raw"))) {
  const b = readFileSync(`${from}/${file}`), hl = b.readUInt32LE(0), parts = {};
  let o = 4 + hl;
  const take = (T, n) => { const a = new T(b.buffer.slice(b.byteOffset + o, b.byteOffset + o + n * 4)); o += n * 4; return a; };
  for (const [name, n, ni] of JSON.parse(b.subarray(4, 4 + hl).toString())) {
    const f = (k) => take(Float32Array, n * k);
    parts[name] = { count: n, pos: f(3), nor: f(3), zone: f(1), ao: f(1), kind: f(1), weight: f(1), mask: f(1), idx: take(Uint32Array, ni) };
  }
  const raw = pack(parts), gz = gzipSync(raw, { level: 9 });
  writeFileSync(new URL(file.replace(".raw", ".bin.gz"), out), gz);
  console.log(`${file}: raw ${(raw.length / 1e6).toFixed(2)} MB, file ${(gz.length / 1e3).toFixed(0)} kB`);
}
if (existsSync(`${from}/skin.f32`)) {
  // (y, z) in 1/5000 m, 160 angles x 550 stations, each row as differences
  const s = readFileSync(`${from}/skin.f32`), S = new Float32Array(s.buffer.slice(s.byteOffset, s.byteOffset + s.length)), D = new Int16Array(S.length);
  for (let k = 0; k < 2; k++) for (let j = 0; j < 160; j++) for (let i = 0, last = 0; i < 550; i++) { const q = Math.round(S[(j * 550 + i) * 2 + k] * 5000); D[(k * 160 + j) * 550 + i] = q - last; last = q; }
  writeFileSync(new URL("skin.bin.gz", import.meta.url), gzipSync(Buffer.from(D.buffer), { level: 9 }));
}
