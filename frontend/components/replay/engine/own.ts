/**
 * Surroundings of its own for a circuit: measured on an aerial photograph, built in
 * Blender and written out by scripts/own_place.py. The structures go into the same
 * yard as everything else, so they get the game's finishes, lights and shadows.
 */
import * as THREE from "three";
import { rng, type CircuitModel } from "@/lib/replay/circuit";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import type { Figures } from "./people";
import type { Quality } from "./quality";
import type { Scenery } from "./scenery";
import type { Signs } from "./signs";
import { seaLevel } from "./ground";
import { FIN, frame, type Yard } from "./works";

interface Head { base: number; mats: string[]; /** colours and finishes, where the structures bring their own */ looks?: Record<string, Look>; groups: { n: string; verts: number; faces: number; /** the place whose ground its heights are counted from */ on?: [number, number] }[]; people: number[] }
export interface Own {
  head: Head;
  parts: Map<string, { p: Float32Array; n: Uint8Array; m: Uint8Array; on?: [number, number] }>;
  /** colour of the ground, and painted areas as distance fields with the colours they have */
  ground: THREE.Texture | null;
  paint: THREE.Texture | null;
  tones?: number[][];
  /** the land's mean colour at the picture's edge, so what lies beyond goes on in it */
  rim?: number[];
  rects: [THREE.Vector4, THREE.Vector4];
}

/** null when the circuit has none, or when it cannot be had: the generic ground is still there. */
export async function loadOwn(file: CircuitFile, q: Quality): Promise<Own | null> {
  const own = file.own;
  if (!own) return null;
  const at = `/replay/places/${file.key}`;
  const picture = async (url: string, most: number, colour: boolean) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url} is missing (${r.status})`);
    const blob = await r.blob(), as: ImageBitmapOptions = { colorSpaceConversion: "none", premultiplyAlpha: "none", imageOrientation: "flipY" };
    let pic = await createImageBitmap(blob, as);
    if (pic.width > most) { const small = await createImageBitmap(blob, { ...as, resizeWidth: most, resizeHeight: Math.round((pic.height * most) / pic.width), resizeQuality: "high" }); pic.close(); pic = small; }
    const t = new THREE.Texture(pic);
    t.flipY = false; // turned over while it was read
    t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  try {
    const low = q.name === "low";
    const [body, ground, paint] = await Promise.all([
      own.parts === 0 || (own.tones === undefined && !own.paint && !own.parts) || (own.tones && !own.parts) ? null : fetch(`${at}.bin.gz`).then(async (r) => { if (!r.ok) throw new Error(`structures are missing (${r.status})`); return gunzip(await r.arrayBuffer()); }),
      own.ground ? picture(`${at}_ground.webp`, low ? 2048 : 4096, true) : null, own.paint ? picture(`${at}_paint.webp`, low ? 2048 : 4096, false) : null,
    ]);
    const rect = ([x0, y0, x1, y1]: number[]) => new THREE.Vector4(x0, y0, 1 / (x1 - x0), 1 / (y1 - y0));
    const rects: Own["rects"] = [rect(own.ground ?? [0, 0, 1, 1]), rect(own.paint ?? own.ground ?? [0, 0, 1, 1])];
    if (!body) return { head: { base: 0, mats: [], groups: [], people: [] }, parts: new Map(), ground, paint, tones: own.tones, rim: own.rim, rects };
    const L = new DataView(body).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(body, 4, L))) as Head, parts: Own["parts"] = new Map();
    let o = 4 + L;
    for (const g of head.groups) {
      const p = new Float32Array(body, o, g.verts * 3), n = new Uint8Array(body, o + g.verts * 12, g.faces), m = new Uint8Array(body, o + g.verts * 12 + g.faces, g.faces);
      parts.set(g.n, { p, n, m, on: g.on });
      o += g.verts * 12 + Math.ceil((g.faces * 2) / 4) * 4;
    }
    return { head, parts, ground, paint, tones: own.tones, rim: own.rim, rects };
  } catch (e) {
    console.warn("own surroundings:", e);
    return null;
  }
}

export const ownUniforms = (o: Own) => ({
  uOwnG: { value: o.ground }, uOwnGR: { value: o.rects[0] }, uRim: { value: new THREE.Vector4(...((o.rim ?? [0, 0, 0]) as [number, number, number]), o.rim ? 1 : 0) },
  ...(o.paint ? { uOwnP: { value: o.paint }, uOwnPR: { value: o.rects[1] }, uToneA: { value: new THREE.Color(...(o.tones?.[0] ?? [0, 0, 0])) }, uToneB: { value: new THREE.Color(...(o.tones?.[1] ?? [0, 0, 0])) } } : {}),
});
export const ownPars = (o: Own) => /* glsl */ `uniform sampler2D uOwnG; uniform vec4 uOwnGR, uRim; ${o.paint ? "uniform sampler2D uOwnP; uniform vec4 uOwnPR; uniform vec3 uToneA, uToneB;" : ""}`;
/** the photograph seen from above at a scene position, and how far it reaches */
export const OWN_ABOVE = /* glsl */ `vec4 above(vec2 q) { vec2 u = (vec2(q.x, -q.y) - uOwnGR.xy) * uOwnGR.zw, e = min(u, 1.0 - u); return vec4(texture2D(uOwnG, u).rgb * 0.5, smoothstep(0.0, 0.03, min(e.x, e.y))); }`;
const MIAMI = /* glsl */ `
        vec2 pu = (m - uOwnPR.xy) * uOwnPR.zw;
        if (min(pu.x, pu.y) > 0.0 && max(pu.x, pu.y) < 1.0) {
          vec3 d = (texture2D(uOwnP, pu).rgb - 0.5) * 3.2; // metres inside the edge
          float w = max(length(fwidth(m)) * 0.5, 0.02);
          vec3 on = smoothstep(vec2(-w), vec2(w), d.xy).xyx; on.z = smoothstep(-w, w, d.z);
          float sea = on.x * on.y;
          vec3 g = mix(vec3(1.0), grain(1, q * 0.5), 0.8);
          float worn = smoothstep(0.62, 0.85, n2.g * 0.6 + n3.g * 0.4);
          col = mix(col, mix(vec3(0.004, 0.225, 0.265), vec3(0.08, 0.17, 0.18), worn * 0.6) * g * (0.86 + 0.24 * n3.r), on.x * (1.0 - sea));
          col = mix(col, vec3(0.03) * g, on.y * (1.0 - sea));
          float a = sin(q.x * 0.9 + 3.0 * n2.r) + sin(q.y * 1.3 + 4.0 * n2.g) + sin((q.x + q.y) * 0.55);
          col = mix(col, mix(vec3(0.004, 0.10, 0.19), vec3(0.03, 0.27, 0.38), smoothstep(-0.6, 2.2, a)), sea);
          col = mix(col, vec3(0.62) * g, on.z);
          gPave = max(gPave, max(on.x, on.y));
        }`;
/** two colours of paint, each a field that says how many metres inside its edge one is */
const PAINT = /* glsl */ `
        vec2 pu = (m - uOwnPR.xy) * uOwnPR.zw;
        if (min(pu.x, pu.y) > 0.0 && max(pu.x, pu.y) < 1.0) {
          vec2 d = (texture2D(uOwnP, pu).rg - 0.5) * 3.2;
          float w = max(length(fwidth(m)) * 0.5, 0.03), worn = smoothstep(0.62, 0.85, n2.g * 0.6 + n3.g * 0.4) * 0.35;
          vec2 on = smoothstep(vec2(-w), vec2(w), d);
          vec3 g = mix(vec3(1.0), grain(1, q * 0.5), 0.75) * (0.88 + 0.22 * n3.r);
          col = mix(col, mix(uToneA * g, col, worn), on.x);
          col = mix(col, mix(uToneB * g, col, worn), on.y);
          gPave = max(gPave, max(on.x, on.y));
        }`;
/** goes into the ground's shader where `col` is known and the wetness is not yet in it */
export const ownColour = (o: Own) => /* glsl */ `
      { vec2 m = vec2(q.x, -q.y), u = (m - uOwnGR.xy) * uOwnGR.zw, e = min(u, 1.0 - u);
        float in_ = smoothstep(0.0, 0.03, min(e.x, e.y));
        if (in_ < 1.0 && gPave < 0.5) col = mix(col, uRim.rgb * (0.62 + 0.5 * n1.r + 0.26 * n2.g) * mix(vec3(1.0), grain(3, q * 0.31), 0.5), uRim.w * (1.0 - in_) * 0.8);
        if (in_ > 0.0) {
          // the photograph gives the tone, the surface photos the grain it is too coarse to show
          vec3 g = gPave > 0.5 ? mix(vec3(1.0), grain(1, q * 0.5), 0.75) * mix(vec3(1.0), grain(1, q.yx * 0.117), 0.4) * (0.88 + 0.24 * n3.g) : mix(vec3(1.0), grain(3, q * 0.62), 0.8) * (0.8 + 0.4 * n3.g);
          col = mix(col, texture2D(uOwnG, u).rgb * 0.5 * g, in_ * 0.88);
        }
        ${o.paint ? (o.tones ? PAINT : MIAMI) : ""}
      }`;

type Look = [colour: number[], finish: number, rough: number, metal: number, glow?: number];
const LOOK: Record<string, Look> = {
  "Stadium concrete": [[0.46, 0.45, 0.43], FIN.concrete, 0.8, 0], "Glass": [[0.2, 0.24, 0.26], FIN.glass, 0.4, 0.2], "White steel": [[0.72, 0.73, 0.74], FIN.paint, 0.35, 0.1],
  "Stadium roof": [[0.7, 0.71, 0.72], FIN.sheet, 0.45, 0], "Roof light panel": [[0.62, 0.7, 0.74], FIN.fabric, 0.3, 0], "Deck": [[0.36, 0.36, 0.35], FIN.concrete, 0.8, 0], "Seats aqua": [[0, 0.27, 0.31], FIN.paint, 0.5, 0],
  "Pitch": [[0.05, 0.16, 0.03], FIN.paint, 0.9, 0], "Aqua steel": [[0, 0.32, 0.36], FIN.paint, 0.4, 0.1], "Hull white": [[0.76, 0.77, 0.78], FIN.paint, 0.18, 0], "Teak": [[0.3, 0.18, 0.09], FIN.paint, 0.6, 0],
  "Navy": [[0.012, 0.03, 0.09], FIN.paint, 0.3, 0], "Sand": [[0.52, 0.43, 0.29], FIN.paint, 0.95, 0], "Pool": [[0.02, 0.4, 0.48], FIN.paint, 0.05, 0], "Miami pink": [[0.72, 0.12, 0.32], FIN.paint, 0.45, 0],
  "Steel": [[0.4, 0.42, 0.43], FIN.paint, 0.4, 0.7], "Black": [[0.012, 0.012, 0.012], FIN.paint, 0.5, 0], "Parapet": [[0.45, 0.44, 0.41], FIN.concrete, 0.8, 0], "Motorway": [[0.2, 0.195, 0.185], FIN.concrete, 0.85, 0],
};

export function buildOwn(c: CircuitModel, own: Own, yard: Yard, signs: Signs, figs: Figures, blockers: Scenery["blockers"]) {
  const { base, mats, people } = own.head;
  // built on level land; here each group stands at the height of its own site
  const site = new Map<string, number>();
  for (const [name, { p, n, m, on }] of own.parts) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, top = -Infinity;
    for (let i = 0; i < p.length; i += 3) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); top = Math.max(top, p[i + 2]); }
    let lift = 0;
    // what floats stands on the water, everything else on its own ground
    if (name.startsWith("sea")) lift = seaLevel(c) - base;
    else if (name !== "motorway") {
      let sum = 0, k = 0;
      for (let i = 0; i < p.length; i += 3) if (p[i + 2] < base + 1) { sum += c.ground(p[i], p[i + 1]); k++; }
      lift = (on ? c.ground(on[0], on[1]) : k ? sum / k : base) - base;
      site.set(name, lift + base);
      if (name !== "bridges" && !name.startsWith("over")) blockers.push({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, r: Math.min(x1 - x0, y1 - y0) / 2, top: top + lift });
    }
    for (let f = 0, v = 0; f < n.length; v += n[f] * 3, f++) {
      const k = n[f], at: [number, number, number][] = [];
      for (let i = 0; i < k; i++) {
        const x = p[v + i * 3], y = p[v + i * 3 + 1]; let z = p[v + i * 3 + 2] + lift;
        if (!on && z < base + lift + 0.05 && name !== "motorway" && !name.startsWith("sea")) z = Math.min(z, c.ground(x, y) - 0.3); // feet reach the ground on a slope
        if (mats[m[f]] === "Pitch") z = Math.max(z, c.ground(x, y) + 0.8);
        at.push([x, z, -y]);
      }
      const e = [0, 1, 2].map((i) => at[1][i] - at[0][i]), g = [0, 1, 2].map((i) => at[k - 1][i] - at[0][i]);
      const N = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]], l = Math.hypot(N[0], N[1], N[2]);
      if (l < 1e-7) continue;
      for (let i = 0; i < 3; i++) N[i] /= l;
      const [colour, finish, rough, metal, glow] = own.head.looks?.[mats[m[f]]] ?? LOOK[mats[m[f]]] ?? LOOK["White steel"], w = yard.at(at[0][0], -at[0][2]).use(colour, finish, rough, metal, glow);
      const flat = Math.abs(N[1]) > 0.8, h = Math.hypot(N[0], N[2]) || 1, tx = -N[2] / h, tz = N[0] / h;
      const q = at.map((a) => w.put(a, N, flat ? a[0] : a[0] * tx + a[2] * tz, flat ? a[2] : a[1] - base - lift));
      if (k === 4) w.quad(q[0], q[1], q[2], q[3]); else w.tri(q[0], q[1], q[2]);
    }
  }
  // people stand on what was built: the marina's by its height, the beach club's by its own
  const rand = rng(c.file.key + 41);
  for (let i = 0; i + 2 < people.length; i += 3) {
    const x = people[i], y = people[i + 1];
    figs.add(x, y, people[i + 2] - base + (site.get(x > 800 ? "beach" : "marina") ?? base), rand());
  }
  if (c.file.key === 151) {
    // the stadium's name on the four edges of its roof
    const R = [[113.4, -7.2], [344.6, -146], [208.8, -362.8], [-16.6, -221.3]], z = site.get("stadium") ?? base, s = signs.make("HARD ROCK STADIUM", "#b9bdbf", "#0c5f6c", 10);
    for (let k = 0; k < 4; k++) {
      const a = R[k], b = R[(k + 1) % 4], L = Math.hypot(b[0] - a[0], b[1] - a[1]), u: [number, number] = [-(b[0] - a[0]) / L, -(b[1] - a[1]) / L];
      signs.hang(frame((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, z, u, [u[1], -u[0]]), s, -20, 42.2, 0.25, 32, 3.2);
    }
  }
}
