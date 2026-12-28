/**
 * Pieces every world material shares: tiling noise, the distant shadow map,
 * floodlight falloff at night, and air haze. The noise is generated here; the
 * photographed surfaces come from public/replay/surfaces (all CC0).
 */
import * as THREE from "three";
import { rng } from "@/lib/replay/circuit";
import { LAMPS, lampLight } from "./lamps";
import type { Surfaces } from "./surfaces";

/** how many cars leave tracks in the water */
export const TRAILS = 5;

/** Shader detail: 0 for built-in graphics chips and phones, 1 normal. Set before materials are made. */
let tier: 0 | 1 = 1;
export const setTier = (t: 0 | 1) => { tier = t; };
export const litePars = () => (tier ? "" : "#define LITE\n");
export const liteTier = () => tier === 0;

/** Uniforms shared by reference: set once, seen by every world material. */
export interface WorldUniforms {
  uNoise: { value: THREE.Texture };
  uClass: { value: THREE.Texture | null };
  /** x0, z0, 1/width, 1/depth of the ground class map in world metres */
  uClassRect: { value: THREE.Vector4 };
  uFarShadow: { value: THREE.Texture | null };
  uFarMat: { value: THREE.Matrix4 };
  uFarOn: { value: number };
  /** a sharper map of the still things around the action */
  uMidShadow: { value: THREE.Texture | null };
  uMidMat: { value: THREE.Matrix4 };
  uMidOn: { value: number };
  /** from the last picture: openness to the sky (R), small shadows (G), depth (B), and how to look it up */
  uAO: { value: THREE.Texture | null };
  uAOMat: { value: THREE.Matrix4 };
  uAOOn: { value: number };
  /** the four cars nearest: where each is, and how far it has come since that map was made */
  uAOAt: { value: THREE.Vector4[] };
  uAOStep: { value: THREE.Vector3[] };
  /** what the watched car's paint mirrors: see shine.ts. K: in use, size, reach */
  uShine: { value: THREE.Texture | null };
  uShineAt: { value: THREE.Vector3[] };
  uShineNow: { value: THREE.Vector3 };
  uShineUp: { value: THREE.Vector4 };
  uShineK: { value: THREE.Vector4 };
  /** 1 while the ground is drawn from above for lawn.ts */
  uPlan: { value: number };
  /** blades of grass stand on the ground up to this far: lens, reach */
  uLawn: { value: THREE.Vector2 };
  /** the brightest a surface may be drawn */
  uMost: { value: number };
  /** counts pictures, for grain that averages out */
  uFrame: { value: number };
  /** depth of the solid scene, for things drawn after it: near, far, one pixel */
  uSolid: { value: THREE.Texture | null };
  uSolidK: { value: THREE.Vector4 };
  /** 0 = daylight, 1 = the key light is floodlighting */
  uFlood: { value: number };
  /** floodlighting on the ground; in daytime races the shadows of the clouds, drifting by uCloudShift */
  uFloodMap: { value: THREE.Texture | null };
  uCloudK: { value: number };
  uCloudShift: { value: THREE.Vector2 };
  /** the floodlights that matter most here: position and strength, direction */
  uLamps: { value: THREE.Vector4[] };
  uLampDir: { value: THREE.Vector4[] };
  uSurfC: { value: THREE.DataArrayTexture };
  uSurfN: { value: THREE.DataArrayTexture };
  uMean: { value: THREE.Vector3[] };
  uWet: { value: number };
  /** cars that have just pushed the water aside: place and direction; bend of their path, metres until it has flowed back */
  uTrail: { value: THREE.Vector4[] };
  uTrailK: { value: THREE.Vector2[] };
  uRain: { value: number };
  uTime: { value: number };
  uSunDir: { value: THREE.Vector3 };
  /** how much of the light is direct sun, 0 under cloud or at night */
  uSunK: { value: number };
  uHaze: { value: THREE.Color };
  uHazeSun: { value: THREE.Color };
  uHazeK: { value: number };
  /** fencing closer to the camera than this is hidden */
  uClear: { value: number };
}

export function worldUniforms(s: Surfaces): WorldUniforms {
  return {
    uFloodMap: { value: null },
    uCloudK: { value: 0 },
    uCloudShift: { value: new THREE.Vector2() },
    uLamps: { value: Array.from({ length: LAMPS }, () => new THREE.Vector4()) },
    uLampDir: { value: Array.from({ length: LAMPS }, () => new THREE.Vector4(0, -1, 0, 0)) },
    uSurfC: { value: s.colour },
    uSurfN: { value: s.normal },
    uMean: { value: s.mean },
    uNoise: { value: noiseTexture() },
    uClass: { value: null },
    uClassRect: { value: new THREE.Vector4(0, 0, 1, 1) },
    uFarShadow: { value: null },
    uFarMat: { value: new THREE.Matrix4() },
    uFarOn: { value: 0 },
    uMidShadow: { value: null },
    uMidMat: { value: new THREE.Matrix4() },
    uMidOn: { value: 0 },
    uAO: { value: null },
    uAOMat: { value: new THREE.Matrix4() },
    uAOOn: { value: 0 },
    uAOAt: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, -1e6, 0, 0)) },
    uAOStep: { value: Array.from({ length: 4 }, () => new THREE.Vector3()) },
    uShine: { value: null },
    uShineAt: { value: Array.from({ length: 6 }, () => new THREE.Vector3()) },
    uShineNow: { value: new THREE.Vector3() },
    uShineUp: { value: new THREE.Vector4(0, 1, 0, 1) },
    uShineK: { value: new THREE.Vector4() },
    uMost: { value: 4000 },
    uPlan: { value: 0 },
    uLawn: { value: new THREE.Vector2(1, 0) },
    uFrame: { value: 0 },
    uSolid: { value: null },
    uSolidK: { value: new THREE.Vector4(0.1, 1000, 1, 1) },
    uFlood: { value: 0 },
    uWet: { value: 0 },
    uTrail: { value: Array.from({ length: TRAILS }, () => new THREE.Vector4()) },
    uTrailK: { value: Array.from({ length: TRAILS }, () => new THREE.Vector2()) },
    uRain: { value: 0 },
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunK: { value: 0 },
    uHaze: { value: new THREE.Color(0.6, 0.7, 0.8) },
    uHazeSun: { value: new THREE.Color(1, 0.9, 0.7) },
    uHazeK: { value: 0.00012 },
    uClear: { value: 0 },
  };
}

/** Tiling noise. R: broad fBm, G: mid fBm, B: fine grain, A: cell cracks. */
export function noiseTexture(size = 512): THREE.DataTexture {
  const rand = rng(7);
  const lattice = (n: number) => Float32Array.from({ length: n * n }, () => rand());
  const layer = (n: number) => {
    const g = lattice(n);
    return (u: number, v: number) => {
      const x = u * n, y = v * n;
      const i = Math.floor(x), j = Math.floor(y);
      let a = x - i, b = y - j;
      a = a * a * (3 - 2 * a);
      b = b * b * (3 - 2 * b);
      const i1 = (i + 1) % n, j1 = (j + 1) % n;
      return (g[j * n + i] * (1 - a) + g[j * n + i1] * a) * (1 - b) + (g[j1 * n + i] * (1 - a) + g[j1 * n + i1] * a) * b;
    };
  };
  const fbm = (start: number, oct: number) => {
    const ls = Array.from({ length: oct }, (_, k) => layer(start * 2 ** k));
    return (u: number, v: number) => {
      let s = 0, w = 0.5, tot = 0;
      for (const l of ls) { s += l(u, v) * w; tot += w; w *= 0.55; }
      return s / tot;
    };
  };
  const r = fbm(4, 5), g = fbm(16, 4);
  const cells = 14;
  const px = lattice(cells), py = lattice(cells);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size, q = (y * size + x) * 4;
      data[q] = clamp8((r(u, v) - 0.5) * 1.9 + 0.5);
      data[q + 1] = clamp8((g(u, v) - 0.5) * 1.9 + 0.5);
      data[q + 2] = rand() * 255;
      const cu = u * cells, cv = v * cells, ci = Math.floor(cu), cj = Math.floor(cv);
      let d1 = 9, d2 = 9;
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++) {
          const k = ((cj + b + cells) % cells) * cells + ((ci + a + cells) % cells);
          const d = Math.hypot(ci + a + px[k] - cu, cj + b + py[k] - cv);
          if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
        }
      data[q + 3] = clamp8((d2 - d1) * 4);
    }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

const clamp8 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));

/** Low quality: four taps of the near shadow map instead of twenty-five. */
export const NEAR_SHADOW = /* glsl */ `#include <shadowmap_pars_fragment>
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
float nearShadow(sampler2D m, float bias, vec4 c){
  vec3 p = c.xyz / c.w; p.z += bias;
  if (p.x < 0.0 || p.y < 0.0 || p.x > 1.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
  vec2 t = p.xy * vec2(textureSize(m, 0)) - 0.5, f = fract(t); ivec2 b = ivec2(floor(t));
  vec4 s = step(p.z, vec4(unpackRGBAToDepth(texelFetch(m, b, 0)), unpackRGBAToDepth(texelFetch(m, b + ivec2(1, 0), 0)), unpackRGBAToDepth(texelFetch(m, b + ivec2(0, 1), 0)), unpackRGBAToDepth(texelFetch(m, b + ivec2(1, 1), 0))));
  return mix(mix(s.x, s.y, f.x), mix(s.z, s.w, f.x), f.y);
}
#endif`;
const GET_SHADOW = "getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] )";
/** The lighting chunk, with the cheap shadow lookup on low quality. */
export const lightsBegin = () => (tier ? THREE.ShaderChunk.lights_fragment_begin : THREE.ShaderChunk.lights_fragment_begin.replace(GET_SHADOW, "nearShadow( directionalShadowMap[ i ], directionalLightShadow.shadowBias, vDirectionalShadowCoord[ i ] )"));
/** Low quality: rough surfaces take their reflection from the light that falls on them. */
const LITE_MAPS = THREE.ShaderChunk.lights_fragment_maps.replace("radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );", "radiance += material.roughness < 0.5 ? getIBLRadiance( geometryViewDir, geometryNormal, material.roughness ) : iblIrradiance * RECIPROCAL_PI;");

export const WORLD_PARS = /* glsl */ `
varying vec3 vW;
uniform sampler2D uNoise; uniform sampler2D uClass; uniform vec4 uClassRect;
uniform sampler2D uFarShadow, uMidShadow; uniform mat4 uFarMat, uMidMat; uniform float uFarOn, uMidOn;
uniform float uFlood, uWet, uRain, uTime, uHazeK, uClear, uMost, uPlan; uniform vec2 uLawn;
uniform vec3 uSunDir, uHaze, uHazeSun; uniform vec4 uLamps[${LAMPS}]; uniform vec4 uLampDir[${LAMPS}];
uniform float uFrame;
/** 0.04 .. 0.96, different every picture: cut-outs dithered with it get soft edges once pictures are combined */
float dither(){ return 0.04 + 0.92 * fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588238 * uFrame, vec2(0.06711056, 0.00583715)))); }
#ifndef LITE
uniform sampler2D uAO; uniform mat4 uAOMat; uniform float uAOOn; uniform vec4 uAOAt[4]; uniform vec3 uAOStep[4];
/** x: how open this spot is to the sky, y: sunlight left by small things right in front of it */
vec2 shadeAt(vec3 w){
  // the map is one picture old: the shade under a car is looked up where the car was then, and what it has just left is not shaded
  float gone = 0.0; vec3 at = w;
  for (int i = 0; i < 4; i++) { float d = length(w - uAOAt[i].xyz), on = smoothstep(3.9, 3.3, d); at += uAOStep[i] * on; gone = max(gone, smoothstep(3.9, 3.3, length(w - uAOAt[i].xyz - uAOStep[i])) * (1.0 - on)); }
  vec4 p = uAOMat * vec4(at, 1.0); vec2 q = p.xy / max(p.w, 1e-4) * 0.5 + 0.5, a = abs(q - 0.5);
  vec4 t = texture2D(uAO, q); float ok = (1.0 - gone) * step(0.5, uAOOn) * step(0.0, p.w) * step(max(a.x, a.y), 0.5) * smoothstep(0.12 * p.w + 0.3, 0.05 * p.w + 0.1, abs(t.z - p.w));
  return mix(vec2(1.0), t.xy, ok);
}
#endif
uniform sampler2D uFloodMap; uniform float uCloudK; uniform vec2 uCloudShift; uniform highp sampler2DArray uSurfC; uniform highp sampler2DArray uSurfN; uniform vec3 uMean[5];
/** grain of a photo surface, averaging 1 */
vec3 grain(int l, vec2 uv){ return texture(uSurfC, vec3(uv, float(l))).rgb / uMean[l]; }
/** xy = surface slope, z = roughness */
vec3 relief(int l, vec2 uv){ vec3 t = texture(uSurfN, vec3(uv, float(l))).rgb; return vec3(t.xy * 2.0 - 1.0, t.z); }
vec4 classAt(vec3 w){ return texture2D(uClass, (w.xz - uClassRect.xy) * uClassRect.zw); }
#ifndef LITE
/** four reads turned to a new angle in every picture, which together make a soft edge */
float softly(sampler2D m, vec3 p, float bias, float spread){
  float a = 6.2832 * fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588238 * uFrame, vec2(0.06711056, 0.00583715)))), z = p.z - bias; vec2 t = spread / vec2(textureSize(m, 0)); float s = 0.0;
  for (int i = 0; i < 4; i++) { float r = sqrt((float(i) + 0.5) * 0.25), b = a + float(i) * 2.399963; s += step(z, texture2D(m, p.xy + vec2(cos(b), sin(b)) * r * t).r); }
  return s * 0.25;
}
#endif
float farShadow(vec3 w){
#ifndef LITE
  float inner = 0.0, lit = 1.0;
  if (uFarOn > 0.5) {
    if (uMidOn > 0.5) { vec3 q = (uMidMat * vec4(w, 1.0)).xyz; vec2 e = abs(q.xy - 0.5); inner = smoothstep(0.5, 0.45, max(e.x, e.y)) * step(q.z, 1.0); if (inner > 0.0) lit = softly(uMidShadow, q, 0.0007, 1.7); }
    if (inner < 0.999) { vec3 o = (uFarMat * vec4(w, 1.0)).xyz; vec2 e = abs(o.xy - 0.5); lit = mix(max(e.x, e.y) < 0.5 && o.z < 1.0 ? softly(uFarShadow, o, 0.0009, 1.6) : 1.0, lit, inner); }
  }
  return lit;
#endif
  if (uFarOn < 0.5) return 1.0;
  vec4 p = uFarMat * vec4(w, 1.0);
  if (p.x < 0.0 || p.y < 0.0 || p.x > 1.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
  vec2 sz = vec2(textureSize(uFarShadow, 0));
  vec2 c = p.xy * sz - 0.5, f = fract(c); c = floor(c);
  float z = p.z - 0.0009;
  float s = 0.0;
#ifdef LITE
  for (int j = 0; j <= 1; j++) for (int i = 0; i <= 1; i++)
    s += (i == 0 ? 1.0 - f.x : f.x) * (j == 0 ? 1.0 - f.y : f.y) * step(z, texelFetch(uFarShadow, ivec2(c) + ivec2(i, j), 0).r);
#endif
  return s;
}
float keyMask(vec3 w){
  float s = farShadow(w);
  if (uCloudK > 0.0) s *= mix(1.0, texture2D(uFloodMap, ((w.xz - uClassRect.xy) * uClassRect.zw + uCloudShift + 0.25) / 1.5).r, uCloudK);
  return s;
}
/** Floodlights: brightness and direction change from place to place. */
vec4 floodAt(vec3 w){
  vec2 uv = (w.xz - uClassRect.xy) * uClassRect.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec4(0.0, 0.0, 0.0, 1.0);
  return texture2D(uFloodMap, uv);
}
void floodLight(vec3 w, inout vec3 colour, inout vec3 dir){
  if (uFlood < 0.01) return;
  vec4 f = floodAt(w);
  vec3 d = normalize(vec3(f.x, max(f.w, 0.12), f.y));
  colour *= mix(1.0, f.z, uFlood);
  dir = normalize(mix(dir, (viewMatrix * vec4(d, 0.0)).xyz, uFlood));
}
vec3 airHaze(vec3 col, vec3 w){
  vec3 v = w - cameraPosition; float d = length(v);
  float f = 1.0 - exp(-d * uHazeK);
  float sun = pow(max(dot(v / max(d, 0.001), uSunDir), 0.0), 6.0);
  return clamp(mix(col, mix(uHaze, uHazeSun, sun * 0.7), f), 0.0, uMost); // one bad pixel would blacken the whole bloom chain
}
`;

export interface WorldPatch {
  vertexPars?: string;
  /** runs after the local position is known */
  vertex?: string;
  fragmentPars?: string;
  /** may edit diffuseColor; runs before lighting */
  color?: string;
  /** may edit roughnessFactor / metalnessFactor */
  rough?: string;
  /** may edit normal (view space) */
  normal?: string;
  emissive?: string;
  /** a highlight for each nearby floodlight */
  lamps?: boolean;
  /** level ground: ripples and grain never tip a reflection below the skyline */
  flat?: boolean;
  /** how much of this surface is a mirror, 0..1 (GLSL), for the reflection pass */
  mirror?: string;
  /** ground only: what grows here (GLSL). 0 nothing, 0.25 gravel, above 0.5 grass, the higher the thicker */
  plan?: string;
  /** where to look up the distant shadow, if not at the surface itself */
  shadowAt?: string;
  uniforms?: Record<string, THREE.IUniform>;
}

/** Give a standard material the shared world treatment plus its own snippets. */
export function worldify<M extends THREE.MeshStandardMaterial>(mat: M, W: WorldUniforms, p: WorldPatch = {}): M {
  const soft = tier > 0;
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, W, p.uniforms);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vW;\n${p.vertexPars ?? ""}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${p.vertex ?? ""}`)
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        { vec4 wp4 = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp4 = instanceMatrix * wp4;
        #endif
        vW = (modelMatrix * wp4).xyz; }`,
      );
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\n${litePars()}${WORLD_PARS}\n${p.fragmentPars ?? ""}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${p.color ?? ""}${p.plan ? `\nif (uPlan > 0.5) { gl_FragColor = vec4(sqrt(max(diffuseColor.rgb, 0.0)), ${p.plan}); return; }` : ""}`)
      .replace("#include <envmap_physical_pars_fragment>", p.flat ? THREE.ShaderChunk.envmap_physical_pars_fragment.replace("reflectVec = inverseTransformDirection( reflectVec, viewMatrix );", "reflectVec = inverseTransformDirection( reflectVec, viewMatrix ); reflectVec.y = max(abs(reflectVec.y), 0.16);") : "#include <envmap_physical_pars_fragment>")
      .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>\n${p.rough ?? ""}`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${p.normal ?? ""}`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n${p.emissive ?? ""}`)
      .replace(
        "#include <lights_fragment_begin>",
        (soft ? "vec2 inCorner = shadeAt(vW);\n" : "") + lightsBegin().replace(
          "getDirectionalLightInfo( directionalLight, directLight );",
          "getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= keyMask(" + (p.shadowAt ?? "vW") + ")" + (soft ? " * inCorner.y" : "") + "; floodLight(vW, directLight.color, directLight.direction);",
        // under floodlights the soft shadows of carshade.ts take over from the single sharp one
        ).replace(/(getShadow|nearShadow)\( directionalShadowMap/, "uFlood > 0.5 ? 1.0 : $1( directionalShadowMap") + (p.lamps ? lampLight(false) : ""),
      )
      .replace("#include <lights_fragment_maps>", tier ? "#include <lights_fragment_maps>" : LITE_MAPS)
      // only light from the sky is held back in corners; light bouncing about in them lifts pale surfaces again
      .replace("#include <aomap_fragment>", soft ? "{ float o = inCorner.x; vec3 bounce = max(vec3(o), ((o * (2.0404 * diffuseColor.rgb - 0.3324) + (-4.7951 * diffuseColor.rgb + 0.6417)) * o + (2.7552 * diffuseColor.rgb + 0.6903)) * o); reflectedLight.indirectDiffuse *= bounce; reflectedLight.indirectSpecular *= mix(1.0, o, 0.75); }" : "")
      .replace("#include <shadowmap_pars_fragment>", tier ? "#include <shadowmap_pars_fragment>" : NEAR_SHADOW)
      .replace("#include <fog_fragment>", `gl_FragColor.rgb = airHaze(gl_FragColor.rgb, vW);${p.mirror ? `\ngl_FragColor.a = 1.0 - clamp(${p.mirror}, 0.0, 1.0);` : ""}`);
  };
  const key = JSON.stringify([p.vertexPars, p.vertex, p.fragmentPars, p.color, p.rough, p.normal, p.emissive, p.shadowAt, p.lamps, p.mirror, p.flat, p.plan, tier]);
  mat.customProgramCacheKey = () => key;
  return mat;
}

/** Growable indexed mesh builder. */
export class Builder {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  extra: Record<string, { size: number; data: number[] }> = {};
  idx: number[] = [];
  constructor(attrs: Record<string, number> = {}) {
    for (const [k, size] of Object.entries(attrs)) this.extra[k] = { size, data: [] };
  }
  get count() { return this.pos.length / 3; }
  vert(p: ArrayLike<number>, n: ArrayLike<number>, u = 0, v = 0, extra: Record<string, number[]> = {}) {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.uv.push(u, v);
    for (const k in this.extra) this.extra[k].data.push(...(extra[k] ?? new Array(this.extra[k].size).fill(0)));
    return this.count - 1;
  }
  /** a b c d counter-clockwise */
  quad(a: number, b: number, c: number, d: number) { this.idx.push(a, b, c, a, c, d); }
  tri(a: number, b: number, c: number) { this.idx.push(a, b, c); }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    for (const [k, e] of Object.entries(this.extra)) g.setAttribute(k, new THREE.Float32BufferAttribute(e.data, e.size));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    return g;
  }
}

export const srgb = (hex: string) => new THREE.Color(hex);
