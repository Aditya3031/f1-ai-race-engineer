/** The shaders of the image chain, one per step. What they do together is in post.ts. */
import * as THREE from "three";

/** cars whose own movement is taken into account */
export const MOVERS = 6;
/** exhausts that can shimmer at once */
export const JETS = 3;

const COMMON = /* glsl */ `
precision highp float; precision highp sampler2D;
varying vec2 vUv;
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;
/** Positions in front of the lens from a linear depth: uA, uB undo the projection, jitter included. */
const LENS = /* glsl */ `
uniform vec2 uA, uB, uNF;
float linear(float d){ return uNF.x * uNF.y / (uNF.y - d * (uNF.y - uNF.x)); }
vec3 viewAt(vec2 uv, float z){ return vec3((uv * 2.0 - 1.0 + uB) * uA * z, -z); }
`;
/** Where a point was in the last picture. Points on a car move with that car. */
const HISTORY = /* glsl */ `
uniform mat4 uInv, uBack, uPrevVP, uNowVP; uniform mat4 uCarInv[${MOVERS}], uCarWas[${MOVERS}]; uniform int uCars;
/** movement on screen since the last picture, in picture widths and heights */
vec2 travel(vec2 uv, float d){
  vec4 n = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0), b = uBack * n; vec2 v = b.w > 0.0 ? (n.xy + uJitUv * 2.0 - b.xy / b.w) * 0.5 : vec2(0.0);
  if (uCars > 0 && d < 1.0) {
    vec4 w = uInv * n; w /= w.w;
    for (int i = 0; i < ${MOVERS}; i++) {
      if (i >= uCars) break;
      vec3 q = (uCarInv[i] * w).xyz;
      // the road under and behind it does not: at speed the car sits low and tilted, so stay clear of the ground, most of all behind the rear wheels
      if (q.x > -2.75 && q.x < 3.10 && abs(q.z) < 1.08 && q.y > (q.x < -2.15 ? 0.13 : 0.05) && q.y < 1.35) {
        vec4 a = uNowVP * w, o = uPrevVP * (uCarWas[i] * vec4(q, 1.0));
        v = o.w > 0.0 ? (a.xy / a.w - o.xy / o.w) * 0.5 : vec2(0.0);
        break;
      }
    }
  }
  return v;
}
`;

export const pass = (frag: string, uniforms: Record<string, THREE.IUniform>, extra: THREE.ShaderMaterialParameters = {}) =>
  new THREE.ShaderMaterial({
    uniforms, depthTest: false, depthWrite: false, toneMapped: false, fog: false, ...extra,
    vertexShader: `varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: COMMON + frag,
  });

/** Half-size linear depth. Cars are marked negative: they carry their own shading and may have moved since. */
export const DEPTH = /* glsl */ `
uniform sampler2D uDepth, uScene; ${LENS}
void main(){ ivec2 p = ivec2(gl_FragCoord.xy) * 2; float z = linear(texelFetch(uDepth, p, 0).r); gl_FragColor = vec4(texelFetch(uScene, p, 0).a > 1.5 ? -z : z, 0.0, 0.0, 1.0); }`;

/**
 * How open each spot is to the sky (horizon-based), and whether something small
 * right in front of it takes away its sunlight. R: openness, G: sunlight, B: depth.
 */
export const SHADE = /* glsl */ `
uniform sampler2D uZ; uniform vec2 uSize; uniform float uFrame, uSunK, uReach; uniform vec3 uSun; ${LENS}
vec3 at(ivec2 q){ q = clamp(q, ivec2(0), ivec2(uSize) - 1); float z = abs(texelFetch(uZ, q, 0).r); return viewAt((vec2(q) + 0.5) / uSize, z); }
void main(){
  ivec2 c = ivec2(gl_FragCoord.xy); float z = abs(texelFetch(uZ, c, 0).r);
  if (z > 260.0) { gl_FragColor = vec4(1.0, 1.0, min(z, 6e4), 1.0); return; }
  vec3 P = at(c), l = P - at(c - ivec2(1, 0)), r = at(c + ivec2(1, 0)) - P, d = P - at(c - ivec2(0, 1)), u = at(c + ivec2(0, 1)) - P;
  vec3 N = normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(d.z) < abs(u.z) ? d : u)), V = normalize(-P);
  float n0 = ign(gl_FragCoord.xy + 5.588238 * uFrame), n1 = fract(n0 * 7.13 + 0.618 * uFrame);
  float R = uReach * (1.0 + z * 0.012), per = uSize.y / (2.0 * uA.y * z), px = min(R * per, 56.0); R = px / per;
  float open = 0.0;
  if (px > 1.5) {
    for (int s = 0; s < 2; s++) {
      float phi = (float(s) + n0) * 1.5707963; vec2 w = vec2(cos(phi), sin(phi));
      vec3 dir = vec3(w, 0.0), side = normalize(cross(dir, V)), ortho = dir - dot(dir, V) * V, pn = N - side * dot(N, side);
      float len = length(pn), cn = clamp(dot(pn, V) / max(len, 1e-4), -1.0, 1.0), n = sign(dot(ortho, pn)) * acos(cn);
      vec2 low = vec2(cos(n - 1.5707963), cos(n + 1.5707963)), h = low;
      for (int k = 0; k < 4; k++) {
        float t = (float(k) + n1) * 0.25; t = t * t * px + 1.0;
        ivec2 o = ivec2(round(w * t));
        for (int e = 0; e < 2; e++) {
          ivec2 q = e == 0 ? c - o : c + o;
          if (q.x < 0 || q.y < 0 || q.x >= int(uSize.x) || q.y >= int(uSize.y)) continue;
          float zs = texelFetch(uZ, q, 0).r; if (zs < 0.0) continue;
          vec3 v = viewAt((vec2(q) + 0.5) / uSize, zs) - P; float q2 = dot(v, v), f = clamp(1.25 - q2 / (R * R), 0.0, 1.0);
          float ch = mix(low[e], dot(v, V) * inversesqrt(q2 + 1e-6), f);
          h[e] = max(h[e], ch);
        }
      }
      float a = n + max(-acos(clamp(h.x, -1.0, 1.0)) - n, -1.5707963), b = n + min(acos(clamp(h.y, -1.0, 1.0)) - n, 1.5707963);
      open += len * 0.25 * ((cn + 2.0 * a * sin(n) - cos(2.0 * a - n)) + (cn + 2.0 * b * sin(n) - cos(2.0 * b - n)));
    }
    open = clamp(open * 0.5, 0.0, 1.0);
  } else open = 1.0;
  float sun = 1.0;
  if (uSunK > 0.02 && z < 70.0) {
    float far = min(0.35 + 0.018 * z, 1.3), step0 = far / 9.0; vec3 q = P + N * 0.006 * z * 0.2 + uSun * step0 * (0.25 + 0.75 * n1);
    for (int i = 0; i < 9; i++) {
      vec2 s = ((q.xy / (-q.z)) / uA - uB) * 0.5 + 0.5;
      if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0) break;
      float zs = texelFetch(uZ, ivec2(s * uSize), 0).r, gap = -q.z - zs;
      if (zs > 0.0 && gap > 0.004 + 0.0012 * z && gap < 0.16 + 0.012 * z) { sun = float(i) / 9.0 * 0.5; break; }
      q += uSun * step0;
    }
    sun = mix(sun, 1.0, smoothstep(45.0, 70.0, z));
  }
  gl_FragColor = vec4(open, sun, z, 1.0);
}`;

/** The grain of the step above averaged away, without crossing edges. */
export const SOFTEN = /* glsl */ `
uniform sampler2D uIn; uniform vec2 uSize;
void main(){
  ivec2 c = ivec2(gl_FragCoord.xy); vec4 m = texelFetch(uIn, c, 0); vec2 s = vec2(0.0); float all = 0.0;
  for (int j = -2; j <= 1; j++) for (int i = -2; i <= 1; i++) {
    vec4 t = texelFetch(uIn, clamp(c + ivec2(i, j), ivec2(0), ivec2(uSize) - 1), 0);
    float w = max(0.02, 1.0 - abs(t.z - m.z) / (0.02 * m.z + 0.04)); s += t.xy * w; all += w;
  }
  gl_FragColor = vec4(s / all, m.z, 1.0);
}`;

/**
 * Light on its way through the air: sunlight that trees, stands and barriers cut
 * into shafts, and the beams of the floodlights. RGB: light added, A: what gets through.
 */
export const AIR = (lamps: number, steps: number) => /* glsl */ `
uniform sampler2D uZ, uShadow, uFarShadow, uNoise; uniform mat4 uMidMat, uFarMat, uCamW; uniform float uMidOn, uFarOn, uFrame, uTime, uDensity, uMist, uFloor, uFlood;
uniform vec3 uSunW, uSunC, uSkyC, uCam; uniform vec4 uLamps[${lamps}], uLampDir[${lamps}]; uniform vec2 uSize; ${LENS}
float seen(vec3 w){
  vec3 p = (uMidMat * vec4(w, 1.0)).xyz, e = abs(p - 0.5); float lit = 1.0;
  if (uMidOn > 0.5 && max(e.x, max(e.y, e.z)) < 0.5) lit = step(p.z - 0.0008, textureLod(uShadow, p.xy, 0.0).r);
  else if (uFarOn > 0.5) { p = (uFarMat * vec4(w, 1.0)).xyz; e = abs(p - 0.5); if (max(e.x, max(e.y, e.z)) < 0.5) lit = step(p.z - 0.0009, textureLod(uFarShadow, p.xy, 0.0).r); }
  return lit;
}
float hg(float c, float g){ float k = 1.0 + g * g - 2.0 * g * c; return (1.0 - g * g) / (12.566 * k * sqrt(k)); }
void main(){
  float z = abs(texelFetch(uZ, ivec2(gl_FragCoord.xy), 0).r); vec2 uv = gl_FragCoord.xy / uSize;
  vec3 v = viewAt(uv, 1.0), dir = mat3(uCamW) * v; float per = length(dir); dir /= per;
  float far = min(z * per, 420.0), n = ign(gl_FragCoord.xy + 5.588238 * uFrame);
  float mu = dot(dir, uSunW), ph = 0.72 * hg(mu, 0.8) + 0.28 * hg(mu, 0.15);
  vec3 light = vec3(0.0); float T = 1.0, last = 0.0;
  for (int i = 0; i < ${steps}; i++) {
    float f = (float(i) + n) / ${steps}.0, t = far * f * f, dt = far * (2.0 * float(i) + 1.0) / ${steps * steps}.0; vec3 w = uCam + dir * t;
    float h = max(0.0, w.y - uFloor);
    float d = uDensity * exp(-h * 0.03);
    if (uMist > 0.0) { float c = texture2D(uNoise, w.xz * 0.0035 + uTime * 0.0012).r * 0.65 + texture2D(uNoise, w.xz * 0.013 - uTime * 0.003 + h * 0.03).g * 0.35; d += uMist * exp(-h * 0.16) * smoothstep(0.3, 0.75, c); }
    vec3 s = uSkyC * 0.0796;
    if (uFlood < 0.5) s += uSunC * ph * seen(w);
    else for (int k = 0; k < ${lamps}; k++) {
      float p = uLamps[k].w; if (p <= 0.0) continue;
      vec3 L = uLamps[k].xyz - w; float d2 = dot(L, L) + 6.0; L *= inversesqrt(d2); float b = max(0.0, -dot(L, uLampDir[k].xyz)), b2 = b * b;
      s += vec3(1.0, 0.985, 0.965) * (b2 * b2 * b + 0.01) * p / d2 * (0.03 + 0.6 * hg(dot(dir, L), 0.6));
    }
    float e = exp(-d * dt); light += T * s * (1.0 - e); T *= e;
  }
  gl_FragColor = vec4(min(light, vec3(200.0)), T);
}`;

/** Reflections on a wet or lamplit road, and the air in front of everything. */
export const JOIN = (steps: number) => /* glsl */ `
uniform sampler2D uScene, uDepth, uAir, uZ, uNoise; uniform vec2 uSize, uHalf; uniform mat4 uProj, uCamW; uniform vec3 uUp, uEast, uSouth, uOpen; uniform float uRough, uMirror, uFrame, uAirOn; ${LENS}
void main(){
  ivec2 c = ivec2(gl_FragCoord.xy); vec4 ic = texelFetch(uScene, c, 0); vec3 col = ic.rgb; float z = linear(texelFetch(uDepth, c, 0).r), k = 1.0 - ic.a;
  if (uMirror > 0.5 && k > 0.012 && z < 900.0) {
    vec3 P = viewAt(gl_FragCoord.xy / uSize, z), V = normalize(P), W = (uCamW * vec4(P, 1.0)).xyz;
    float near = 1.0 - smoothstep(20.0, 90.0, z);
    vec2 rip = (texture2D(uNoise, W.xz * 0.23).rg + texture2D(uNoise, W.zx * 0.91 + 0.3).gr - 1.0) * uRough * (0.3 + 0.7 * near);
    float j0 = ign(gl_FragCoord.xy + 5.588238 * uFrame), j1 = fract(j0 * 11.7 + 0.37);
    // a rough film scatters the ray; the pictures that follow average it out
    vec2 loose = (vec2(j0, j1) - 0.5) * uRough * vec2(0.5, 0.5);
    vec3 R = reflect(V, normalize(uUp + uEast * (rip.x + loose.x) + uSouth * (rip.y + loose.y)));
    float t = 0.1 + 0.3 * j1, st = 0.3, prev = 0.0; bool got = false; vec2 s = vec2(0.0);
    for (int i = 0; i < ${steps}; i++) {
      vec3 q = P + R * t; vec4 o = uProj * vec4(q, 1.0); if (o.w <= 0.05) break;
      s = o.xy / o.w * 0.5 + 0.5; if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0) break;
      float gap = -q.z - linear(texture2D(uDepth, s).r);
      if (gap > 0.0 && gap < max(1.1, st * 1.7)) { got = true; break; }
      prev = t; t += st; st *= 1.24;
    }
    if (got) {
      float a = prev, b = t;
      for (int i = 0; i < 5; i++) { float m = (a + b) * 0.5; vec3 q = P + R * m; vec4 o = uProj * vec4(q, 1.0); s = o.xy / o.w * 0.5 + 0.5; if (-q.z - linear(texture2D(uDepth, s).r) > 0.0) b = m; else a = m; }
      float smear = clamp(uRough * 0.55 * b / z, 0.0015, 0.05); vec3 sum = vec3(0.0); float all = 0.0;
      for (int i = -1; i <= 1; i++) {
        float o = (float(i) + j0 - 0.5) / 1.5; vec4 q = texture2D(uScene, s + vec2(o * smear * 0.22, o * smear)); float w = smoothstep(0.6, 1.0, q.a) + 0.02; // the road does not mirror itself
        sum += min(q.rgb, vec3(12.0)) * w; all += w;
      }
      float edge = smoothstep(0.0, 0.07, s.x) * smoothstep(1.0, 0.93, s.x) * smoothstep(1.0, 0.9, s.y) * smoothstep(0.0, 0.03, s.y);
      // the road's own shading already holds the open sky at this spot: take that out before adding what really stands there
      float hit = k * edge * smoothstep(0.05, 0.6, all / 1.8); col = max(col - uOpen * hit, col * 0.2) + sum / all * hit;
    }
  }
  if (uAirOn > 0.5) {
    // four neighbours of the half-size picture, those at this depth count most
    vec2 h = gl_FragCoord.xy * 0.5 - 0.5, f = fract(h); ivec2 b = ivec2(floor(h)); vec4 air = vec4(0.0); float all = 0.0;
    for (int j = 0; j <= 1; j++) for (int i = 0; i <= 1; i++) {
      ivec2 q = clamp(b + ivec2(i, j), ivec2(0), ivec2(uHalf) - 1); float zz = abs(texelFetch(uZ, q, 0).r);
      float w = (i == 0 ? 1.0 - f.x : f.x) * (j == 0 ? 1.0 - f.y : f.y) / (0.02 + abs(zz - z) / z) + 1e-4; air += texelFetch(uAir, q, 0) * w; all += w;
    }
    air /= all; col = col * air.a + air.rgb;
  }
  gl_FragColor = vec4(col, 1.0);
}`;

/**
 * Smooth, steady edges out of several pictures: each frame looks through a slightly
 * different point of every pixel, and what earlier frames saw is carried along to
 * where it is now. Also turns a smaller picture into a full-size one.
 */
export const STEADY = (full: boolean) => /* glsl */ `
uniform sampler2D uCur, uDepth, uHist; uniform vec2 uSize, uOut, uJit, uJitUv; uniform float uReset, uKeep, uCrisp; ${HISTORY}
vec3 pack(vec3 c){ c = min(c, vec3(400.0)); c /= 1.0 + luma(c); return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
vec3 unpack(vec3 y){ vec3 c = max(vec3(y.x + y.y - y.z, y.x + y.z, y.x - y.y - y.z), 0.0); return c / max(1e-3, 1.0 - luma(c)); }
vec3 history(vec2 uv){
  ${full ? `// sharper than plain filtering (Catmull-Rom in five reads)
  vec2 p = uv * uOut, c = floor(p - 0.5) + 0.5, f = p - c, w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2, o12 = w2 / w12, t0 = (c - 1.0) / uOut, t3 = (c + 2.0) / uOut, t12 = (c + o12) / uOut;
  vec4 r = vec4(texture2D(uHist, vec2(t12.x, t0.y)).rgb, 1.0) * (w12.x * w0.y) + vec4(texture2D(uHist, vec2(t0.x, t12.y)).rgb, 1.0) * (w0.x * w12.y) + vec4(texture2D(uHist, t12).rgb, 1.0) * (w12.x * w12.y)
    + vec4(texture2D(uHist, vec2(t3.x, t12.y)).rgb, 1.0) * (w3.x * w12.y) + vec4(texture2D(uHist, vec2(t12.x, t3.y)).rgb, 1.0) * (w12.x * w3.y);
  return max(r.rgb / r.a, 0.0);` : `return texture2D(uHist, uv).rgb;`}
}
void main(){
  vec2 p = vUv * uSize; ivec2 c = ivec2(floor(p - uJit)), top = ivec2(uSize) - 1;
  vec3 sum = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0), lo = vec3(9.0), hi = vec3(-9.0); float all = 0.0, best = 0.0, near = 1.0; ivec2 nq = c;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ${full ? "" : "if (i * j != 0) continue;"}
    ivec2 q = clamp(c + ivec2(i, j), ivec2(0), top); vec3 y = pack(texelFetch(uCur, q, 0).rgb); vec2 o = vec2(c + ivec2(i, j)) + 0.5 + uJit - p;
    float w = exp(-2.4 * dot(o, o)); sum += y * w; all += w; best = max(best, w); m1 += y; m2 += y * y; lo = min(lo, y); hi = max(hi, y);
    float d = texelFetch(uDepth, q, 0).r; if (d < near) { near = d; nq = q; }
  }
  vec3 now = sum / all;
  vec2 v = travel((vec2(nq) + 0.5) / uSize, near), was = vUv - v;
  if (uReset > 0.5 || was.x < 0.0 || was.y < 0.0 || was.x > 1.0 || was.y > 1.0) { gl_FragColor = vec4(unpack(now), 1.0); return; }
  float N = ${full ? "9.0" : "5.0"}; vec3 mean = m1 / N, dev = sqrt(max(m2 / N - mean * mean, 0.0)) * 1.15;
  vec3 a = max(lo, mean - dev), b = min(hi, mean + dev), old = pack(history(was));
  vec3 mid = (a + b) * 0.5, half_ = (b - a) * 0.5 + 1e-4, off = old - mid, u = abs(off / half_); float far = max(u.x, max(u.y, u.z));
  if (far > 1.0) old = mid + off / far;
  float speed = length(v * uOut), k = mix(uKeep, 0.16, clamp(speed / 28.0, 0.0, 1.0));
  // what rushes past is read anew more often: carried along too long, it loses its detail
  k = mix(k, 0.55, uCrisp * smoothstep(4.0, 40.0, speed));
  // a new sample that fell far from this pixel's middle says less about it
  k *= clamp(best * 1.15, 0.25, 1.0);
  gl_FragColor = vec4(unpack(mix(old, now, k)), 1.0);
}`;

/** Motion blur from the same movement: what the car being followed does not do, the background does. */
export const SMEAR = (taps: number) => /* glsl */ `
uniform sampler2D uIn, uDepth; uniform vec2 uOut, uJitUv; uniform float uShutter, uFrame; ${HISTORY}
void main(){
  vec2 v = travel(vUv, texture2D(uDepth, vUv).r) * uShutter; float l = length(v * uOut);
  if (l < 1.0) { gl_FragColor = vec4(texture2D(uIn, vUv).rgb, 1.0); return; }
  v *= min(1.0, 0.045 * uOut.y / l); float j = ign(gl_FragCoord.xy + 5.588238 * uFrame) - 0.5; vec3 s = vec3(0.0);
  for (int i = 0; i < ${taps}; i++) s += min(texture2D(uIn, vUv + v * ((float(i) + 0.5 + j) / ${taps}.0 - 0.5)).rgb, vec3(24.0));
  gl_FragColor = vec4(s / ${taps}.0, 1.0);
}`;

/** Out of focus: how far (A) and a half-size copy to blur from. */
export const FOCUS = /* glsl */ `
uniform sampler2D uIn, uDepth; uniform vec2 uOut; uniform float uDist, uAper; ${LENS}
void main(){
  vec2 o = 0.5 / uOut; vec3 s = vec3(0.0); float all = 0.0, big = 0.0;
  for (int i = 0; i < 4; i++) { vec2 q = vUv + o * vec2(i % 2 == 0 ? -1.0 : 1.0, i < 2 ? -1.0 : 1.0); vec3 c = min(texture2D(uIn, q).rgb, vec3(60.0)); float w = 1.0 / (1.0 + luma(c)); s += c * w; all += w; }
  float z = linear(texture2D(uDepth, vUv).r), e = (z - uDist) / z; e = sign(e) * max(0.0, abs(e) - 0.035);
  gl_FragColor = vec4(s / all, clamp(e * uAper, -1.0, 1.0));
}`;
export const BOKEH = /* glsl */ `
uniform sampler2D uIn; uniform vec2 uHalf; uniform float uMax;
void main(){
  vec4 c = texture2D(uIn, vUv); vec4 sum = vec4(c.rgb, 1.0) * 0.6; float a = ign(gl_FragCoord.xy) * 6.283, front = 0.0;
  for (int i = 1; i <= 34; i++) {
    float r = sqrt(float(i) / 34.0), t = a + float(i) * 2.399963; vec2 o = vec2(cos(t), sin(t)) * r * uMax; vec4 s = texture2D(uIn, vUv + o / uHalf);
    // a sharp thing never smears over a blurred one behind it; a blurred thing in front does smear over what is behind
    float reach = s.a < c.a ? abs(s.a) : min(abs(s.a), abs(c.a)), w = smoothstep(-0.06, 0.06, reach - r * 0.96); sum += vec4(s.rgb, 1.0) * w; front += w * step(s.a, -0.05);
  }
  gl_FragColor = vec4(sum.rgb / sum.a, max(abs(c.a), min(1.0, front / 9.0)));
}`;
export const DEFOCUS = /* glsl */ `
uniform sampler2D uIn, uBlur; void main(){ vec3 a = texture2D(uIn, vUv).rgb; vec4 b = texture2D(uBlur, vUv); gl_FragColor = vec4(mix(a, b.rgb, smoothstep(0.06, 0.34, b.a)), 1.0); }`;

/** Bloom: each level half the size of the one before, then added back up. */
export const DOWN = (first: boolean) => /* glsl */ `
uniform sampler2D uIn; uniform vec2 uTexel;
vec4 g(vec2 o){ vec3 c = min(texture2D(uIn, vUv + o * uTexel).rgb, vec3(300.0)); ${first ? "return vec4(c, 1.0) / (1.0 + luma(c));" : "return vec4(c, 1.0);"} }
void main(){
  vec4 m = g(vec2(-1, -1)) + g(vec2(1, -1)) + g(vec2(-1, 1)) + g(vec2(1, 1));
  vec4 s = m * 0.125 + g(vec2(0)) * 0.125 + (g(vec2(-2, 0)) + g(vec2(2, 0)) + g(vec2(0, -2)) + g(vec2(0, 2))) * 0.0625 + (g(vec2(-2, -2)) + g(vec2(2, -2)) + g(vec2(-2, 2)) + g(vec2(2, 2))) * 0.03125;
  gl_FragColor = vec4(s.rgb / s.a, 1.0);
}`;
export const UP = /* glsl */ `
uniform sampler2D uIn, uBig; uniform vec2 uTexel; uniform float uMix;
void main(){
  vec3 s = texture2D(uIn, vUv).rgb * 4.0;
  s += (texture2D(uIn, vUv + uTexel * vec2(-1, 0)).rgb + texture2D(uIn, vUv + uTexel * vec2(1, 0)).rgb + texture2D(uIn, vUv + uTexel * vec2(0, -1)).rgb + texture2D(uIn, vUv + uTexel * vec2(0, 1)).rgb) * 2.0;
  s += texture2D(uIn, vUv + uTexel * vec2(-1, -1)).rgb + texture2D(uIn, vUv + uTexel * vec2(1, -1)).rgb + texture2D(uIn, vUv + uTexel * vec2(-1, 1)).rgb + texture2D(uIn, vUv + uTexel * vec2(1, 1)).rgb;
  gl_FragColor = vec4(mix(texture2D(uBig, vUv).rgb, s / 16.0, uMix), 1.0);
}`;

/**
 * The last step: what the glass and the air right in front of it do (hot tarmac,
 * exhausts, rain drops), bloom, a filmic tone curve (AgX, after Troy Sobotka) with a
 * broadcast grade inside its log encoding, a touch of sharpening, and grain that hides
 * the steps between the screen's shades.
 */
export const FILM = (lens: boolean, bloom: boolean) => /* glsl */ `
uniform sampler2D uIn, uBloom, uDepth, uNoise; uniform vec2 uOut; uniform float uExposure, uGlow, uSharp, uEdge, uTime, uHeat, uDrops, uTan, uFrame; uniform vec4 uLook; uniform vec3 uTint, uUpV; uniform vec4 uJet[${JETS}], uJetEnd[${JETS}]; ${LENS}
const mat3 IN = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
const mat3 OUT = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
vec3 squash(vec3 c){ return c / (1.0 + luma(c)); }
${lens ? `
vec2 shimmer(vec2 p, float t){ return texture2D(uNoise, p + vec2(0.0, -t)).gr + texture2D(uNoise, p * 2.3 + vec2(0.37, -t * 1.7)).rg - 1.0; }
vec3 hash3(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
vec2 bend(vec2 uv, out float rim){
  vec2 o = vec2(0.0), wide = vec2(uOut.x / uOut.y, 1.0); rim = 0.0;
  if (uHeat > 0.0 || uJet[0].w > 0.0) {
    float z = linear(texture2D(uDepth, uv).r); vec3 ray = normalize(vec3((uv * 2.0 - 1.0) * wide * uTan, -1.0));
    float k = uHeat * smoothstep(90.0, 700.0, z) * exp(-abs(dot(ray, uUpV)) * 26.0);
    if (k > 0.01) o += shimmer(uv * wide * uTan * 34.0, uTime * 0.22) * k * 0.00019 / uTan;
    for (int i = 0; i < ${JETS}; i++) {
      if (uJet[i].w <= 0.0 || z < uJetEnd[i].w) continue;
      vec2 pa = (uv - uJet[i].xy) * wide, ba = (uJetEnd[i].xy - uJet[i].xy) * wide; float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-7), 0.0, 1.0), r = mix(uJet[i].z, uJetEnd[i].z, h);
      float m = smoothstep(r, r * 0.15, length(pa - ba * h)) * (1.0 - 0.8 * h); if (m > 0.01) o += shimmer(pa / uJet[i].z * 0.035 + float(i) * 0.3, uTime * 1.9) * m * uJet[i].w * uJet[i].z * 0.3;
    }
  }
  if (uDrops > 0.0) for (int l = 0; l < 2; l++) {
    float s = l == 0 ? 7.0 : 17.0; vec2 g = uv * wide * s + float(l) * 3.7, id = floor(g), f = fract(g) - 0.5;
    vec3 a = hash3(id + float(l) * 41.0); float age = uTime / (1.6 + 3.4 * a.x) + a.y, turn = floor(age); age -= turn;
    vec3 b = hash3(id + turn * 7.3 + 19.0); if (b.z > 0.3 * uDrops) continue;
    float r = (0.045 + 0.13 * a.z * b.x) * (1.0 - age * age); vec2 d = f - (b.xy - 0.5) * 0.5; d.y *= 0.8;
    float q = length(d) / r * (1.0 + 0.16 * sin(atan(d.y, d.x) * 3.0 + b.x * 40.0) + 0.09 * sin(atan(d.y, d.x) * 5.0 + b.y * 40.0));
    if (q < 1.0) { o -= d / s * 2.4 * smoothstep(1.0, 0.45, q) / wide; rim = max(rim, q * q * smoothstep(1.0, 0.8, q)); }
  }
  return uv + o;
}` : ""}
void main(){
  vec2 uv = vUv; float rim = 0.0; ${lens ? "uv = bend(vUv, rim);" : ""}
  vec3 c = texture2D(uIn, uv).rgb;
  if (uSharp > 0.0) {
    vec2 t = 1.0 / uOut; vec3 y = squash(c), n = squash(texture2D(uIn, uv + vec2(0.0, t.y)).rgb), s = squash(texture2D(uIn, uv - vec2(0.0, t.y)).rgb), e = squash(texture2D(uIn, uv + vec2(t.x, 0.0)).rgb), w = squash(texture2D(uIn, uv - vec2(t.x, 0.0)).rgb);
    vec3 lo = min(y, min(min(n, s), min(e, w))), hi = max(y, max(max(n, s), max(e, w))); y = clamp(y + (y * 4.0 - n - s - e - w) * uSharp, lo, hi); c = y / max(1e-3, 1.0 - luma(y));
  }
  ${bloom ? "c = mix(c, texture2D(uBloom, uv).rgb, uGlow);" : ""}
  c *= 1.0 - 0.16 * rim;
  vec2 q = vUv - 0.5; c *= 1.0 - uEdge * smoothstep(0.12, 0.62, dot(q, q));
  vec3 v = IN * max(c * uExposure * uTint, 0.0);
  v = clamp((log2(max(v, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
  vec3 a = v * v, b = a * a;
  v = 15.5 * b * a - 40.14 * b * v + 31.96 * b - 6.868 * a * v + 0.4298 * a + 0.1191 * v - 0.00232;
  v = pow(max(v * uLook.x, 0.0), vec3(uLook.y));
  float l = dot(v, vec3(0.2126, 0.7152, 0.0722));
  v = l + (v - l) * mix(0.85, uLook.z, smoothstep(0.03, 0.32, l)); // shadows keep little colour, as on film
  v = mix(v, v * v * (3.0 - 2.0 * v), uLook.w);
  v = clamp(OUT * v, 0.0, 1.0);
  float g = ign(gl_FragCoord.xy + 5.588238 * uFrame) + ign(gl_FragCoord.yx + 3.7 * uFrame + 40.0) - 1.0;
  gl_FragColor = vec4(v + g * (0.6 + 1.6 * (1.0 - l) * step(0.001, uGlow)) / 255.0, 1.0);
}`;
