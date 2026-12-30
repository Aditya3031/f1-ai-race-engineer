/** The circuits, read once from the files the website serves too. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { CIRCUITS } from "@/lib/game/circuits";
import { Track } from "@/lib/game/track";
import type { CircuitFile } from "@/lib/replay/types";

/** Circuits no longer on the calendar have keys from here on; this many of them stay in memory. */
const CLASSIC = 1000, KEEP = 10;
const made = new Map<number, Track>();
export function trackOf(dir: string, key: number): Track {
  let t = made.get(key);
  if (t) { if (key >= CLASSIC) { made.delete(key); made.set(key, t); } return t; }          // the classic used last is dropped last
  const old = [...made.keys()].filter((k) => k >= CLASSIC);
  if (key >= CLASSIC && old.length >= KEEP) made.delete(old[0]);                              // a race under way holds on to its own
  made.set(key, (t = new Track(JSON.parse(gunzipSync(readFileSync(path.join(dir, `${key}.json.gz`))).toString("utf8")) as CircuitFile)));
  return t;
}
/** Working a circuit out takes a fifth of a second: today's calendar is done one at a time while nobody is racing, the classics when a room picks one. Returns how to stop. */
export function warm(dir: string, idle: () => boolean) {
  const todo = CIRCUITS.filter((c) => c.key < CLASSIC && !made.has(c.key) && existsSync(path.join(dir, `${c.key}.json.gz`))).map((c) => c.key);
  const t = setInterval(() => { if (!todo.length) clearInterval(t); else if (idle()) trackOf(dir, todo.shift()!); }, 400);
  t.unref();
  return () => clearInterval(t);
}
