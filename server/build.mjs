/**
 * Bundles the server, its tests and the game tools. They share the simulation in frontend/lib/game.
 *
 *   node build.mjs              server only, one file: dist/server.cjs
 *   node build.mjs test [name]  bundle and run the tests (all, or those whose file name contains it)
 *   node build.mjs run <file.ts> [arguments]   bundle one tool and run it
 */
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const here = import.meta.dirname, front = path.join(here, "../frontend"), out = path.join(here, "dist");
const common = { bundle: true, platform: "node", target: "node20", alias: { "@": front }, logLevel: "warning", sourcemap: "inline" };
const [mode = "server", file] = process.argv.slice(2);
mkdirSync(out, { recursive: true });

if (mode === "test") {
  const dir = path.join(here, "test");
  const names = readdirSync(dir).filter((f) => f.endsWith(".test.ts") && (!file || f.includes(file)));
  await build({ ...common, format: "esm", entryPoints: names.map((f) => path.join(dir, f)), outdir: path.join(out, "test"), outExtension: { ".js": ".mjs" }, external: ["ws"] });
  const r = spawnSync(process.execPath, ["--test", "--test-reporter=spec", ...names.map((f) => path.join(out, "test", f.replace(/\.ts$/, ".mjs")))], { stdio: "inherit", cwd: path.join(here, "..") });
  process.exitCode = r.status ?? 1;
} else if (mode === "run") {
  const to = path.join(out, "run", path.basename(file).replace(/\.ts$/, `.${process.pid}.mjs`));
  await build({ ...common, format: "esm", entryPoints: [path.resolve(file)], outfile: to, external: ["ws"] });
  process.argv.splice(2, 2);
  try { await import(pathToFileURL(to).href); } finally { rmSync(to, { force: true }); }
} else {
  await build({ ...common, format: "cjs", entryPoints: [path.join(here, "src/server.ts")], outfile: path.join(out, "server.cjs"), minifySyntax: true });
  for (const f of readdirSync(path.join(front, "public/replay/circuits"))) if (f.endsWith(".json.gz")) cpSync(path.join(front, "public/replay/circuits", f), path.join(out, "circuits", f));
}
