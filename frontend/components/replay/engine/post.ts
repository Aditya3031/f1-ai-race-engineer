/** Image chain: ambient occlusion, motion blur, focus, bloom, film tone curve, edge smoothing. */
import * as THREE from "three";
import { BlendFunction, BloomEffect, DepthOfFieldEffect, Effect, EffectAttribute, EffectComposer, EffectPass, FXAAEffect, RenderPass, SMAAEffect, SMAAPreset, VignetteEffect } from "postprocessing";
import type { Quality } from "./quality";

const CARS = 6;
/** exhausts that can shimmer at once */
export const JETS = 3;
export interface LensState { time: number; heat: number; drops: number; jets: { p: { pos: THREE.Vector3; fwd: THREE.Vector3 }; d: number; power: number }[] }

/**
 * Light bent on its way to the sensor: hot air over sunlit tarmac (seen through
 * long lenses), hot exhaust, and rain on the glass of the cars' own cameras.
 */
class Lens extends Effect {
  constructor(noise: THREE.Texture) {
    super("Lens", /* glsl */ `
      uniform sampler2D uNoise; uniform float uTime, uHeat, uDrops, uTan; uniform vec3 uUp; uniform vec4 uJet[${JETS}], uJetEnd[${JETS}];
      float lensRim = 0.0;
      vec2 shimmer(vec2 p, float t){ return texture2D(uNoise, p + vec2(0.0, -t)).gr + texture2D(uNoise, p * 2.3 + vec2(0.37, -t * 1.7)).rg - 1.0; }
      vec3 hash3(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
      void mainUv(inout vec2 uv){
        vec2 o = vec2(0.0), wide = vec2(aspect, 1.0);
        if (uHeat > 0.0 || uJet[0].w > 0.0) {
          float z = -getViewZ(readDepth(uv));
          vec3 ray = normalize(vec3((uv * 2.0 - 1.0) * wide * uTan, -1.0));
          float k = uHeat * smoothstep(90.0, 700.0, z) * exp(-abs(dot(ray, uUp)) * 26.0);
          if (k > 0.01) o += shimmer(uv * wide * uTan * 34.0, uTime * 0.22) * k * 0.00019 / uTan;
          for (int i = 0; i < ${JETS}; i++) {
            if (uJet[i].w <= 0.0 || z < uJetEnd[i].w) continue;
            vec2 pa = (uv - uJet[i].xy) * wide, ba = (uJetEnd[i].xy - uJet[i].xy) * wide;
            float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-7), 0.0, 1.0), r = mix(uJet[i].z, uJetEnd[i].z, h);
            float m = smoothstep(r, r * 0.15, length(pa - ba * h)) * (1.0 - 0.8 * h);
            if (m > 0.01) o += shimmer(pa / uJet[i].z * 0.035 + float(i) * 0.3, uTime * 1.9) * m * uJet[i].w * uJet[i].z * 0.3;
          }
        }
        if (uDrops > 0.0) for (int l = 0; l < 2; l++) {
          float s = l == 0 ? 7.0 : 17.0; vec2 g = uv * wide * s + float(l) * 3.7, id = floor(g), f = fract(g) - 0.5;
          vec3 a = hash3(id + float(l) * 41.0); float age = uTime / (1.6 + 3.4 * a.x) + a.y, turn = floor(age); age -= turn;
          vec3 b = hash3(id + turn * 7.3 + 19.0); if (b.z > 0.3 * uDrops) continue;
          float r = (0.045 + 0.13 * a.z * b.x) * (1.0 - age * age);
          vec2 d = f - (b.xy - 0.5) * 0.5; d.y *= 0.8; float q = length(d) / r * (1.0 + 0.16 * sin(atan(d.y, d.x) * 3.0 + b.x * 40.0) + 0.09 * sin(atan(d.y, d.x) * 5.0 + b.y * 40.0));
          if (q < 1.0) { o -= d / s * 2.4 * smoothstep(1.0, 0.45, q) / wide; lensRim = max(lensRim, q * q * smoothstep(1.0, 0.8, q)); }
        }
        uv += o;
      }
      void mainImage(const in vec4 c, const in vec2 uv, out vec4 o){ o = vec4(c.rgb * (1.0 - 0.16 * lensRim), c.a); }`, {
      attributes: EffectAttribute.DEPTH,
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([
        ["uNoise", new THREE.Uniform(noise)], ["uTime", new THREE.Uniform(0)], ["uHeat", new THREE.Uniform(0)], ["uDrops", new THREE.Uniform(0)], ["uTan", new THREE.Uniform(0.4)],
        ["uUp", new THREE.Uniform(new THREE.Vector3(0, 1, 0))],
        ["uJet", new THREE.Uniform(Array.from({ length: JETS }, () => new THREE.Vector4()))], ["uJetEnd", new THREE.Uniform(Array.from({ length: JETS }, () => new THREE.Vector4()))],
      ]),
    });
  }
  aim(cam: THREE.PerspectiveCamera, s: LensState) {
    const u = this.uniforms, tan = Math.tan((cam.fov * Math.PI) / 360), jet = u.get("uJet")!.value as THREE.Vector4[], end = u.get("uJetEnd")!.value as THREE.Vector4[];
    u.get("uTime")!.value = s.time % 600;
    u.get("uHeat")!.value = s.heat;
    u.get("uDrops")!.value = s.drops > 0.05 ? s.drops : 0;
    u.get("uTan")!.value = tan;
    (u.get("uUp")!.value as THREE.Vector3).set(0, 1, 0).transformDirection(cam.matrixWorldInverse);
    for (let i = 0; i < JETS; i++) {
      const j = s.jets[i];
      jet[i].w = 0;
      if (!j) continue;
      const r = 1 / (2 * tan * Math.max(1, j.d)); // one metre at that distance, in picture heights
      A.copy(j.p.pos).addScaledVector(j.p.fwd, -2.2).setY(j.p.pos.y + 0.52).project(cam);
      if (A.z > 1) continue;
      B.copy(j.p.pos).addScaledVector(j.p.fwd, -4.6).setY(j.p.pos.y + 1.15).project(cam);
      jet[i].set(A.x * 0.5 + 0.5, A.y * 0.5 + 0.5, 0.16 * r, j.power);
      end[i].set(B.x * 0.5 + 0.5, B.y * 0.5 + 0.5, 0.6 * r, j.d + 0.5);
    }
  }
}
const A = new THREE.Vector3(), B = new THREE.Vector3();

/**
 * Motion blur from camera movement, worked out from depth. Pixels that belong to
 * a car are first moved back by what that car itself travelled since the last
 * picture, so the car being followed stays sharp while the background streaks.
 */
class MotionBlur extends Effect {
  constructor() {
    super("MotionBlur", /* glsl */ `
      uniform mat4 uInv, uPrev; uniform float uShutter; uniform vec3 uCar[${CARS}]; uniform vec3 uVel[${CARS}]; uniform vec3 uFwd[${CARS}];
      void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor){
        vec4 w = uInv * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0); w /= w.w;
        for (int i = 0; i < ${CARS}; i++) {
          vec3 d = w.xyz - uCar[i];
          float along = dot(d, uFwd[i]), high = d.y - along * uFwd[i].y;
          if (high > 0.04 && high < 1.35 && abs(along) < 3.3 && abs(dot(d.xz, vec2(-uFwd[i].z, uFwd[i].x))) < 1.25) { w.xyz -= uVel[i]; break; }
        }
        vec4 p = uPrev * vec4(w.xyz, 1.0);
        vec2 v = (uv - (p.xy / p.w * 0.5 + 0.5)) * uShutter;
        float l = length(v * resolution);
        if (l < 1.0 || p.w <= 0.0) { outputColor = inputColor; return; }
        v *= min(1.0, 42.0 / l);
        float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
        vec3 sum = vec3(0.0);
        for (int i = 0; i < 9; i++) sum += min(texture2D(inputBuffer, uv + v * ((float(i) + j) / 8.0 - 0.5)).rgb, vec3(12.0));
        outputColor = vec4(sum / 9.0, inputColor.a);
      }`, {
      attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION,
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([
        ["uInv", new THREE.Uniform(new THREE.Matrix4())],
        ["uPrev", new THREE.Uniform(new THREE.Matrix4())],
        ["uShutter", new THREE.Uniform(0)],
        ["uCar", new THREE.Uniform(Array.from({ length: CARS }, () => new THREE.Vector3(0, -999, 0)))],
        ["uVel", new THREE.Uniform(Array.from({ length: CARS }, () => new THREE.Vector3()))],
        ["uFwd", new THREE.Uniform(Array.from({ length: CARS }, () => new THREE.Vector3(1, 0, 0)))],
      ]),
    });
  }
}

/**
 * Reflections in the road, traced through the picture's own depth. The road writes
 * how mirror-like it is into the alpha channel (see `mirror` in shared.ts); only
 * those pixels pay for the search. What is off screen falls back to the sky
 * reflection the surface already has.
 */
class Mirror extends Effect {
  constructor(noise: THREE.Texture) {
    super("Mirror", /* glsl */ `
      uniform mat4 uProj, uInvP, uCamW; uniform vec3 uUp, uEast, uSouth; uniform sampler2D uNoise; uniform float uRough;
      vec3 viewAt(vec2 uv, float d){ vec4 p = uInvP * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
      void mainImage(const in vec4 ic, const in vec2 uv, const in float depth, out vec4 oc){
        float k = 1.0 - ic.a;
        oc = vec4(ic.rgb, 1.0);
        if (k < 0.012 || depth > 0.99999) return;
        vec3 P = viewAt(uv, depth), V = normalize(P);
        vec3 W = (uCamW * vec4(P, 1.0)).xyz;
        float near = 1.0 - smoothstep(20.0, 90.0, -P.z);
        vec2 rip = (texture2D(uNoise, W.xz * 0.23).rg + texture2D(uNoise, W.zx * 0.91 + 0.3).gr - 1.0) * uRough * (0.3 + 0.7 * near);
        vec3 R = reflect(V, normalize(uUp + uEast * rip.x + uSouth * rip.y));
        float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        float t = 0.12 + 0.3 * jitter, step0 = 0.3, prev = 0.0, got = 0.0;
        vec2 s = uv;
        for (int i = 0; i < 26; i++) {
          vec3 q = P + R * t;
          vec4 c = uProj * vec4(q, 1.0);
          if (c.w <= 0.05) break;
          s = c.xy / c.w * 0.5 + 0.5;
          if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0) break;
          float gap = getViewZ(readDepth(s)) - q.z;
          if (gap > 0.0 && gap < max(1.1, step0 * 1.7)) { got = 1.0; break; }
          prev = t; t += step0; step0 *= 1.24;
        }
        if (got < 0.5) return;
        float a = prev, b = t;
        for (int i = 0; i < 4; i++) {
          float m = (a + b) * 0.5; vec3 q = P + R * m; vec4 c = uProj * vec4(q, 1.0);
          s = c.xy / c.w * 0.5 + 0.5;
          if (getViewZ(readDepth(s)) - q.z > 0.0) b = m; else a = m;
        }
        // a rough film smears the image, mostly up and down, more the farther it has travelled
        float smear = clamp(uRough * 0.55 * b / -P.z, 0.0015, 0.05);
        vec3 sum = vec3(0.0); float all = 0.0;
        for (int i = -3; i <= 3; i++) {
          float o = (float(i) + jitter - 0.5) / 3.0, w = 1.0 - 0.7 * abs(o);
          vec4 c = texture2D(inputBuffer, s + vec2(o * smear * 0.22, o * smear));
          w *= smoothstep(0.6, 1.0, c.a) + 0.02; // the road does not mirror itself
          sum += min(c.rgb, vec3(9.0)) * w; all += w;
        }
        float edge = smoothstep(0.0, 0.07, s.x) * smoothstep(1.0, 0.93, s.x) * smoothstep(1.0, 0.9, s.y) * smoothstep(0.0, 0.03, s.y);
        oc.rgb = mix(ic.rgb, sum / all, k * edge * smoothstep(0.05, 0.6, all / 4.0));
      }`, {
      attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION,
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([
        ["uProj", new THREE.Uniform(new THREE.Matrix4())], ["uInvP", new THREE.Uniform(new THREE.Matrix4())], ["uCamW", new THREE.Uniform(new THREE.Matrix4())],
        ["uUp", new THREE.Uniform(new THREE.Vector3(0, 1, 0))], ["uEast", new THREE.Uniform(new THREE.Vector3(1, 0, 0))], ["uSouth", new THREE.Uniform(new THREE.Vector3(0, 0, 1))],
        ["uNoise", new THREE.Uniform(noise)], ["uRough", new THREE.Uniform(0.03)],
      ]),
    });
  }
  aim(cam: THREE.PerspectiveCamera, rough: number) {
    const u = this.uniforms, v = cam.matrixWorldInverse;
    (u.get("uProj")!.value as THREE.Matrix4).copy(cam.projectionMatrix);
    (u.get("uInvP")!.value as THREE.Matrix4).copy(cam.projectionMatrixInverse);
    (u.get("uCamW")!.value as THREE.Matrix4).copy(cam.matrixWorld);
    (u.get("uUp")!.value as THREE.Vector3).set(0, 1, 0).transformDirection(v);
    (u.get("uEast")!.value as THREE.Vector3).set(1, 0, 0).transformDirection(v);
    (u.get("uSouth")!.value as THREE.Vector3).set(0, 0, 1).transformDirection(v);
    u.get("uRough")!.value = rough;
  }
}

export class Post {
  readonly composer: EffectComposer;
  private blur: MotionBlur | null = null;
  private mirror: Mirror | null = null;
  private mirrorPass: EffectPass | null = null;
  private dofPass: EffectPass | null = null;
  private dof: DepthOfFieldEffect | null = null;
  readonly film = new Film();
  private lens: Lens | null = null;
  private prev = new THREE.Matrix4();
  private vp = new THREE.Matrix4();
  private vignette: VignetteEffect;

  static async create(r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera, q: Quality, noise: THREE.Texture) {
    const n8 = q.ao === "off" ? null : await import("n8ao");
    return new Post(r, scene, cam, q, noise, n8);
  }

  private constructor(private r: THREE.WebGLRenderer, scene: THREE.Scene, private cam: THREE.PerspectiveCamera, private q: Quality, noise: THREE.Texture, n8: typeof import("n8ao") | null) {
    this.composer = new EffectComposer(r, { frameBufferType: THREE.HalfFloatType, multisampling: q.msaa });
    this.composer.addPass(new RenderPass(scene, cam));
    if (q.mirror) {
      this.mirror = new Mirror(noise);
      this.composer.addPass((this.mirrorPass = new EffectPass(cam, this.mirror)));
    }
    if (n8) {
      const size = r.getDrawingBufferSize(new THREE.Vector2());
      const ao = new n8.N8AOPostPass(scene, cam, size.x, size.y);
      Object.assign(ao.configuration, { aoRadius: 1.6, distanceFalloff: 0.8, intensity: 2.6, halfRes: q.ao === "half", gammaCorrection: false, transparencyAware: false });
      ao.setQualityMode(q.ao === "full" ? "Medium" : "Performance");
      this.composer.addPass(ao);
    }
    if (q.motionBlur) {
      this.blur = new MotionBlur();
      this.composer.addPass(new EffectPass(cam, this.blur));
    }
    if (q.dof) {
      this.dof = new DepthOfFieldEffect(cam, { focusDistance: 0, bokehScale: 2.4, resolutionScale: 0.5 });
      this.dof.target = new THREE.Vector3();
      this.dofPass = new EffectPass(cam, this.dof);
      this.dofPass.enabled = false;
      this.composer.addPass(this.dofPass);
    }
    this.vignette = new VignetteEffect({ offset: 0.28, darkness: 0.42 });
    const fx: Effect[] = [];
    if (q.bloom) fx.push(new BloomEffect({ mipmapBlur: true, luminanceThreshold: 2.2, luminanceSmoothing: 1.2, intensity: 0.42, radius: 0.72 }));
    if (q.motionBlur) fx.push((this.lens = new Lens(noise)));
    fx.push(this.film, this.vignette);
    this.composer.addPass(new EffectPass(cam, ...fx));
    if (q.smaa) this.composer.addPass(new EffectPass(cam, q.name === "low" ? new FXAAEffect() : new SMAAEffect({ preset: SMAAPreset.MEDIUM })));
    this.depthUsers = [...this.composer.passes.map((p) => (p as unknown as { fullscreenMaterial?: THREE.Material }).fullscreenMaterial), this.dof?.cocMaterial].filter((m): m is THREE.ShaderMaterial => !!(m as THREE.ShaderMaterial | undefined)?.uniforms?.cameraNear);
  }

  private depthUsers: THREE.ShaderMaterial[] = [];
  resize(w: number, h: number) { this.composer.setSize(w, h, false); }

  render(dt: number, o: { cut: boolean; exposure: number; focus: THREE.Vector3; dof: number; cars: { pos: THREE.Vector3; step: THREE.Vector3; fwd: THREE.Vector3 }[]; moving: boolean; wet: number; night: boolean; lens: LensState }) {
    this.film.uniforms.get("uExposure")!.value = o.exposure;
    // shots differ in how close the lens may see; the library only reads that once
    for (const m of this.depthUsers) m.uniforms.cameraNear.value = this.cam.near;
    this.lens?.aim(this.cam, o.lens);
    if (this.mirror && this.mirrorPass) {
      this.mirrorPass.enabled = o.wet > 0.02 || o.night;
      if (this.mirrorPass.enabled) this.mirror.aim(this.cam, o.wet > 0.02 ? 0.075 - 0.035 * o.wet : 0.12);
    }
    if (this.dofPass && this.dof) {
      this.dofPass.enabled = o.dof > 0;
      if (o.dof > 0) {
        this.dof.target!.copy(o.focus);
        this.dof.bokehScale = 2.4 * o.dof;
        const d = this.cam.position.distanceTo(o.focus);
        this.dof.cocMaterial.focusRange = Math.max(3.4, d * 0.9);
      }
    }
    if (this.blur) {
      this.vp.multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse);
      const u = this.blur.uniforms;
      (u.get("uInv")!.value as THREE.Matrix4).copy(this.vp).invert();
      (u.get("uPrev")!.value as THREE.Matrix4).copy(o.cut ? this.vp : this.prev);
      u.get("uShutter")!.value = o.moving && !o.cut ? Math.min(1, (this.q.motionBlur * 0.02) / Math.max(dt, 0.001)) : 0;
      const cars = u.get("uCar")!.value as THREE.Vector3[], step = u.get("uVel")!.value as THREE.Vector3[], fwd = u.get("uFwd")!.value as THREE.Vector3[];
      for (let i = 0; i < CARS; i++) {
        if (o.cars[i]) { cars[i].copy(o.cars[i].pos); step[i].copy(o.cars[i].step); fwd[i].copy(o.cars[i].fwd); } else cars[i].set(0, -999, 0);
      }
      this.prev.copy(this.vp);
    }
    this.composer.render(dt);
  }

  dispose() { this.composer.dispose(); }
}

/**
 * The film stage: exposure, a filmic tone curve (AgX, after Troy Sobotka) and a
 * broadcast grade applied inside its log encoding, where contrast and colour can
 * be pushed without clipping bright paint or lamps to flat patches.
 */
export class Film extends Effect {
  constructor() {
    super("Film", /* glsl */ `
      uniform float uExposure; uniform vec4 uLook; uniform vec3 uTint;
      const mat3 IN = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
      const mat3 OUT = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
      void mainImage(const in vec4 c, const in vec2 uv, out vec4 o){
        vec3 v = IN * max(c.rgb * uExposure * uTint, 0.0);
        v = clamp((log2(max(v, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
        vec3 a = v * v, b = a * a;
        v = 15.5 * b * a - 40.14 * b * v + 31.96 * b - 6.868 * a * v + 0.4298 * a + 0.1191 * v - 0.00232;
        v = pow(max(v * uLook.x, 0.0), vec3(uLook.y));                    // slope, contrast
        float l = dot(v, vec3(0.2126, 0.7152, 0.0722));
        v = l + (v - l) * uLook.z;                                        // colour
        v = mix(v, v * v * (3.0 - 2.0 * v), uLook.w);                     // shoulder and toe
        o = vec4(pow(clamp(OUT * v, 0.0, 1.0), vec3(2.2)), c.a);
      }`, {
      uniforms: new Map<string, THREE.Uniform>([
        ["uExposure", new THREE.Uniform(1)],
        ["uLook", new THREE.Uniform(new THREE.Vector4(1.04, 1.2, 1.28, 0.24))],
        ["uTint", new THREE.Uniform(new THREE.Vector3(1, 1, 1))],
      ]),
    });
  }
}
