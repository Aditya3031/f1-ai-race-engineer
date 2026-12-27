/**
 * node scripts/car/keep.mjs <file>: the parts of the first model that the Blender car keeps
 * (halo, driver, headrest, steering wheel), at three levels of detail, as JSON.
 */
import { writeFileSync } from "node:fs";
import { buildLevel, Z } from "./shape.mjs";
const want = new Set([Z.halo, Z.helmet, Z.suit, Z.screen, Z.satin]);
const levels = [0, 1, 2].map((l) => {
  const { body: m } = buildLevel(l), at = new Map(), o = { pos: [], nor: [], zone: [], kind: [], weight: [], idx: [] };
  for (let i = 0; i < m.idx.length; i += 3) {
    const t = [m.idx[i], m.idx[i + 1], m.idx[i + 2]], z = m.zone[t[0]], x = (m.pos[t[0] * 3] + m.pos[t[1] * 3] + m.pos[t[2] * 3]) / 3;
    if (!want.has(z) || (z === Z.satin && (x > 0.6 || x < -0.4))) continue;
    for (const v of t) {
      if (!at.has(v)) {
        at.set(v, o.zone.length);
        for (let k = 0; k < 3; k++) { o.pos.push(+m.pos[v * 3 + k].toFixed(5)); o.nor.push(+m.nor[v * 3 + k].toFixed(3)); }
        o.zone.push(m.zone[v]); o.kind.push(m.kind[v]); o.weight.push(+(+m.weight[v]).toFixed(3));
      }
      o.idx.push(at.get(v));
    }
  }
  return o;
});
writeFileSync(process.argv[2], JSON.stringify(levels));
console.log(levels.map((l) => l.idx.length / 3).join(" "), "triangles");
