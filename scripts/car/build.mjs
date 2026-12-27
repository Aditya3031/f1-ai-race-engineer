/**
 * node scripts/car/build.mjs <blender program>
 *
 * Draws the car and packs it for the replay and the game. The bodywork, wings, floor,
 * suspension and wheels are modelled by the Python files in blender/ (made with Blender 5.3);
 * halo, driver, headrest and steering wheel come from shape.mjs. Run paint_liveries.py after it.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url)), dir = mkdtempSync(join(tmpdir(), "car-")), keep = join(dir, "keep.json");
const run = (program, args) => { const r = spawnSync(program, args, { stdio: "inherit", env: { ...process.env, CAR_KEEP: keep, PYTHONDONTWRITEBYTECODE: "1" } }); if (r.status !== 0) throw new Error(`${program} failed`); };
try {
  run(process.execPath, [join(here, "keep.mjs"), keep]);
  run(process.argv[2] ?? "blender", ["--background", "--factory-startup", "--python-exit-code", "1", "--python", join(here, "blender", "export.py"), "--", dir]);
  run(process.execPath, [join(here, "pack.mjs"), dir]);
} finally { rmSync(dir, { recursive: true, force: true }); }
