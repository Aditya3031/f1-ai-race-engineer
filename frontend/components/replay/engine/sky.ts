/**
 * Light. The sun stands where it stood at that minute of the real race; cloud
 * cover comes from the weather archive. Sky, reflections, sunlight, haze and
 * shadows all follow from those two numbers.
 */
import * as THREE from "three";
import type { CircuitModel } from "@/lib/replay/circuit";
import { smoothstep } from "@/lib/replay/circuit";
import { sunPosition } from "@/lib/replay/sun";
import type { Quality } from "./quality";
import type { WorldUniforms } from "./shared";

const SKY_FRAG = /* glsl */ `
varying vec3 vDir;
uniform vec3 uSun, uSunCol, uZen, uHor, uGlow, uGround, uCityGlow;
uniform float uCloud, uTime, uStars, uDisc;
uniform sampler2D uNoise;
float fbm(vec2 p){ return texture2D(uNoise, p).r * 0.62 + texture2D(uNoise, p * 3.1 + 0.3).g * 0.26 + texture2D(uNoise, p * 9.7).g * 0.12; }
void main(){
  vec3 d = normalize(vDir);
  float up = max(d.y, 0.0);
  float mu = max(dot(d, uSun), 0.0);
  vec3 col = mix(uHor, uZen, pow(up, 0.42));
  float low = 1.0 - smoothstep(0.0, 0.55, up);
  col += uGlow * (pow(mu, 5.0) * 0.55 * (0.35 + low) + pow(mu, 48.0) * 0.8);
  col += uCityGlow * exp(-up * 7.0);
  if (d.y > 0.0) {
    float st = step(0.9975, fract(sin(dot(floor(d.xz / (d.y + 0.4) * 260.0), vec2(12.9, 78.2))) * 43758.5));
    col += st * uStars * smoothstep(0.05, 0.4, d.y) * 0.35;
    vec2 p = d.xz / (d.y + 0.14) * 0.042 + vec2(uTime * 0.000035, uTime * 0.00002);
    float n = fbm(p), thr = mix(0.74, 0.24, uCloud);
    float dens = smoothstep(thr, thr + 0.2, n);
    vec2 toSun = normalize(uSun.xz + 1e-4) * 0.006;
    float shade = clamp((n - fbm(p + toSun)) * 3.4 + 0.62, 0.0, 1.3);
    vec3 lit = uSunCol * (0.17 + 0.05 * pow(mu, 8.0)) + uZen * 0.6 + uHor * 0.32;
    vec3 dark = mix(uHor, uZen, 0.4) * 0.62 + uSunCol * 0.03;
    vec3 cl = mix(dark, lit, shade * (1.0 - 0.62 * smoothstep(0.65, 1.0, uCloud)));
    cl += uSunCol * pow(mu, 22.0) * 0.12 * (1.0 - dens);
    float fade = smoothstep(0.0, 0.16, d.y);
    col = mix(col, cl, dens * 0.93 * fade);
    float deck = smoothstep(0.72, 1.0, uCloud);
    col = mix(col, cl * 0.92, deck * 0.75 * fade);
    col += uSunCol * uDisc * smoothstep(0.99994, 0.99998, dot(d, uSun)) * 18.0 * (1.0 - dens) * (1.0 - deck);
  } else {
    col = mix(uHor, uGround, smoothstep(0.0, 0.12, -d.y));
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const L = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);
/** colours by sun elevation in degrees */
const KEYS: { e: number; zen: number[]; hor: number[]; glow: number[]; sun: number[]; power: number }[] = [
  { e: -18, zen: [0.0035, 0.005, 0.011], hor: [0.011, 0.013, 0.02], glow: [0, 0, 0], sun: [0.6, 0.7, 1], power: 0 },
  { e: -8, zen: [0.012, 0.02, 0.05], hor: [0.07, 0.065, 0.085], glow: [0.08, 0.03, 0.012], sun: [0.6, 0.7, 1], power: 0 },
  { e: -2, zen: [0.05, 0.085, 0.19], hor: [0.4, 0.27, 0.23], glow: [0.62, 0.23, 0.07], sun: [1, 0.42, 0.16], power: 0 },
  { e: 3, zen: [0.1, 0.18, 0.38], hor: [0.62, 0.5, 0.42], glow: [0.95, 0.46, 0.16], sun: [1, 0.55, 0.26], power: 2.6 },
  { e: 12, zen: [0.11, 0.24, 0.55], hor: [0.55, 0.62, 0.7], glow: [0.62, 0.43, 0.24], sun: [1, 0.79, 0.55], power: 5 },
  { e: 30, zen: [0.09, 0.225, 0.56], hor: [0.44, 0.58, 0.76], glow: [0.34, 0.3, 0.24], sun: [1, 0.92, 0.79], power: 6.4 },
  { e: 70, zen: [0.07, 0.2, 0.55], hor: [0.4, 0.56, 0.78], glow: [0.26, 0.25, 0.22], sun: [1, 0.95, 0.86], power: 7 },
];

export class Sky {
  readonly dome: THREE.Mesh;
  readonly sun = new THREE.DirectionalLight(0xffffff, 1);
  readonly fill = new THREE.HemisphereLight(0xffffff, 0x222222, 0);
  /** degrees above the horizon */
  elevation = 90;
  night = false;
  cloud = 0.3;
  /** suggested exposure for the tone mapper */
  exposure = 1;
  private u: Record<string, THREE.IUniform>;
  private envScene = new THREE.Scene();
  private pmrem: THREE.PMREMGenerator;
  private env: THREE.WebGLRenderTarget | null = null;
  private far: FarShadow;
  private lastSun = new THREE.Vector3();
  private lastCloud = -1;
  private keyDir = new THREE.Vector3(0, 1, 0);

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private c: CircuitModel, private W: WorldUniforms, private q: Quality, private startEpoch: number, private casters: THREE.Object3D[]) {
    this.u = {
      uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() }, uZen: { value: new THREE.Color() }, uHor: { value: new THREE.Color() },
      uGlow: { value: new THREE.Color() }, uGround: { value: new THREE.Color() }, uCityGlow: { value: new THREE.Color() },
      uCloud: { value: 0.3 }, uTime: W.uTime, uStars: { value: 0 }, uDisc: { value: 1 }, uNoise: W.uNoise,
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, toneMapped: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: SKY_FRAG,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), mat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    const copy = new THREE.Mesh(this.dome.geometry, mat);
    copy.frustumCulled = false;
    this.envScene.add(copy);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(q.shadow, q.shadow);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.025;
    this.sun.shadow.radius = 2.5;
    this.far = new FarShadow(c, q.farShadow);
    W.uFarShadow.value = this.far.target.depthTexture;
    W.uFarMat.value = this.far.matrix;
    scene.add(this.dome, this.sun, this.sun.target, this.fill);
  }

  /** Is it dark enough at this moment for the circuit to rely on floodlights? */
  static isNight(startEpoch: number, lat: number, lon: number) {
    return (sunPosition(startEpoch + 1800, lat, lon).elevation * 180) / Math.PI < 1;
  }

  update(t: number, cloud: number, wet: number, floodlit: boolean, force = false) {
    const { elevation, azimuth } = sunPosition(this.startEpoch + t, this.c.file.lat, this.c.file.lon);
    const e = (elevation * 180) / Math.PI;
    this.elevation = e;
    this.cloud = cloud;
    const sun = new THREE.Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation));
    if (!force && sun.distanceTo(this.lastSun) < 0.012 && Math.abs(cloud - this.lastCloud) < 0.06) return false;
    this.lastSun.copy(sun);
    this.lastCloud = cloud;
    let i = 0;
    while (i + 2 < KEYS.length && KEYS[i + 1].e < e) i++;
    const a = KEYS[i], b = KEYS[i + 1], f = Math.min(1, Math.max(0, (e - a.e) / (b.e - a.e)));
    const grey = smoothstep(0.55, 1, cloud);
    const lum = (v: number[]) => v[0] * 0.25 + v[1] * 0.55 + v[2] * 0.2;
    const zen = L(a.zen, b.zen, f), hor = L(a.hor, b.hor, f), glow = L(a.glow, b.glow, f), sc = L(a.sun, b.sun, f);
    const lz = lum(zen) * 1.02, lh = lum(hor) * 0.72;
    const zen2 = L(zen, [lz * 0.95, lz, lz * 1.08], grey * 0.9), hor2 = L(hor, [lh * 0.96, lh, lh * 1.05], grey * 0.85);
    const power = (a.power + (b.power - a.power) * f) * (1 - 0.93 * grey) * (1 - 0.12 * cloud);
    const set = (k: string, v: number[], s = 1) => (this.u[k].value as THREE.Color).setRGB(v[0] * s, v[1] * s, v[2] * s);
    set("uZen", zen2);
    set("uHor", hor2);
    set("uGlow", glow, 1 - grey);
    set("uSunCol", sc, a.power + (b.power - a.power) * f);
    set("uGround", this.c.biome === "desert" ? [0.5, 0.42, 0.32] : [0.2, 0.22, 0.13], 0.06 + lum(hor) * 0.75);
    set("uCityGlow", [0.32, 0.27, 0.2], floodlit ? 0.16 * (1 - smoothstep(-6, 4, e)) : 0);
    this.u.uSun.value.copy(sun);
    this.u.uCloud.value = cloud;
    this.u.uStars.value = 1 - smoothstep(-14, -5, e);

    this.night = floodlit && e < 4;
    const flood = floodlit ? 1 - smoothstep(-3, 5, e) : 0;
    this.W.uFlood.value = flood;
    if (flood > 0.5) {
      // Banks of lights on both sides add up to a high, soft, cool key.
      this.keyDir.set(0.32, 0.9, 0.28).normalize();
      this.sun.color.setRGB(1, 0.985, 0.94);
      this.sun.intensity = 2.7;
      this.fill.color.setRGB(0.75, 0.85, 1);
      this.fill.groundColor.setRGB(0.32, 0.28, 0.22);
      this.fill.intensity = 0.42;
    } else {
      this.keyDir.copy(sun);
      if (this.keyDir.y < 0.05) { this.keyDir.y = 0.05; this.keyDir.normalize(); }
      this.sun.color.setRGB(sc[0], sc[1], sc[2]);
      this.sun.intensity = power + flood * 1.4;
      this.fill.intensity = 0;
    }
    this.W.uSunDir.value.copy(flood > 0.5 ? new THREE.Vector3(0, 1, 0) : sun);
    const haze = new THREE.Color().setRGB(hor2[0], hor2[1], hor2[2]);
    this.W.uHaze.value.copy(haze);
    this.W.uHazeSun.value.copy(haze).lerp(new THREE.Color().setRGB(glow[0] + hor2[0], glow[1] + hor2[1], glow[2] + hor2[2]), 0.75 * (1 - grey));
    this.W.uHazeK.value = 0.00009 + 0.00012 * grey + 0.00024 * wet;
    this.exposure = flood > 0.5 ? 1.12 : 1.3 + 0.02 * grey + 0.5 * (1 - smoothstep(0, 14, e));

    this.u.uDisc.value = 0; // the light itself carries the sun, so keep the disc out of reflections
    const old = this.env;
    this.env = this.pmrem.fromScene(this.envScene, 0, 0.1, 10);
    this.u.uDisc.value = 1;
    this.scene.environment = this.env.texture;
    this.scene.environmentIntensity = flood > 0.5 ? 2.2 : 0.95 - 0.2 * grey;
    old?.dispose();
    this.renderFar();
    return true;
  }

  renderFar() {
    this.far.render(this.renderer, this.casters, this.keyDir);
    this.W.uFarOn.value = 1;
  }

  /** Fit the sharp shadow map around what the camera is looking at. */
  aim(focus: THREE.Vector3, radius: number) {
    const s = this.sun, cam = s.shadow.camera;
    const r = Math.max(9, radius);
    if (Math.abs(cam.right - r) > r * 0.04) {
      cam.left = cam.bottom = -r;
      cam.right = cam.top = r;
      cam.near = 1;
      cam.far = 420;
      cam.updateProjectionMatrix();
    }
    const right = new THREE.Vector3().crossVectors(this.keyDir, new THREE.Vector3(0.01, 0, 1)).normalize();
    const up = new THREE.Vector3().crossVectors(right, this.keyDir).normalize();
    const texel = (2 * cam.right) / this.q.shadow;
    const a = Math.round(focus.dot(right) / texel) * texel, b = Math.round(focus.dot(up) / texel) * texel, d = focus.dot(this.keyDir);
    s.target.position.set(0, 0, 0).addScaledVector(right, a).addScaledVector(up, b).addScaledVector(this.keyDir, d);
    s.position.copy(s.target.position).addScaledVector(this.keyDir, 200);
    s.target.updateMatrixWorld();
    s.updateMatrixWorld();
  }

  dispose() {
    this.env?.dispose();
    this.pmrem.dispose();
    this.far.target.dispose();
    this.far.target.depthTexture?.dispose();
    this.sun.shadow.map?.dispose();
  }
}

/**
 * One shadow map of the whole circuit for things that do not move. It is redrawn
 * only when the sun has shifted, so distant shadows cost almost nothing per frame.
 */
class FarShadow {
  readonly target: THREE.WebGLRenderTarget;
  readonly matrix = new THREE.Matrix4();
  private cam = new THREE.OrthographicCamera();
  private scene = new THREE.Scene();
  private solid = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false });
  private leafy = new Map<THREE.Texture, THREE.Material>();
  private box: THREE.Box3;

  constructor(c: CircuitModel, size: number) {
    this.target = new THREE.WebGLRenderTarget(size, size, { depthTexture: new THREE.DepthTexture(size, size, THREE.UnsignedIntType), magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
    const p = c.centre, M = 90;
    this.box = new THREE.Box3(
      new THREE.Vector3(Math.min(...p.x) - M, Math.min(...p.z) - 15, -Math.max(...p.y) - M),
      new THREE.Vector3(Math.max(...p.x) + M, Math.max(...p.z) + 45, -Math.min(...p.y) + M),
    );
  }

  render(r: THREE.WebGLRenderer, casters: THREE.Object3D[], dir: THREE.Vector3) {
    const mid = this.box.getCenter(new THREE.Vector3());
    this.cam.position.copy(mid).addScaledVector(dir, 4000);
    this.cam.up.set(0, 0, 1);
    this.cam.lookAt(mid);
    this.cam.updateMatrixWorld();
    const inv = this.cam.matrixWorldInverse;
    const b = new THREE.Box3();
    for (const x of [this.box.min.x, this.box.max.x]) for (const y of [this.box.min.y, this.box.max.y]) for (const z of [this.box.min.z, this.box.max.z]) b.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(inv));
    Object.assign(this.cam, { left: b.min.x, right: b.max.x, bottom: b.min.y, top: b.max.y, near: Math.max(1, -b.max.z - 200), far: -b.min.z + 20 });
    this.cam.updateProjectionMatrix();
    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(this.cam.projectionMatrix).multiply(inv);

    const undo: (() => void)[] = [];
    for (const root of casters) {
      const parent = root.parent;
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const mat = m.material, vis = m.visible;
        undo.push(() => { m.material = mat; m.visible = vis; });
        if (m.name === "fence" || m.name === "posts" || m.userData.noShadow) { m.visible = false; return; }
        const own = m.userData.shadow as THREE.ShaderMaterial | undefined;
        if (own) { own.uniforms.uDir.value.copy(dir); m.material = own; return; }
        const map = (mat as THREE.MeshStandardMaterial).map;
        if (map) {
          m.visible = true;
          let lm = this.leafy.get(map);
          if (!lm) this.leafy.set(map, (lm = new THREE.MeshBasicMaterial({ map, alphaTest: 0.42, side: THREE.DoubleSide, colorWrite: false })));
          m.material = lm;
        } else m.material = this.solid;
      });
      this.scene.add(root);
      undo.push(() => { if (parent) parent.add(root); });
    }
    const old = r.getRenderTarget(), auto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.target);
    r.clear();
    r.render(this.scene, this.cam);
    r.setRenderTarget(old);
    r.shadowMap.autoUpdate = auto;
    for (const f of undo) f();
  }
}
