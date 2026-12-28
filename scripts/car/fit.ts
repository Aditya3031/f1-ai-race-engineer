/** What the game's garage finds out about car files: node server/build.mjs run scripts/car/fit.ts <file.glb> [...] */
import { basename } from "node:path";
import { fit } from "@/components/game/own/rig";
import { readGlb } from "./glb";

for (const file of process.argv.slice(2)) {
  const { shapes, materials } = readGlb(file), t = performance.now(), f = fit(shapes), ms = performance.now() - t, n = (v: number) => v.toFixed(3);
  console.log(`\n${basename(file)}: ${Math.round(shapes.reduce((a, s) => a + s.idx.length / 3, 0))} triangles, read in ${ms.toFixed(0)} ms, ${f.size.map((v) => v.toFixed(2)).join(" x ")} m, scale ${n(f.scale)}, turned ${f.turn}`);
  if (!f.wheels) { console.log("  no wheels found"); continue; }
  f.wheels.forEach((w, j) => console.log(`  ${["FL", "FR", "RL", "RR"][j]} at ${w.at.map(n).join(", ")}  radius ${n(w.r)}  width ${n(w.outer - w.inner)}  axle ${w.axle.map(n).join(", ")}`));
  console.log("  steering wheel", f.helm?.at.map(n).join(", "), " cameras", JSON.stringify(f.cams));
  const sum = new Map<string, number[]>();
  shapes.forEach((s, k) => { const name = materials[s.material]?.name ?? "?", row = sum.get(name) ?? sum.set(name, [0, 0, 0]).get(name)!; for (const p of f.part[k]) row[p === 0 ? 0 : p < 5 ? 1 : 2]++; });
  for (const [name, [b, s, h]] of sum) if (s || h) console.log(`    ${name.slice(0, 30).padEnd(30)} body ${b}, turning ${s}, carried ${h}`);
}
