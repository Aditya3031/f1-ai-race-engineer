/**
 * What moves on a car without being a mesh of its own: suspension arms, uprights, the steering
 * wheel and the driver. Used for the picture and for the shadow alike.
 * Each corner carries the number of the thing it belongs to (aD.x / 32) and how much it follows (aD.w).
 * The joints are those of scripts/car/blender/cockpit.py.
 */
import * as THREE from "three";

/** turns of the steering wheel for one of the front wheels: a driver uses half a turn for a hairpin */
export const HANDS = 9;
export const RIG = /* glsl */ `
  attribute vec4 iK, iR;
  vec3 spin(vec3 v, vec3 k, float a){ float c = cos(a), s = sin(a); return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c); }
  // turns as quaternions: from one direction to another, one after the other, applied, half way
  vec4 arc(vec3 a, vec3 b){ return normalize(vec4(cross(a, b), 1.0 + dot(a, b))); }
  vec4 after(vec4 a, vec4 b){ return vec4(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz)); }
  vec3 by(vec4 q, vec3 v){ return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
  vec4 part(vec4 a, vec4 b, float f){ return normalize(mix(a, dot(a, b) < 0.0 ? -b : b, f)); }
  /** The hand holds the wheel; elbow and shoulder follow. w: 0 shoulder, 0.5 elbow, 0.8 wrist, 1 hand. */
  void reach(inout vec3 p, inout vec3 n, float w, float s, float a){
    vec3 S = vec3(-0.120, 0.515, 0.185 * s), E = vec3(0.142, 0.402, 0.196 * s), W = vec3(0.3275, 0.5775, 0.137 * s), c = vec3(0.4, 0.578, 0.0), k = vec3(-0.9131, 0.4078, 0.0);
    vec3 d0 = E - S, d1 = W - E, W1 = c + spin(W - c, k, a), r = W1 - S;
    float l0 = length(d0), l1 = length(d1), l = length(r), far = min(l, (l0 + l1) * 0.999), x = (far * far + l0 * l0 - l1 * l1) / (2.0 * far);
    vec3 u = r / l, side = d0 - u * dot(d0, u), E1 = S + u * x + normalize(side) * sqrt(max(0.0, l0 * l0 - x * x)), f1 = normalize(W1 - E1);
    vec4 upper = arc(d0 / l0, normalize(E1 - S)), fore = arc(d1 / l1, f1), hand = vec4(k * sin(a * 0.5), cos(a * 0.5));
    // the forearm takes over that part of the hand's turn that goes round its own length
    vec4 rel = after(hand, vec4(-fore.xyz, fore.w)), twist = normalize(vec4(f1 * dot(rel.xyz, f1), rel.w));
    fore = after(part(vec4(0.0, 0.0, 0.0, 1.0), twist, clamp((w - 0.5) / 0.3, 0.0, 1.0)), fore);
    vec4 q = w < 0.65 ? part(upper, fore, smoothstep(0.43, 0.57, w)) : part(fore, hand, smoothstep(0.80, 1.0, w));
    p = mix(E1 + by(q, p - E), W1 + by(q, p - W), smoothstep(0.5, 0.8, w));
    n = by(q, n);
  }
  void rig(inout vec3 p, inout vec3 n){
    float kind = floor(aD.x / 32.0 + 0.001), w = aD.w / 255.0; bool right = p.z > 0.0;
    if (kind < 0.5) return;
    float dy = kind < 1.5 || (kind > 4.5 && kind < 5.5) ? (right ? iK.y : iK.x) : (right ? iK.w : iK.z), turn = clamp(iR.x * ${HANDS.toFixed(1)}, -2.4, 2.4);
    #ifdef BREAKS
      // arms whose wheel has been torn off hang down, bent backwards
      if (kind < 2.5 && off((kind < 1.5 ? 4.0 : 6.0) + (right ? 1.0 : 0.0))) { p += w * w * vec3(-0.30, -0.15, right ? -0.10 : 0.10) + w * vec3(0.0, 0.02 * sin(p.x * 40.0), 0.0); return; }
    #endif
    if (kind < 2.5) p.y += w * dy;
    else if (kind < 3.5) { vec3 c = vec3(0.4, 0.578, 0.0), k = vec3(-0.9131, 0.4078, 0.0); p = c + spin(p - c, k, turn * w); n = spin(n, k, turn * w); }
    else if (kind < 4.5) { vec3 c = vec3(-0.03, 0.6, 0.0); p = c + spin(spin(p - c, vec3(0.0, 1.0, 0.0), iR.y), vec3(1.0, 0.0, 0.0), iR.z); n = spin(spin(n, vec3(0.0, 1.0, 0.0), iR.y), vec3(1.0, 0.0, 0.0), iR.z); }
    else if (kind > 6.5) reach(p, n, w, right ? 1.0 : -1.0, turn);
    else { p.y += dy; if (kind < 5.5) { vec3 c = vec3(1.8, 0.36, right ? 0.835 : -0.835); p = c + spin(p - c, vec3(0.0, 1.0, 0.0), iR.x); n = spin(n, vec3(0.0, 1.0, 0.0), iR.x); } }
  }`;

/** What casts a car's shadow: the same shape as what is seen. `breaks`: see breaks.ts. */
export function carShadow(breaks = "") {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>\nattribute vec4 aD;${breaks ? `\n#define BREAKS\n${breaks}` : ""}${RIG}`)
      .replace("#include <begin_vertex>", `vec3 transformed = position, unused = vec3(0.0); rig(transformed, unused);${breaks ? " breaks(transformed);" : ""}`);
  };
  m.customProgramCacheKey = () => `car-shadow-${breaks ? 1 : 0}`;
  return m;
}
