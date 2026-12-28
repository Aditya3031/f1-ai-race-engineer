/**
 * Starts the race server.
 *
 *   PORT              where it listens, 3020
 *   SEASON_KEY        secret that seals the championships; without it one is made and kept in DATA
 *   DATA              folder for championships, ./data
 *   CIRCUITS          folder of the circuit files, ./circuits beside this file
 *   ALLOWED_ORIGINS   pages that may connect, separated by commas; any when left out
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { start } from "./start";

const data = process.env.DATA ?? path.join(process.cwd(), "data");
function secret() {
  if (process.env.SEASON_KEY) return process.env.SEASON_KEY;
  const f = path.join(data, "season.key");
  mkdirSync(data, { recursive: true });
  if (!existsSync(f)) writeFileSync(f, randomBytes(32).toString("hex"), { mode: 0o600 });
  return readFileSync(f, "utf8").trim();
}
start({
  port: Number(process.env.PORT) || 3020, data: path.join(data, "seasons"), key: secret(), circuits: process.env.CIRCUITS ?? path.join(__dirname, "circuits"),
  origins: process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean) : null,
}).then((s) => {
  console.log(`Race server on port ${s.port}`);
  const stop = () => void s.close().then(() => process.exit(0));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}).catch((e: Error) => { console.error(e); process.exit(1); });
