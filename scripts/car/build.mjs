/** node scripts/car/build.mjs   ->  frontend/public/replay/car/car.bin.gz */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { Mesh, pack, Shade } from "./kernel.mjs";
import { buildLevel, HINGE } from "./shape.mjs";

const out = new URL("../../frontend/public/replay/car/", import.meta.url), t0 = Date.now(), log = (s) => console.log(((Date.now() - t0) / 1000).toFixed(1) + "s", s);
const levels = [0, 1, 2].map((l) => { const c = buildLevel(l); log(`level ${l}: ` + Object.entries(c).map(([k, m]) => `${k} ${m.idx.length / 3}`).join(", ")); return c; });
const [hi] = levels, moved = (m, at) => { const o = new Mesh(); o.pos = m.pos.map((v, i) => v + at[i % 3]); o.idx = m.idx; return o; };
const sh = new Shade([{ m: hi.body }, { m: moved(hi.flap, [HINGE[0], HINGE[1], 0]) }, { m: moved(hi.wheelF, [1.8, 0.36, 0.835]) }, { m: moved(hi.wheelR, [-1.8, 0.36, 0.785]) }]);
log("voxels");
const parts = {};
levels.forEach((c, l) => {
  sh.bake(c.body);
  sh.bake(c.flap, [HINGE[0], HINGE[1], 0]);
  // wheels turn, so only their own hollows may darken them
  for (const [k, w] of [["wheelF", c.wheelF], ["wheelR", c.wheelR]]) { const own = new Shade([{ m: moved(w, [0, 0.5, 0]), mirror: false }], 0.008); own.bake(w, [0, 0.5, 0], 0.2); parts[k + l] = w; }
  parts["body" + l] = c.body;
  parts["flap" + l] = c.flap;
});
log("shading");
mkdirSync(fileURLToPath(out), { recursive: true });
const raw = pack(parts), gz = gzipSync(raw, { level: 9 });
writeFileSync(new URL("car.bin.gz", out), gz);
log(`raw ${(raw.length / 1e6).toFixed(2)} MB, file ${(gz.length / 1e3).toFixed(0)} kB`);
