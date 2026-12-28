/** The circuits, read once from the files the website serves too. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { CIRCUITS } from "@/lib/game/circuits";
import { Track } from "@/lib/game/track";
import type { CircuitFile } from "@/lib/replay/types";

const made = new Map<number, Track>();
export function trackOf(dir: string, key: number): Track {
  let t = made.get(key);
  if (!t) made.set(key, (t = new Track(JSON.parse(gunzipSync(readFileSync(path.join(dir, `${key}.json.gz`))).toString("utf8")) as CircuitFile)));
  return t;
}
/** Working a circuit out takes a moment: do it before anybody races. */
export function loadAll(dir: string) { for (const c of CIRCUITS) if (existsSync(path.join(dir, `${c.key}.json.gz`))) trackOf(dir, c.key); return made.size; }
