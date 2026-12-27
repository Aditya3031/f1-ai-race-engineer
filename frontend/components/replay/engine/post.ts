/** Image chain: ambient occlusion, motion blur, focus, bloom, film tone curve, edge smoothing. */
import * as THREE from "three";
import { BlendFunction, BloomEffect, DepthOfFieldEffect, Effect, EffectAttribute, EffectComposer, EffectPass, RenderPass, SMAAEffect, SMAAPreset, ToneMappingEffect, ToneMappingMode, VignetteEffect } from "postprocessing";
import type { Quality } from "./quality";

const CARS = 6;

/**
 * Motion blur from camera movement, worked out from depth. Pixels that belong to
 * a car are moved back by that car's own velocity first, so the car being
 * followed stays sharp while the background streaks.
 */
class MotionBlur extends Effect {
  constructor() {
    super("MotionBlur", /* glsl */ `
      uniform mat4 uInv, uPrev; uniform float uShutter; uniform vec3 uCar[${CARS}]; uniform vec3 uVel[${CARS}];
      void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor){
        vec4 w = uInv * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0); w /= w.w;
        for (int i = 0; i < ${CARS}; i++) {
          vec3 d = w.xyz - uCar[i];
          if (d.y > 0.05 && d.y < 1.4 && dot(d.xz, d.xz) < 9.0) { w.xyz -= uVel[i]; break; }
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
      ]),
    });
  }
}

export class Post {
  readonly composer: EffectComposer;
  private blur: MotionBlur | null = null;
  private dofPass: EffectPass | null = null;
  private dof: DepthOfFieldEffect | null = null;
  private tone: ToneMappingEffect;
  private prev = new THREE.Matrix4();
  private vp = new THREE.Matrix4();
  private vignette: VignetteEffect;

  static async create(r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera, q: Quality) {
    const n8 = q.ao === "off" ? null : await import("n8ao");
    return new Post(r, scene, cam, q, n8);
  }

  private constructor(private r: THREE.WebGLRenderer, scene: THREE.Scene, private cam: THREE.PerspectiveCamera, private q: Quality, n8: typeof import("n8ao") | null) {
    this.composer = new EffectComposer(r, { frameBufferType: THREE.HalfFloatType, multisampling: q.msaa });
    this.composer.addPass(new RenderPass(scene, cam));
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
    this.tone = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
    this.vignette = new VignetteEffect({ offset: 0.28, darkness: 0.42 });
    const fx: Effect[] = [];
    if (q.bloom) fx.push(new BloomEffect({ mipmapBlur: true, luminanceThreshold: 2.2, luminanceSmoothing: 1.2, intensity: 0.42, radius: 0.72 }));
    fx.push(this.tone, new Grade(), this.vignette);
    this.composer.addPass(new EffectPass(cam, ...fx));
    if (q.smaa) this.composer.addPass(new EffectPass(cam, new SMAAEffect({ preset: SMAAPreset.MEDIUM })));
  }

  resize(w: number, h: number) { this.composer.setSize(w, h, false); }

  render(dt: number, o: { cut: boolean; exposure: number; focus: THREE.Vector3; dof: number; cars: { pos: THREE.Vector3; vel: THREE.Vector3 }[]; moving: boolean }) {
    this.r.toneMappingExposure = o.exposure;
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
      const cars = u.get("uCar")!.value as THREE.Vector3[], vel = u.get("uVel")!.value as THREE.Vector3[];
      for (let i = 0; i < CARS; i++) {
        if (o.cars[i]) { cars[i].copy(o.cars[i].pos); vel[i].copy(o.cars[i].vel).multiplyScalar(dt); } else cars[i].set(0, -999, 0);
      }
      this.prev.copy(this.vp);
    }
    this.composer.render(dt);
  }

  dispose() { this.composer.dispose(); }
}

/** A light broadcast grade after the tone curve: a little contrast and colour. */
class Grade extends Effect {
  constructor() {
    super("Grade", /* glsl */ `
      void mainImage(const in vec4 c, const in vec2 uv, out vec4 o){
        vec3 x = clamp(c.rgb, 0.0, 1.0);
        float l = dot(x, vec3(0.2126, 0.7152, 0.0722));
        x = mix(vec3(l), x, 1.26);
        x = mix(x, x * x * (3.0 - 2.0 * x), 0.55);
        o = vec4(clamp(x, 0.0, 1.0), c.a);
      }`);
  }
}
