/** Renders the car's sound without a browser, to measure it: node scripts/sound/render.mjs <what> <file> ; raw 32 bit numbers, 48000 a second */
import fs from "node:fs";
await import("../../frontend/public/sound/car.js");
const { Motor, Road, VOICE, WORLD } = globalThis.carSound, SR = 48000, N = 128;
const [what = "steady", file, a = "9240", b = "1", c = "0"] = process.argv.slice(2);
const base = Object.fromEntries(VOICE.map((k) => [k, 0])), world = Object.fromEntries(WORLD.map((k) => [k, 0]));
const play = (seconds, at) => { const n = Math.ceil((seconds * SR) / N), out = new Float32Array(n * N), m = new Motor(SR); const t0 = performance.now(); for (let i = 0; i < n; i++) m.run(out.subarray(i * N, (i + 1) * N), at((i * N) / SR)); return [out, (performance.now() - t0) / seconds / 10]; };
const RATIO = [0, 14.6, 11.2, 9.1, 7.7, 6.7, 5.95, 5.35, 4.85];
const makes = {
  /** one engine speed: rpm, throttle, on board */
  steady: () => play(1.5, () => ({ ...base, rpm: +a, load: +b, boost: +b, gear: 5, speed: 60, own: +c, far: +c ? 0 : 12, late: 0, face: 0, gain: 0.5 })),
  /** up through the gears, then hard braking and down again, as heard on board */
  lap: () => { let g = 1, v = 8, last = 0; return play(17, (t) => { const dt = t - last; last = t; const go = t < 11, rpm = () => (v / 0.36) * RATIO[g] * 9.549; v = Math.max(18, v + (go ? 11.5 * Math.max(0.05, 1 - (v / 93) ** 2) : t < 11.25 ? -8 : -34) * dt); if (go && rpm() > 11900 && g < 8) g++; if (!go && rpm() < 8200 && g > 2) g--; return { ...base, rpm: Math.max(5000, rpm()), load: go ? 1 : 0, boost: go ? 1 : 0.3, motor: go ? 0.6 : t > 11.3 ? 1 : 0.2, gear: g, speed: v, own: 1, gain: 0.5 }; }); },
  /** passing somebody beside the road at 80 m/s */
  pass: () => play(6, (t) => { const x = (t - 3) * 80, far = Math.hypot(x, 9); return { ...base, rpm: 11200, load: 1, boost: 1, motor: 0.6, gear: 8, speed: 80, far, late: far / 343, face: x / far, gain: 1.1 / (1 + (far / 14) ** 1.25) }; }),
  /** the road alone: a kerb, a slide, gravel, a knock */
  road: () => { const s = 9, n = (s * SR) / N, L = new Float32Array(s * SR), R = new Float32Array(s * SR), w = new Road(SR); let hit = false; for (let i = 0; i < n; i++) { const t = (i * N) / SR, q = { ...world, speed: 65, gain: 1, own: 1 }; if (t > 1 && t < 2) q.kerbL = 1; if (t > 2.5 && t < 4) q.slide = 1; if (t > 4.5 && t < 6) q.gravel = 1; if (t > 6.3 && t < 7) q.spin = 1; if (t > 7.4 && !hit) { hit = true; w.strike(12); } w.run(L.subarray(i * N, i * N + N), R.subarray(i * N, i * N + N), q); } return [L.map((v, i) => (v + R[i]) / 2), 0]; },
};
const [x, cost] = makes[what]();
fs.writeFileSync(file, Buffer.from(x.buffer));
let top = 0, sum = 0; for (const v of x) { top = Math.max(top, Math.abs(v)); sum += v * v; }
console.log(`${what} ${a} ${b} ${c}: peak ${top.toFixed(2)}, loudness ${(20 * Math.log10(Math.sqrt(sum / x.length))).toFixed(1)} dB, bad numbers ${x.some((v) => !Number.isFinite(v))}, one car costs ${cost.toFixed(1)} % of a processor core`);
