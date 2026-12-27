/**
 * node scripts/car/skin.mjs <file>: where the outer skin is, for the livery painter.
 * Raw float32 pairs (y, z), 160 angles (straight down to straight up) for each of 550 stations.
 */
import { writeFileSync } from "node:fs";
import { clamp, step01 } from "./kernel.mjs";
import { outer } from "./shape.mjs";

/** Height of the axis the paint is wrapped around. Same formula in frontend .../engine/carlook.ts */
export const axis = (x) => 0.42 - 0.165 * step01(1, 2.9, x) - 0.09 * step01(-1.8, -2.15, x);
const W = 550, H = 160, out = new Float32Array(W * H * 2);
for (let i = 0; i < W; i++) for (let j = 0; j < H; j++) {
  const x = clamp(-2.5 + (5.5 * (i + 0.5)) / W, -2.41, 2.94), a = ((j + 0.5) / H) * Math.PI;
  out.set(outer(x, a, axis(x)), (j * W + i) * 2);
}
writeFileSync(process.argv[2], out);
