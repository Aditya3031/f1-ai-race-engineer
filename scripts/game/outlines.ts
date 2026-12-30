/**
 * Draws each circuit's outline for the menus and works out how fast each part of a good lap is:
 *   node server/build.mjs run scripts/game/outlines.ts
 * Shape: the surveyed centre line. Speeds: this game's own car on this game's own racing line.
 */
import "./node_fetch";
import { writeFileSync } from "node:fs";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { Car } from "@/lib/game/car";
import { CIRCUITS } from "@/lib/game/circuits";
import { profile } from "@/lib/game/driver";
import { Track } from "@/lib/game/track";

const COUNT = 180, SIZE = 1000;
const TURNS: Record<number, number> = {
  63: 15, 7: 19, 14: 15, 10: 14, 49: 16, 46: 18, 149: 27, 151: 19, 6: 19, 22: 19, 15: 14, 23: 14, 19: 10, 2: 18, 4: 14, 55: 14, 39: 11, 144: 20, 61: 19, 12: 15, 9: 20, 65: 17, 152: 17, 150: 16, 70: 16, 153: 22,
  1001: 8, 1002: 13, 1003: 13, 1004: 9, 1005: 73, 1006: 12, 1007: 18, 1008: 8, 1009: 28, 1010: 13, 1011: 18, 1012: 13, 1013: 4, 1014: 17, 1015: 9, 1016: 8, 1017: 11, 1018: 51, 1019: 16, 1020: 14, 1021: 9, 1022: 10, 1023: 15, 1024: 14, 1025: 17, 1026: 12, 1027: 15, 1028: 7, 1029: 10, 1030: 8, 1031: 12, 1033: 12, 1034: 16, 1035: 13, 1036: 17, 1037: 14, 1038: 16, 1039: 16, 1040: 13, 1041: 15, 1042: 17, 1043: 13, 1044: 12, 1045: 14, 1046: 25, 1047: 18, 1048: 16, 1049: 18, 1050: 15, 1051: 15, 1052: 15,
};
const out: string[] = [];
for (const f of CIRCUITS) {
  const track = new Track(JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${f.key}.json.gz`)).arrayBuffer()))) as CircuitFile), car = new Car(), c = track.c.centre;
  car.fuel = 12; car.wingLevel = f.wing;
  const { v } = profile(track, car, 0.97, f.grip * 0.98), at = (k: number) => track.at(track.wrap((k / COUNT) * track.length));
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (let i = 0; i < c.n; i++) { x0 = Math.min(x0, c.x[i]); x1 = Math.max(x1, c.x[i]); y0 = Math.min(y0, c.y[i]); y1 = Math.max(y1, c.y[i]); }
  const k = SIZE / Math.max(x1 - x0, y1 - y0), pts: number[] = [], speed: number[] = [], z: number[] = [];
  for (let j = 0; j < COUNT; j++) { const i = at(j); pts.push(Math.round((c.x[i] - x0) * k), Math.round((y1 - c.y[i]) * k)); speed.push(Math.round(v[i] * 3.6)); z.push(c.z[i]); }
  const low = Math.min(...c.z), high = Math.max(...c.z);
  out.push(`  ${f.key}: { w: ${Math.round((x1 - x0) * k)}, h: ${Math.round((y1 - y0) * k)}, km: ${(track.length / 1000).toFixed(3)}, turns: ${TURNS[f.key]}, climb: ${Math.round(high - low)}, top: ${Math.max(...speed)}, slow: ${Math.min(...speed)}, pts: [${pts}], kmh: [${speed}] },`);
  console.log(f.name, (track.length / 1000).toFixed(3), "km, climbs", (high - low).toFixed(0), "m,", Math.min(...speed), "to", Math.max(...speed), "km/h");
}
writeFileSync("frontend/lib/game/outlines.ts", `/** Written by scripts/game/outlines.ts: ${COUNT} points round each lap from the finish line, north up, and the speed of a good lap at each. */
export interface Outline { w: number; h: number; km: number; turns: number; /** highest against lowest point, m */ climb: number; top: number; slow: number; pts: number[]; kmh: number[] }
export const OUTLINES: Record<number, Outline> = {
${out.join("\n")}
};
`);
