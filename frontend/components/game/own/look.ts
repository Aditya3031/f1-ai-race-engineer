/** The materials of a car file, lit by the game's sun, sky, lamps and shadows like every other car. */
import * as THREE from "three";
import { carLight } from "@/components/replay/engine/carlook";
import { liteTier, type WorldUniforms } from "@/components/replay/engine/shared";
import type { Paint } from "./read";

/** What changes while driving, shared by all materials of one car. */
export interface Live { uRing: { value: THREE.Color }; uLamp: { value: number }; uWheel: { value: number }; uTurned: { value: THREE.Texture } }

const plain = (r: number, g: number, b: number) => { const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1); t.needsUpdate = true; return t; };
let none: { white: THREE.Texture; flat: THREE.Texture } | null = null;

export function ownMaterial(W: WorldUniforms, p: Paint, live: Live) {
  const lite = liteTier(), m = lite ? new THREE.MeshStandardMaterial({ roughness: 0.5 }) : new THREE.MeshPhysicalMaterial({ roughness: 0.5, clearcoat: 1, clearcoatRoughness: 0.05 });
  none ??= { white: plain(255, 255, 255), flat: plain(128, 128, 255) };
  m.side = THREE.DoubleSide;
  if (p.blend) Object.assign(m, {
    // the picture's alpha channel marks the cars for the image chain, so only colour is mixed: see passes.ts
    transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  });
  p.map?.updateMatrix();
  const own = {
    uMap: { value: p.map ?? none.white }, uBump: { value: p.bump ?? none.flat }, uMr: { value: p.mr ?? none.white }, uLight: { value: p.light ?? none.white },
    uTint: { value: new THREE.Vector4(p.tint.r, p.tint.g, p.tint.b, p.alpha) }, uPbr: { value: new THREE.Vector4(p.rough, p.metal, p.coat, p.coatRough) },
    uKind: { value: new THREE.Vector4(p.cut, p.rubber ? 1 : 0, p.shine, p.bump ? p.depth : 0) }, uGlow: { value: new THREE.Vector4(p.glow.r, p.glow.g, p.glow.b, p.lamp ? 1 : 0) },
    uPlace: { value: p.map ? p.map.matrix : new THREE.Matrix3() }, ...live,
  };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, own);
    carLight(s, W, lite);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", /* glsl */ `#include <common>
        attribute float aAo; attribute vec4 iU, iV; uniform vec4 uKind; uniform mat3 uPlace; uniform float uWheel;
        varying vec2 vUvO; varying float vAo; varying vec3 vL; flat varying vec4 vV;`)
      .replace("#include <begin_vertex>", /* glsl */ `#include <begin_vertex>
        vUvO = (uPlace * vec3(uv, 1.0)).xy; vAo = aAo; vL = position; vV = iV;
        if (uKind.y > 0.5) {
          // rubber gives way: flat where it meets the road, bulging just above, dragged sideways in a corner
          mat3 T = mat3(instanceMatrix); vec3 rel = T * transformed, axle = T * vec3(0.0, 0.0, 1.0);
          float h = dot(rel, iU.xyz) + uWheel - iU.w, r = length(position.xy) / uWheel, low = smoothstep(0.10, 0.0, h) * smoothstep(0.67, 0.92, r);
          rel += iU.xyz * max(0.0, 0.001 - h) + axle * low * (iV.w + sign(position.z) * iU.w * 0.7 * smoothstep(1.0, 0.92, r));
          transformed = rel * T;
        }`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", /* glsl */ `#include <common>
        varying vec2 vUvO; varying float vAo; varying vec3 vL; flat varying vec4 vV;
        uniform sampler2D uMap, uBump, uMr, uLight, uTurned; uniform vec4 uTint, uPbr, uKind, uGlow; uniform vec3 uRing; uniform float uLamp, uWheel;
        // the file's own relief, in the frame its picture is laid out in
        vec3 mapped(vec3 n, vec3 pos){
          vec3 t = texture2D(uBump, vUvO).xyz * 2.0 - 1.0; t.xy *= vec2(uKind.w, -uKind.w);
          vec3 a = dFdx(pos), b = dFdy(pos), u = cross(b, n), v = cross(n, a); vec2 c = dFdx(vUvO), d = dFdy(vUvO);
          vec3 T = u * c.x + v * d.x, B = u * c.y + v * d.y; float k = max(dot(T, T), dot(B, B));
          vec3 r = k > 0.0 ? (T * t.x + B * t.y) * inversesqrt(k) + n * max(t.z, 0.05) : n; return normalize(r);
        }`)
      .replace("normal = bumped(normal, -vViewPosition, bumpH);", "normal = bumped(mapped(normal, -vViewPosition), -vViewPosition, bumpH);")
      .replace("#include <color_fragment>", /* glsl */ `
        zone = 0.0; bumpH = 0.0; selfAo = vAo; px = max(1e-5, max(length(dFdx(vL)), length(dFdy(vL))));
        vec4 tex = texture2D(uMap, vUvO) * uTint; if (tex.a < uKind.x) discard;
        vec3 q = texture2D(uMr, vUvO).rgb;
        pc = tex.rgb; rgh = uPbr.x * q.g; mtl = uPbr.y * q.b; cc = uPbr.z; ccr = uPbr.w; sheen = uKind.z; diffuseColor.a = tex.a;
        glow = uGlow.rgb * texture2D(uLight, vUvO).rgb + uGlow.w * vec3(8.0, 0.10, 0.04) * uLamp;
        if (uKind.y > 0.5) {
          // the ring on the sidewall is painted in the colour of the compound that is fitted
          float hi = max(pc.r, max(pc.g, pc.b)), lo = min(pc.r, min(pc.g, pc.b));
          pc = mix(pc, uRing * hi, smoothstep(0.35, 0.7, (hi - lo) / max(hi, 0.02)) * smoothstep(0.03, 0.12, hi));
          mtl = 0.0; cc = 0.0; rgh = mix(max(rgh, 0.62), 0.35, uWet * 0.7); sheen = 1.0;
        } else {
          float film = uWet * (1.0 - vV.z); cc = max(cc, film * 0.9); ccr = mix(ccr, 0.06, film * 0.9); pc *= 1.0 - 0.16 * film;
          #ifndef LITE
            // rain stands in drops
            if (film > 0.05) { vec3 a = abs(vL); vec2 k = (a.y > a.z ? vL.xz : vL.xy) / 0.011; float see = 1.0 - smoothstep(0.10, 0.45, px / 0.011);
              if (see > 0.0) { vec2 c = floor(k), o = fract(k) - 0.5; vec3 h = fract(sin(vec3(dot(c, vec2(12.99, 78.23)), dot(c, vec2(39.35, 11.14)), dot(c, vec2(73.16, 52.24)))) * 43758.55);
                float d = length(o - (h.xy - 0.5) * 0.5) / (0.12 + 0.22 * h.z); bumpH += see * film * 0.0011 * (0.3 + h.z) * sqrt(max(0.0, 1.0 - d * d)); } }
          #endif
        }
        // a wheel turning fast is seen as the average of what passes by
        if (vV.x > 0.0) { vec4 a = texture2D(uTurned, vec2(length(vL.xy) / uWheel, vV.y)); a *= a; pc = mix(pc, a.rgb + uRing * a.a, vV.x); }
        diffuseColor.rgb = pc;`);
    if (p.blend) s.fragmentShader = s.fragmentShader.replace("gl_FragColor = vec4(airHaze(gl_FragColor.rgb, vW), 2.0);", "gl_FragColor = vec4(airHaze(gl_FragColor.rgb, vW) * tex.a, tex.a);");
  };
  m.customProgramCacheKey = () => `own-${lite}-${p.blend}`;
  return m;
}
