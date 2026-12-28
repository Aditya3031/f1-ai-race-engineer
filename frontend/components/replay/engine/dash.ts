/** The driver's steering wheel: what is printed on its face and what its screen shows. */
import * as THREE from "three";

/** The print covers this much of the wheel's face, metres from its middle: right and up. Pixels per metre are the same both ways. */
const U = 0.128, TOP = 0.080, BOTTOM = -0.096, W = 1024, H = 704, PX = W / (2 * U);
/** digits: 0 to 9 and N, in a row at the top of the second channel */
const CELL = [93, 128];

const LABELS: [number, number, string, string][] = [
  [0.0635, 0.0455, "N", "RADIO"], [0.0635, 0.0255, "PIT", "DRS"], [0.0645, 0.0060, "-1", "+1"], [0.0830, 0.0480, "OK", "MARK"], [0.0825, 0.0270, "BB-", "BB+"], [0.0800, 0.0055, "-10", "+10"],
  [0.0745, -0.0140, "RCH", "OT"], [0.0215, -0.0180, "SC", "TYRE"], [0.0700, -0.0560, "ACK", "START"], [0.0215, -0.0740, "DRINK", "LIGHT"],
];

export function dashPrint(small: boolean) {
  const k = small ? 0.5 : 1, c = document.createElement("canvas");
  c.width = W * k;
  c.height = H * k;
  const g = c.getContext("2d", { willReadFrequently: true })!, x = (u: number) => (u + U) * PX, y = (v: number) => (TOP - v) * PX;
  g.scale(k, k);
  g.fillStyle = "#000";
  g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = "lighter"; // two pictures in one: each has its own channel
  g.textAlign = "center";
  g.textBaseline = "middle";
  const say = (s: string, u: number, v: number, mm: number) => { g.font = `700 ${(mm * PX) / 1000}px Arial, sans-serif`; g.fillText(s, x(u), y(v)); };
  g.fillStyle = g.strokeStyle = "#f00";
  for (const [u, v, l, r] of LABELS) { say(l, -u, v - 0.0098, 2.7); say(r, u, v - 0.0098, 2.7); }
  // the turning knobs: a scale round each
  g.lineWidth = 2.4;
  for (const [u, v, r, s] of [[0, -0.0465, 0.0168, ""], [-0.0455, -0.038, 0.0148, "DIFF"], [0.0455, -0.038, 0.0148, "ENGINE"]] as const) {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2, p = r + 0.0012, q = r + (i % 3 ? 0.0028 : 0.0042);
      g.beginPath();
      g.moveTo(x(u + Math.sin(a) * p), y(v + Math.cos(a) * p));
      g.lineTo(x(u + Math.sin(a) * q), y(v + Math.cos(a) * q));
      g.stroke();
    }
    if (s) say(s, u * 1.02, v + 0.0212, 2.5);
  }
  // the screen's own lines and words; its middle is 0.0245 above the wheel's
  const at = (v: number) => 0.0245 + v;
  g.lineWidth = 1.6;
  for (const [a, b, c2, d] of [[-0.0485, 0.0165, 0.0485, 0.0165], [-0.0155, 0.0165, -0.0155, -0.0145], [0.0155, 0.0165, 0.0155, -0.0145], [-0.0485, -0.0145, 0.0485, -0.0145]]) { g.beginPath(); g.moveTo(x(a), y(at(b))); g.lineTo(x(c2), y(at(d))); g.stroke(); }
  say("KM/H", -0.032, at(-0.0098), 3.2);
  say("LAP", -0.0395, at(0.0212), 3.4);
  say("POS", 0.0225, at(0.0212), 3.4);
  g.fillStyle = "#0f0";
  g.font = "700 122px 'Arial Narrow', Arial, sans-serif";
  "0123456789N".split("").forEach((s, i) => g.fillText(s, (i + 0.5) * CELL[0], CELL[1] * 0.54, CELL[0] - 12));
  const px = g.getImageData(0, 0, c.width, c.height).data, rg = new Uint8Array(c.width * c.height * 2);
  for (let i = 0, o = 0; i < px.length; i += 4) { rg[o++] = px[i]; rg[o++] = px[i + 1]; }
  const t = new THREE.DataTexture(rg, c.width, c.height, THREE.RGFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = small ? 1 : 4;
  t.needsUpdate = true;
  return t;
}

const f = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));

/** What the shader is told about a car, in one number: is it the team's second, gear, km/h, and how full the battery is, where that is known. */
export const told = (second: number, gear: number, speed: number, charge?: number) =>
  second + 2 * gear + 32 * Math.min(511, Math.max(0, Math.round(speed))) + (charge === undefined ? 0 : 16384 * (1 + Math.round(Math.min(1, Math.max(0, charge)) * 62)));

/** Needs `px`, the size of a pixel in metres, and vP, the place on the car. */
export const DASH = /* glsl */ `
  uniform sampler2D uDash;
  /** place on the wheel's face, metres right and up of its middle */
  vec2 onWheel(){ vec2 d = vP.xy - vec2(0.4, 0.578); return vec2(vP.z, d.x * 0.4078 + d.y * 0.9131); }
  float printed(vec2 w){ return texture2D(uDash, vec2(w.x + ${f(U)}, ${f(TOP)} - w.y) * vec2(${f(PX / W)}, ${f(PX / H)})).r; }
  /** one digit in a box round c; n: 0..9, 10 is N */
  float digit(float n, vec2 p, vec2 c, vec2 size){
    vec2 t = (p - c) / size * vec2(1.0, -1.0) + 0.5;
    if (n < 0.0 || t.x < 0.0 || t.x > 1.0 || t.y < 0.0 || t.y > 1.0) return 0.0;
    return textureLod(uDash, (vec2(n, 0.0) + vec2(clamp(t.x, 0.03, 0.97), t.y)) * vec2(${f(CELL[0] / W)}, ${f(CELL[1] / H)}), log2(max(1.0, px * ${f(CELL[1])} / size.y))).g;
  }
  /** a whole number of up to three digits, its middle at c */
  float number(float v, vec2 p, vec2 c, vec2 size){
    float many = v > 99.5 ? 3.0 : v > 9.5 ? 2.0 : 1.0, i = floor((p.x - c.x) / size.x + many * 0.5);
    if (i < 0.0 || i >= many) return 0.0;
    return digit(mod(floor(v / pow(10.0, many - 1.0 - i) + 0.001), 10.0), p, vec2(c.x + (i + 0.5 - many * 0.5) * size.x, c.y), size);
  }
  /** Gear, revs and speed are recorded, or come from the game's physics; what is not known is left out. */
  vec3 screen(vec2 w, float told, float revs, float place){
    vec3 o = vec3(0.0);
    if (w.y > 0.0525) { // shift lights
      float s = (w.x / 0.0675 * 0.5 + 0.5) * 15.0, i = floor(s), on = step(i + 0.5, revs * 15.0);
      vec2 c = vec2((fract(s) - 0.5) * 0.009, w.y - 0.060); float d = length(c);
      return (i < 5.0 ? vec3(0.04, 1.0, 0.08) : i < 10.0 ? vec3(1.0, 0.03, 0.02) : vec3(0.10, 0.16, 1.0)) * mix(0.012, 1.0, on) * (smoothstep(0.0033, 0.0024, d) * 3.2 + 0.5 * exp(-d * 420.0));
    }
    vec2 p = vec2(w.x, w.y - 0.0245);
    float gear = mod(floor(told * 0.5 + 0.001), 16.0), speed = mod(floor(told / 32.0 + 0.0001), 512.0), charge = floor(told / 16384.0 + 0.00001);
    o = vec3(0.010, 0.013, 0.018) + vec3(0.02, 0.05, 0.09) * step(0.0165, p.y);
    o += printed(w) * vec3(0.30, 0.36, 0.42);
    o += digit(gear < 0.5 ? 10.0 : gear, p, vec2(0.0, 0.0012), vec2(0.0235, 0.0300)) * vec3(1.35, 1.25, 0.85);
    o += number(speed, p, vec2(-0.0320, 0.0040), vec2(0.0088, 0.0150)) * vec3(1.1);
    float pos = mod(place, 64.0), lap = floor(place / 64.0);
    if (lap > 0.5) o += number(lap, p, vec2(-0.0250, 0.0212), vec2(0.0044, 0.0068)) * vec3(1.0);
    if (pos > 0.5) o += number(pos, p, vec2(0.0350, 0.0212), vec2(0.0044, 0.0068)) * vec3(1.0);
    if (charge > 0.5) {
      float k = (charge - 1.0) / 62.0; vec3 ink = mix(vec3(1.2, 0.10, 0.03), vec3(0.10, 0.95, 0.25), smoothstep(0.12, 0.45, k));
      o += number(floor(k * 100.0 + 0.5), p, vec2(0.0320, 0.0040), vec2(0.0088, 0.0150)) * ink;
      vec2 q = vec2(p.x / 0.0465, (p.y + 0.0205) / 0.0032);
      if (abs(q.y) < 1.0 && abs(q.x) < 1.0) o = mix(vec3(0.03, 0.035, 0.04), ink * 0.8, step(q.x * 0.5 + 0.5, k) * step(0.10, fract((q.x * 0.5 + 0.5) * 20.0)));
    }
    return o;
  }`;
