/**
 * The image chain. In order, for every picture:
 *
 *   scene      drawn through a slightly shifted lens, in linear light, with its depth
 *   shade      how open to the sky each spot is, and small shadows (used by the next picture's materials)
 *   air        sunlight cut into shafts, beams of floodlights
 *   join       reflections in wet or lamplit tarmac, and the air laid over the scene
 *   steady     several pictures combined into one with smooth, still edges, at full screen size
 *   smear      motion blur        focus  depth of field        late  rain and sparks
 *   bloom, film
 *
 * The scene may be drawn smaller than the screen: `steady` rebuilds the full size from
 * several pictures, which is how weak graphics chips keep a sharp image.
 */
import * as THREE from "three";
import { LAMPS } from "./lamps";
import { AIR, BOKEH, DEFOCUS, DEPTH, DOWN, FILM, FOCUS, JETS, JOIN, MOVERS, pass, SHADE, SMEAR, SOFTEN, STEADY, UP } from "./passes";
import type { Quality } from "./quality";
import type { WorldUniforms } from "./shared";
import type { Sky } from "./sky";

export { JETS, MOVERS } from "./passes";
export interface LensState { time: number; heat: number; drops: number; jets: { p: { pos: THREE.Vector3; fwd: THREE.Vector3 }; d: number; power: number }[] }
/** a car's place now and in the last picture */
export interface Mover { now: THREE.Matrix4; was: THREE.Matrix4 }
export interface Frame { cut: boolean; moving: boolean; /** driving: no motion blur, detail kept at speed, corners hardly darkened */ crisp?: boolean; focus: THREE.Vector3; /** metres to what is sharp, if not to the focus itself */ focusAt?: number; dof: number; cars: Mover[]; wet: number; rain: number; lens: LensState; sky: Sky }

const u = <T>(value: T) => ({ value });
const half = (w: number, h: number, more: THREE.RenderTargetOptions = {}) =>
  new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, ...more });
const halton = (i: number, b: number) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

const LEVELS = 6;

export class Post {
  /** drawn after everything has been steadied: thin, fast, bright things that averaging would wipe out */
  readonly late = new THREE.Scene();
  readonly tint = new THREE.Vector3(1, 1, 1);
  /** contrast, colour: see FILM */
  readonly look = new THREE.Vector4(1.065, 1.1, 1.28, 0.45);
  glow = 0.03;
  private lens = { uA: u(new THREE.Vector2()), uB: u(new THREE.Vector2()), uNF: u(new THREE.Vector2()) };
  private hist = {
    uInv: u(new THREE.Matrix4()), uBack: u(new THREE.Matrix4()), uPrevVP: u(new THREE.Matrix4()), uNowVP: u(new THREE.Matrix4()), uCars: u(0),
    uCarInv: u(Array.from({ length: MOVERS }, () => new THREE.Matrix4())), uCarWas: u(Array.from({ length: MOVERS }, () => new THREE.Matrix4())),
  };
  private frameU: { value: number };
  private size = u(new THREE.Vector2(1, 1));
  private halfSize = u(new THREE.Vector2(1, 1));
  private out = u(new THREE.Vector2(1, 1));
  private jit = u(new THREE.Vector2());
  private jitUv = u(new THREE.Vector2());
  private depthU = u<THREE.Texture | null>(null);
  private zU = u<THREE.Texture | null>(null);
  private time = u(0);

  private rtScene: THREE.WebGLRenderTarget;
  private rtZ: THREE.WebGLRenderTarget;
  private rtShade: THREE.WebGLRenderTarget[] = [];
  private rtAir: THREE.WebGLRenderTarget;
  private rtJoin: THREE.WebGLRenderTarget;
  private rtHist: THREE.WebGLRenderTarget[];
  private rtSmear: THREE.WebGLRenderTarget;
  private rtSoft: THREE.WebGLRenderTarget[];
  private rtFocus: THREE.WebGLRenderTarget;
  private rtDown: THREE.WebGLRenderTarget[];
  private rtUp: THREE.WebGLRenderTarget[];
  private m: Record<string, THREE.ShaderMaterial> = {};

  private quad: THREE.Mesh;
  private flat = new THREE.Scene();
  private eye = new THREE.Camera();
  private n = 0;
  private fresh = true;
  private proj = new THREE.Matrix4();
  private vpj = new THREE.Matrix4();

  constructor(private r: THREE.WebGLRenderer, private scene: THREE.Scene, private cam: THREE.PerspectiveCamera, private q: Quality, private W: WorldUniforms) {
    const depth = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    this.rtScene = half(4, 4, { depthBuffer: true, depthTexture: depth });
    this.depthU.value = W.uSolid.value = depth;
    this.rtZ = new THREE.WebGLRenderTarget(4, 4, { type: THREE.FloatType, format: THREE.RedFormat, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
    this.zU.value = this.rtZ.texture;
    this.rtShade = [half(4, 4), half(4, 4)];
    this.rtAir = half(4, 4);
    this.rtJoin = half(4, 4);
    this.rtHist = [half(4, 4), half(4, 4)];
    this.rtSmear = half(4, 4);
    this.rtSoft = [half(4, 4), half(4, 4)];
    this.rtFocus = half(4, 4);
    this.rtDown = Array.from({ length: LEVELS }, () => half(4, 4));
    this.rtUp = Array.from({ length: LEVELS - 1 }, () => half(4, 4));
    this.frameU = W.uFrame;

    const { lens, hist } = this, z = { uZ: this.zU }, f = { uFrame: this.frameU }, noise = { uNoise: W.uNoise };
    this.m.depth = pass(DEPTH, { ...lens, uDepth: this.depthU, uScene: u(this.rtScene.texture) });
    this.m.shade = pass(SHADE, { ...lens, ...z, ...f, uSize: this.halfSize, uSunK: W.uSunK, uReach: u(1.15), uSun: u(new THREE.Vector3()) });
    this.m.soften = pass(SOFTEN, { uIn: u(this.rtShade[0].texture), uSize: this.halfSize });
    if (q.air) this.m.air = pass(AIR(LAMPS, q.air), {
      ...lens, ...z, ...f, ...noise, uSize: this.halfSize, uShadow: W.uMidShadow, uMidMat: W.uMidMat, uMidOn: W.uMidOn, uFarShadow: W.uFarShadow, uFarMat: W.uFarMat, uFarOn: W.uFarOn, uCamW: u(new THREE.Matrix4()), uCam: u(new THREE.Vector3()),
      uTime: this.time, uDensity: u(0), uMist: u(0), uFloor: u(0), uFlood: W.uFlood, uSunW: W.uSunDir, uSunC: u(new THREE.Color()), uSkyC: u(new THREE.Color()), uLamps: W.uLamps, uLampDir: W.uLampDir,
    });
    this.m.join = pass(JOIN(q.mirrorSteps || 1), {
      ...lens, ...z, ...f, ...noise, uScene: u(this.rtScene.texture), uDepth: this.depthU, uAir: u(this.rtAir.texture), uSize: this.size, uHalf: this.halfSize, uProj: u(new THREE.Matrix4()), uCamW: u(new THREE.Matrix4()),
      uUp: u(new THREE.Vector3()), uEast: u(new THREE.Vector3()), uSouth: u(new THREE.Vector3()), uOpen: u(new THREE.Vector3()), uRough: u(0.03), uMirror: u(0), uAirOn: u(0),
    });
    this.m.steady = pass(STEADY(q.name !== "low"), { ...hist, uCur: u(null), uDepth: this.depthU, uHist: u(null), uSize: this.size, uOut: this.out, uJit: this.jit, uJitUv: this.jitUv, uReset: u(1), uCrisp: u(0), uKeep: u(0.07) });
    if (q.motionBlur) this.m.smear = pass(SMEAR(q.name === "ultra" ? 15 : 10), { ...hist, ...f, uIn: u(null), uDepth: this.depthU, uOut: this.out, uJitUv: this.jitUv, uShutter: u(0) });
    if (q.dof) {
      this.m.focus = pass(FOCUS, { ...lens, uIn: u(null), uDepth: this.depthU, uOut: this.out, uDist: u(10), uAper: u(1) });
      this.m.bokeh = pass(BOKEH, { uIn: u(this.rtSoft[0].texture), uHalf: u(new THREE.Vector2()), uMax: u(12) });
      this.m.defocus = pass(DEFOCUS, { uIn: u(null), uBlur: u(this.rtSoft[1].texture) });
    }
    if (q.bloom) {
      this.m.first = pass(DOWN(true), { uIn: u(null), uTexel: u(new THREE.Vector2()) });
      this.m.down = pass(DOWN(false), { uIn: u(null), uTexel: u(new THREE.Vector2()) });
      this.m.up = pass(UP, { uIn: u(null), uBig: u(null), uTexel: u(new THREE.Vector2()), uMix: u(0.5) });
    }
    this.m.film = pass(FILM(q.motionBlur > 0, q.bloom), {
      ...lens, ...noise, ...f, uIn: u(null), uBloom: u(this.rtUp[0].texture), uDepth: this.depthU, uOut: this.out, uExposure: u(1), uGlow: u(0), uEdge: u(0.34), uSharp: u(0.16), uTime: this.time, uHeat: u(0), uDrops: u(0), uTan: u(0.4),
      uLook: u(this.look), uTint: u(this.tint), uUpV: u(new THREE.Vector3(0, 1, 0)), uJet: u(Array.from({ length: JETS }, () => new THREE.Vector4())), uJetEnd: u(Array.from({ length: JETS }, () => new THREE.Vector4())),
    });

    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(g);
    this.quad.frustumCulled = false;
    this.flat.add(this.quad);
    this.flat.matrixWorldAutoUpdate = false;
  }

  /** where the scene is drawn: shaders have to be compiled for it */
  get target() { return this.rtScene; }

  /** size on screen and the size the scene is drawn at, in pixels */
  resize(w: number, h: number, scale: number) {
    const rw = Math.max(8, Math.round(w * scale)), rh = Math.max(8, Math.round(h * scale)), hw = rw >> 1, hh = rh >> 1;
    if (this.out.value.x !== w || this.out.value.y !== h) {
      this.out.value.set(w, h);
      for (const t of this.rtHist) t.setSize(w, h);
      if (this.q.motionBlur) this.rtSmear.setSize(w, h);
      if (this.q.dof) { this.rtFocus.setSize(w, h); for (const t of this.rtSoft) t.setSize(w >> 1, h >> 1); this.m.bokeh.uniforms.uHalf.value.set(w >> 1, h >> 1); }
      if (this.q.bloom) this.rtDown.forEach((t, i) => { const a = Math.max(2, w >> (i + 1)), b = Math.max(2, h >> (i + 1)); t.setSize(a, b); this.rtUp[i]?.setSize(a, b); });
      this.fresh = true;
    }
    if (this.size.value.x === rw && this.size.value.y === rh) return;
    this.size.value.set(rw, rh);
    this.halfSize.value.set(hw, hh);
    this.rtScene.setSize(rw, rh);
    this.rtJoin.setSize(rw, rh);
    for (const t of [this.rtZ, ...this.rtShade, this.rtAir]) t.setSize(hw, hh);
    this.W.uAOOn.value = 0;
  }

  private draw(m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) {
    this.quad.material = m;
    this.r.setRenderTarget(to);
    this.r.render(this.flat, this.eye);
  }

  render(dt: number, o: Frame) {
    const { r, cam, q, W, m, lens, hist } = this, auto = r.autoClear, { x: rw, y: rh } = this.size.value;
    this.n++;
    this.frameU.value = this.n % 64;
    this.time.value = o.lens.time % 600;
    // the lens moves by a fraction of a pixel each time, evenly over the pixel
    const scale = this.out.value.x / rw, seq = Math.min(64, Math.ceil(12 * scale * scale)), k = (this.n % seq) + 1, jx = halton(k, 2) - 0.5, jy = halton(k, 3) - 0.5;
    this.jit.value.set(jx, jy);
    this.jitUv.value.set(jx / rw, jy / rh);
    hist.uNowVP.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.proj.copy(cam.projectionMatrix);
    const P = cam.projectionMatrix.elements;
    P[8] += (2 * jx) / rw;
    P[9] += (2 * jy) / rh;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    this.vpj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    lens.uA.value.set(1 / P[0], 1 / P[5]);
    lens.uB.value.set(P[8], P[9]);
    lens.uNF.value.set(cam.near, cam.far);
    W.uSolidK.value.set(cam.near, cam.far, 1 / this.out.value.x, 1 / this.out.value.y);
    if (o.cut) W.uAOOn.value = 0;
    W.uAOAt.value.forEach((at, i) => {
      const c = o.cars[i], N = c?.now.elements, B = c?.was.elements;
      if (!N || !B) { at.set(0, -1e6, 0, 0); W.uAOStep.value[i].set(0, 0, 0); return; }
      at.set(N[12], N[13], N[14], 0);
      W.uAOStep.value[i].set(B[12] - N[12], B[13] - N[13], B[14] - N[14]);
    });

    r.autoClear = false;
    r.setRenderTarget(this.rtScene);
    r.clear();
    r.render(this.scene, cam);

    const shafts = !!m.air && o.sky.airDensity > 0, mirror = q.mirrorSteps > 0 && (o.wet > 0.02 || o.sky.night);
    if (q.ao || shafts) this.draw(m.depth, this.rtZ);
    if (q.ao) {
      m.shade.uniforms.uSun.value.copy(W.uSunDir.value).transformDirection(cam.matrixWorldInverse);
      this.draw(m.shade, this.rtShade[0]);
      this.draw(m.soften, this.rtShade[1]);
      W.uAO.value = this.rtShade[1].texture;
      W.uAOMat.value.copy(this.vpj);
      W.uAOOn.value = 1;
    }
    if (shafts) {
      const a = m.air.uniforms;
      a.uCamW.value.copy(cam.matrixWorld);
      a.uCam.value.copy(cam.position);
      a.uDensity.value = o.sky.airDensity;
      a.uMist.value = o.sky.mist;
      a.uFloor.value = o.focus.y - 1;
      a.uSunC.value.copy(o.sky.sun.color).multiplyScalar(o.sky.sun.intensity);
      a.uSkyC.value.copy(o.sky.air).multiplyScalar(12.566);
      this.draw(m.air, this.rtAir);
    }
    let cur = this.rtScene.texture;
    if (shafts || mirror) {
      const j = m.join.uniforms, v = cam.matrixWorldInverse;
      j.uMirror.value = mirror ? 1 : 0;
      j.uAirOn.value = shafts ? 1 : 0;
      j.uProj.value.copy(cam.projectionMatrix);
      j.uCamW.value.copy(cam.matrixWorld);
      j.uUp.value.set(0, 1, 0).transformDirection(v);
      j.uEast.value.set(1, 0, 0).transformDirection(v);
      j.uSouth.value.set(0, 0, 1).transformDirection(v);
      (j.uOpen.value as THREE.Vector3).setFromColor(W.uHaze.value).multiplyScalar(0.9);
      j.uRough.value = o.wet > 0.02 ? 0.075 - 0.035 * o.wet : 0.12;
      this.draw(m.join, this.rtJoin);
      cur = this.rtJoin.texture;
    }

    // what moved, and by how much
    hist.uInv.value.copy(this.vpj).invert();
    if (o.cut || this.fresh) hist.uPrevVP.value.copy(hist.uNowVP.value);
    hist.uBack.value.multiplyMatrices(hist.uPrevVP.value, hist.uInv.value);
    hist.uCars.value = Math.min(MOVERS, o.cars.length);
    for (let i = 0; i < hist.uCars.value; i++) { hist.uCarInv.value[i].copy(o.cars[i].now).invert(); hist.uCarWas.value[i].copy(o.cars[i].was); }
    const s = m.steady.uniforms, now = this.rtHist[this.n & 1], old = this.rtHist[1 - (this.n & 1)];
    s.uCur.value = cur;
    s.uHist.value = old.texture;
    s.uReset.value = o.cut || this.fresh ? 1 : 0;
    s.uCrisp.value = o.crisp ? 1 : 0;
    s.uKeep.value = scale > 1.05 ? 0.09 : 0.07;
    this.draw(m.steady, now);
    let at = now;

    if (m.smear && o.moving && !o.cut && !o.crisp) {
      m.smear.uniforms.uIn.value = at.texture;
      m.smear.uniforms.uShutter.value = Math.min(1, (q.motionBlur * 0.02) / Math.max(dt, 0.001));
      this.draw(m.smear, this.rtSmear);
      at = this.rtSmear;
    }
    if (m.focus && o.dof > 0) {
      const d = o.focusAt ?? cam.position.distanceTo(o.focus);
      m.focus.uniforms.uIn.value = at.texture;
      m.focus.uniforms.uDist.value = d;
      // long lenses blur more
      m.focus.uniforms.uAper.value = o.dof * 0.6;
      m.bokeh.uniforms.uMax.value = this.out.value.y * 0.0085;
      this.draw(m.focus, this.rtSoft[0]);
      this.draw(m.bokeh, this.rtSoft[1]);
      m.defocus.uniforms.uIn.value = at.texture;
      this.draw(m.defocus, this.rtFocus);
      at = this.rtFocus;
    }
    // the lens sits still again for what is drawn at full size
    cam.projectionMatrix.copy(this.proj);
    cam.projectionMatrixInverse.copy(this.proj).invert();
    if (this.late.children.length) {
      // never on the kept picture: it would trail behind
      if (at === now) { this.copy(now.texture, this.rtSmear); at = this.rtSmear; }
      r.setRenderTarget(at);
      r.render(this.late, cam);
    }

    const f = m.film.uniforms;
    if (q.bloom) {
      let from = at.texture, fw = this.out.value.x, fh = this.out.value.y;
      this.rtDown.forEach((t, i) => {
        const p = i ? m.down : m.first;
        p.uniforms.uIn.value = from;
        p.uniforms.uTexel.value.set(1 / fw, 1 / fh);
        this.draw(p, t);
        from = t.texture; fw = t.width; fh = t.height;
      });
      for (let i = LEVELS - 2; i >= 0; i--) {
        const small = i === LEVELS - 2 ? this.rtDown[LEVELS - 1] : this.rtUp[i + 1], up = m.up.uniforms;
        up.uIn.value = small.texture;
        up.uBig.value = this.rtDown[i].texture;
        up.uTexel.value.set(1 / small.width, 1 / small.height);
        up.uMix.value = 0.62;
        this.draw(m.up, this.rtUp[i]);
      }
    }
    f.uIn.value = at.texture;
    f.uGlow.value = this.glow;
    f.uEdge.value = o.crisp ? 0.14 : 0.34;
    f.uExposure.value = o.sky.exposure;
    this.glass(o.lens);
    this.draw(m.film, null);

    hist.uPrevVP.value.copy(hist.uNowVP.value);
    this.fresh = false;
    r.autoClear = auto;
  }

  private copyM: THREE.ShaderMaterial | null = null;
  private copy(from: THREE.Texture, to: THREE.WebGLRenderTarget) {
    this.copyM ??= pass(`uniform sampler2D uIn; void main(){ gl_FragColor = texture2D(uIn, vUv); }`, { uIn: u(null) });
    this.copyM.uniforms.uIn.value = from;
    if (to.width !== this.out.value.x || to.height !== this.out.value.y) to.setSize(this.out.value.x, this.out.value.y);
    this.draw(this.copyM, to);
  }

  private glass(s: LensState) {
    const f = this.m.film.uniforms, cam = this.cam, tan = Math.tan((cam.fov * Math.PI) / 360), jet = f.uJet.value as THREE.Vector4[], end = f.uJetEnd.value as THREE.Vector4[];
    f.uHeat.value = s.heat;
    f.uDrops.value = s.drops > 0.05 ? s.drops : 0;
    f.uTan.value = tan;
    f.uUpV.value.set(0, 1, 0).transformDirection(cam.matrixWorldInverse);
    for (let i = 0; i < JETS; i++) {
      const j = s.jets[i];
      jet[i].w = 0;
      if (!j) continue;
      const k = 1 / (2 * tan * Math.max(1, j.d)); // one metre at that distance, in picture heights
      A.copy(j.p.pos).addScaledVector(j.p.fwd, -2.2).setY(j.p.pos.y + 0.52).project(cam);
      if (A.z > 1) continue;
      B.copy(j.p.pos).addScaledVector(j.p.fwd, -4.6).setY(j.p.pos.y + 1.15).project(cam);
      jet[i].set(A.x * 0.5 + 0.5, A.y * 0.5 + 0.5, 0.16 * k, j.power);
      end[i].set(B.x * 0.5 + 0.5, B.y * 0.5 + 0.5, 0.6 * k, j.d + 0.5);
    }
  }

  dispose() {
    for (const t of [this.rtScene, this.rtZ, ...this.rtShade, this.rtAir, this.rtJoin, ...this.rtHist, this.rtSmear, ...this.rtSoft, this.rtFocus, ...this.rtDown, ...this.rtUp]) t.dispose();
    this.rtScene.depthTexture?.dispose();
    for (const x of Object.values(this.m)) x.dispose();
    this.copyM?.dispose();
    this.quad.geometry.dispose();
    this.late.traverse((o) => { const g = o as THREE.Mesh; if (g.isMesh || (o as THREE.LineSegments).isLineSegments) { g.geometry.dispose(); (g.material as THREE.Material).dispose(); } });
    this.late.clear();
  }
}
const A = new THREE.Vector3(), B = new THREE.Vector3();
