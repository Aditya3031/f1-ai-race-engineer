/**
 * Light. The sun stands where it stood at that minute of the real race; cloud
 * cover comes from the weather archive. Sky, reflections, sunlight, haze and
 * shadows all follow from those two numbers.
 */
import * as THREE from "three";
import type { CircuitModel } from "@/lib/replay/circuit";
import { smoothstep } from "@/lib/replay/circuit";
import { sunPosition } from "@/lib/replay/sun";
import { Atmosphere, SKY_PARS } from "./atmosphere";
import { CLOUDS_AT, Clouds } from "./clouds";
import type { Quality } from "./quality";
import type { WorldUniforms } from "./shared";
import { PLAN } from "./lawn";
import { SHINE } from "./shine";

const SKY_FRAG = /* glsl */ `
varying vec3 vDir;
uniform vec3 uFade, uGround, uCityGlow, uDiscC, uBand;
uniform float uGrey, uStars, uDisc, uEnv, uBandH, uLampK;
uniform sampler2D uNoise; ${SKY_PARS} ${CLOUDS_AT}
void main(){
  vec3 d = normalize(vDir), col;
  if (d.y > -0.004) {
    col = mix(clearSky(d), uFade, uGrey * uGrey * uGrey);
    vec4 k = cloudsAt(d);
    vec2 cell = d.xz / (d.y + 0.4) * 260.0; float st = step(0.9975, fract(sin(dot(floor(cell), vec2(12.9, 78.2))) * 43758.5));
    vec2 in_ = fract(cell) - 0.5; col += st * uStars * smoothstep(0.05, 0.4, d.y) * 1.1 * smoothstep(0.5, 0.0, length(in_));
    col += uDiscC * uDisc * smoothstep(0.999986, 0.9999935, dot(d, uSun)) * k.a;
    col = col * k.a + k.rgb;
    // towns and floodlit tracks light the air and the clouds from below
    col += uCityGlow * (exp(-max(d.y, 0.0) * 7.0) + 0.5 * (1.0 - k.a) * exp(-max(d.y, 0.0) * 2.5));
  } else col = mix(uFade, uGround, smoothstep(0.0, 0.12, -d.y));
  if (uEnv > 0.5) {
    // light from the whole sky and its surroundings is less blue than the sky itself
    col = mix(vec3(dot(col, vec3(0.3, 0.6, 0.1))), col, 0.6);
    // Reflections only: what surrounds the road. A ragged skyline, the road itself below, lamp banks at night.
    float az = atan(d.z, d.x) / 6.28318;
    float sky = uBandH * (0.4 + 1.1 * texture2D(uNoise, vec2(az * 2.0, 0.37)).r + 0.25 * (texture2D(uNoise, vec2(az * 9.0, 0.61)).g - 0.5));
    float w = smoothstep(sky + 0.02, sky - 0.02, d.y);
    col = mix(col, uBand * (0.7 + 0.7 * texture2D(uNoise, vec2(az * 14.0, d.y * 2.5)).g), w);
    col = mix(col, uGround, smoothstep(0.0, -0.05, d.y));
    vec2 c = vec2(fract(az * 13.0) - 0.5, d.y - 0.3 - 0.12 * fract(sin(floor(az * 13.0) * 12.9) * 43.7));
    col += uLampK * vec3(1.0, 0.98, 0.93) * smoothstep(0.13, 0.09, abs(c.x)) * smoothstep(0.035, 0.022, abs(c.y));
  }
  gl_FragColor = vec4(col, 1.0);
}`;

/** strength of sunlight above the air, in the scene's units */
const SUN = 8.3;
/** Eyes and cameras open up as it gets dark: how bright the sky should look on average, by the sun's height in degrees. */
const SEEN = [[-18, 0.0036], [-10, 0.0095], [-6, 0.028], [-2, 0.11], [2, 0.21], [7, 0.24]];
const seen = (e: number) => {
  let i = 0;
  while (i + 2 < SEEN.length && SEEN[i + 1][0] < e) i++;
  const [a, b] = [SEEN[i], SEEN[i + 1]], f = Math.min(1, Math.max(0, (e - a[0]) / (b[0] - a[0])));
  return a[1] * (b[1] / a[1]) ** f;
};
type V3 = [number, number, number];
const lum = (v: number[]) => v[0] * 0.2126 + v[1] * 0.7152 + v[2] * 0.0722;
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t) as V3;

export class Sky {
  readonly dome: THREE.Mesh;
  readonly sun = new THREE.DirectionalLight(0xffffff, 1);
  readonly fill = new THREE.HemisphereLight(0xffffff, 0x222222, 0);
  /** degrees above the horizon */
  elevation = 90;
  night = false;
  cloud = 0.3;
  /** light from the whole sky, as anything white hanging in the air scatters it back */
  readonly air = new THREE.Color();
  /** suggested exposure for the tone mapper */
  exposure = 1;
  private u: Record<string, THREE.IUniform>;
  private envScene = new THREE.Scene();
  private pmrem: THREE.PMREMGenerator;
  private env: THREE.WebGLRenderTarget | null = null;
  private far: StillShadow;
  private mid: StillShadow | null = null;
  private midAt = new THREE.Vector3(1e9, 0, 0);
  /** how thick the air is, and how much mist lies near the ground, per metre */
  airDensity = 0;
  mist = 0;
  private lastSun = new THREE.Vector3();
  private lastCloud = -1;
  private lastRain = 0;
  /** where the main light comes from; under floodlights it follows the lamps nearest the action */
  readonly keyDir = new THREE.Vector3(0, 1, 0);
  private farDir = new THREE.Vector3(0, 1, 0);
  private box: THREE.Box3;

  /** m/s, scene x and z: clouds drift with it */
  readonly wind = new THREE.Vector2(9, 4);
  private air0: Atmosphere;
  private clouds: Clouds;
  private envAt = -1;

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private c: CircuitModel, private W: WorldUniforms, private q: Quality, private startEpoch: number, private casters: THREE.Object3D[]) {
    const desert = c.biome === "desert";
    this.air0 = new Atmosphere(desert ? 3 : c.biome === "temperate" ? 1.2 : 1.6, desert ? 0.02 : 0.5);
    this.clouds = new Clouds(renderer, W.uNoise.value, this.air0.ray, this.air0.mie, q.sky[0], q.sky[1], q.sky[2], q.sky[3], W.uClassRect.value, this.wind);
    W.uCloudShift.value = this.clouds.shift;
    this.u = {
      uSun: { value: new THREE.Vector3(0, 1, 0) }, uRay: { value: this.air0.ray }, uMie: { value: this.air0.mie }, uFade: { value: new THREE.Color() }, uGrey: { value: 0 },
      uGround: { value: new THREE.Color() }, uCityGlow: { value: new THREE.Color() }, uDiscC: { value: new THREE.Color() }, ...this.clouds.show,
      uStars: { value: 0 }, uDisc: { value: 1 }, uNoise: W.uNoise,
      uEnv: { value: 0 }, uBandH: { value: c.biome === "desert" ? 0.07 : c.biome === "temperate" ? 0.2 : 0.12 }, uLampK: { value: 0 }, uBand: { value: new THREE.Color() },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u, side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: SKY_FRAG,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), mat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = 10; // after everything solid, so only the sky that shows is painted
    const open = new THREE.ShaderMaterial({ uniforms: this.u, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, toneMapped: false, vertexShader: mat.vertexShader, fragmentShader: SKY_FRAG });
    const copy = new THREE.Mesh(this.dome.geometry, open);
    copy.frustumCulled = false;
    this.envScene.add(copy);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(q.shadow, q.shadow);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.025;
    this.sun.shadow.radius = 2.5;
    this.far = new StillShadow(q.farShadow);
    this.box = wholeCircuit(c);
    if (q.midShadow) { this.mid = new StillShadow(q.midShadow); W.uMidShadow.value = this.mid.target.depthTexture; W.uMidMat.value = this.mid.matrix; }
    W.uFarShadow.value = this.far.target.depthTexture;
    W.uFarMat.value = this.far.matrix;
    for (const o of [this.dome, this.sun, this.fill]) o.layers.enable(SHINE);
    for (const o of [this.sun, this.fill]) o.layers.enable(PLAN);
    scene.add(this.dome, this.sun, this.sun.target, this.fill);
  }

  /** Is it dark enough at this moment for the circuit to rely on floodlights? */
  static isNight(startEpoch: number, lat: number, lon: number) {
    return (sunPosition(startEpoch + 1800, lat, lon).elevation * 180) / Math.PI < 1;
  }

  update(t: number, cloud: number, { wet, rain }: { wet: number; rain: number }, floodlit: boolean, force = false) {
    const { elevation, azimuth } = sunPosition(this.startEpoch + t, this.c.file.lat, this.c.file.lon);
    const e = (elevation * 180) / Math.PI;
    this.elevation = e;
    this.cloud = cloud;
    const sun = new THREE.Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation));
    if (!force && sun.distanceTo(this.lastSun) < 0.006 && Math.abs(cloud - this.lastCloud) < 0.05 && Math.abs(rain - this.lastRain) < 0.2) return false;
    this.lastSun.copy(sun);
    this.lastCloud = cloud;
    this.lastRain = rain;
    const { air0 } = this, set = (k: string, v: number[], s = 1) => (this.u[k].value as THREE.Color).setRGB(v[0] * s, v[1] * s, v[2] * s);
    const grey = smoothstep(0.6, 1, cloud), dark = 1 - smoothstep(-13, -5, e);
    air0.sky(elevation);
    const open = Math.max(1, seen(e) / Math.max(1e-7, lum(air0.means().all) * SUN * 1.1)), low = 1 - smoothstep(3, 9, e), k = 1 + (open - 1) * low;
    air0.publish(SUN * 1.1 * k, [0.0032 * dark, 0.0042 * dark, 0.0076 * dark]);
    const m = air0.means(), t0 = air0.light(0.4, Math.sin(elevation), [0, 0, 0]), t1 = air0.light(2.6, Math.sin(elevation), [0, 0, 0]), t2 = air0.light(9, Math.sin(elevation), [0, 0, 0]);
    // near the horizon the camera's own colour balance takes some of the red out again
    const warm = 0.4 * (1 - smoothstep(2, 16, e)), l0 = lum(t0), direct = mix(t0, [l0 * 1.5, l0 * 0.95, l0 * 0.45], warm), up = k ** 0.7 * SUN;
    const power = lum(direct) * up;
    // a closed layer of cloud passes on about a sixth of the light, evenly; the camera opens up for it too
    const deck = (0.3 * smoothstep(-6, 12, e) + 0.004) * (1 - 0.42 * smoothstep(0.1, 0.8, Math.max(rain, wet * 0.75))), raw = ((power * Math.max(0, Math.sin(elevation)) * 0.95 + lum(m.all) * 3.1) / Math.PI) * 0.17;
    const lift = 1 + (Math.min(6, deck / Math.max(raw, 0.003)) - 1) * grey;
    const flat = [deck * 0.97, deck, deck * 1.05];
    const haze = mix(m.low, flat, grey), all = mix(m.all, flat, grey);
    set("uFade", haze);
    this.u.uGrey.value = grey;
    set("uDiscC", direct, up * 26);
    const dusk = floodlit ? 1 - smoothstep(-3, 5, e) : 0;
    // ground seen in reflections: half road, half verge, lit by sun or lamps
    const ground = (power * (1 - 0.93 * grey) * Math.max(0, Math.sin(elevation))) / Math.PI + lum(all), lit = ground * (1 - dusk) + 0.42 * dusk;
    set("uGround", this.c.biome === "desert" ? [0.27, 0.235, 0.19] : [0.15, 0.158, 0.115], lit);
    set("uBand", this.c.biome === "desert" ? [0.3, 0.26, 0.21] : [0.1, 0.13, 0.07], ground * 0.8 * (1 - dusk) + 0.12 * dusk);
    this.u.uLampK.value = dusk * 9;
    set("uCityGlow", [0.3, 0.28, 0.25], 0.055 * dusk);
    this.u.uSun.value.copy(sun);
    this.u.uStars.value = 1 - smoothstep(-14, -5, e);
    this.clouds.set({
      sun, cover: Math.max(cloud, 0.97 * smoothstep(0, 0.25, rain)), grey, sunC: new THREE.Color(t1[0], t1[1], t1[2]).multiplyScalar(up * lift), high: new THREE.Color(...t2).multiplyScalar(up), amb: new THREE.Color(...m.all).multiplyScalar(lift),
      low: new THREE.Color(ground, ground, ground).multiplyScalar(0.12).add(new THREE.Color(0.3, 0.28, 0.25).multiplyScalar(0.03 * dusk)), fade: new THREE.Color(...haze),
    }, Math.max(rain, wet * 0.6));

    this.night = floodlit && e < 4;
    const flood = floodlit ? 1 - smoothstep(-3, 5, e) : 0;
    this.W.uFlood.value = flood;
    if (flood > 0.5) {
      // Banks of lights on both sides add up to a high, soft, cool key.
      this.farDir.set(0.32, 0.9, 0.28).normalize();
      this.keyDir.copy(this.farDir);
      this.sun.color.setRGB(1, 0.985, 0.965);
      this.sun.intensity = 3.1;
      this.fill.color.setRGB(0.8, 0.88, 1);
      this.fill.groundColor.setRGB(0.34, 0.3, 0.24);
      this.fill.intensity = 0.2;
    } else {
      this.keyDir.copy(sun);
      if (this.keyDir.y < 0.05) { this.keyDir.y = 0.05; this.keyDir.normalize(); }
      this.farDir.copy(this.keyDir);
      this.sun.color.setRGB(direct[0], direct[1], direct[2]).multiplyScalar(1 / Math.max(1e-5, lum(direct)));
      this.sun.intensity = power * (1 - 0.93 * grey) + flood * 1.4;
      this.fill.intensity = 0;
    }
    this.W.uSunK.value = flood > 0.5 ? 0 : Math.min(1, (power * (1 - 0.93 * grey)) / 5);
    this.W.uSunDir.value.copy(flood > 0.5 ? new THREE.Vector3(0, 1, 0) : sun);
    this.W.uHaze.value.setRGB(...haze);
    this.W.uHazeSun.value.setRGB(...mix(m.sun, flat, grey));
    this.W.uHazeK.value = 0.00007 + 0.00012 * grey + 0.00024 * wet + 0.0005 * rain;
    this.W.uCloudK.value = floodlit ? 0 : 0.85 * (1 - grey);
    if (!floodlit) this.W.uFloodMap.value = this.clouds.ground.texture;
    this.air.setRGB(...all);
    this.exposure = flood > 0.5 ? 1.12 : 1.45 - 0.12 * grey + 0.5 * (1 - smoothstep(0, 14, e));
    if (force || !this.clouds.done) this.clouds.all(t);

    this.sun.shadow.intensity = flood > 0.5 ? 0.8 : 1;
    this.mirror(flood > 0.5 ? 1.15 : 1 - 0.18 * grey);
    this.renderFar();
    return true;
  }

  /** show or hide the sun itself */
  disc = (on: boolean) => { this.u.uDisc.value = on ? 1 : 0; };

  /** Light and reflections from the whole sky. */
  private mirror(strength: number) {
    this.envAt = this.clouds.done;
    this.u.uEnv.value = 1;
    this.u.uDisc.value = 0; // the light itself carries the sun, so keep the disc out of reflections
    const old = this.env;
    this.env = this.pmrem.fromScene(this.envScene, 0, 0.1, 10);
    this.u.uDisc.value = 1;
    this.u.uEnv.value = 0;
    this.scene.environment = this.env.texture;
    this.scene.environmentIntensity = strength;
    old?.dispose();
  }

  /** The clouds move on, a little in every picture. */
  drift(t: number, dt: number, jump: boolean) {
    if (jump && Math.abs(t - this.skyT) > 90) { this.clouds.all(t); this.skyT = t; }
    this.clouds.update(t, dt, 1);
    if (Math.abs(t - this.skyT) > 90) this.skyT = t;
    // now and then the reflections catch up with them
    if (this.clouds.done - this.envAt > 12) this.mirror(this.scene.environmentIntensity);
  }
  private skyT = 0;

  renderFar() {
    this.far.whole(this.box, this.farDir);
    this.far.render(this.renderer, this.casters, this.farDir, false);
    this.W.uFarOn.value = 1;
    this.midAt.set(1e9, 0, 0);
  }

  /** Redraw the sharper map of the still things once the action has moved on far enough. */
  near(focus: THREE.Vector3) {
    if (!this.mid || focus.distanceToSquared(this.midAt) < 16 * 16) return;
    this.midAt.copy(focus);
    this.mid.around(focus, 118, this.farDir);
    this.mid.render(this.renderer, this.casters, this.farDir, true);
    this.W.uMidOn.value = 1;
  }

  /** What hangs in the air right now. */
  weather(wet: number, rain: number) {
    this.airDensity = 0.00007 + 0.00006 * this.cloud + 0.0002 * wet + 0.0006 * rain + (this.night ? 0.00006 : 0);
    this.mist = 0.0012 * wet * (0.25 + 0.75 * rain);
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
    this.clouds.dispose();
    this.air0.dispose();
    for (const s of [this.far, this.mid]) { s?.target.dispose(); s?.target.depthTexture?.dispose(); }
    this.sun.shadow.map?.dispose();
  }
}

function wholeCircuit(c: CircuitModel) {
  const p = c.centre, M = 90;
  return new THREE.Box3(
    new THREE.Vector3(Math.min(...p.x) - M, Math.min(...p.z) - 15, -Math.max(...p.y) - M),
    new THREE.Vector3(Math.max(...p.x) + M, Math.max(...p.z) + 45, -Math.min(...p.y) + M),
  );
}

/**
 * Shadows of things that do not move. One map holds the whole circuit and is redrawn
 * only when the sun has shifted; a second, sharper one covers the ground around the
 * action and is redrawn when that has moved on. Neither costs anything in between.
 */
class StillShadow {
  readonly target: THREE.WebGLRenderTarget;
  readonly matrix = new THREE.Matrix4();
  private cam = new THREE.OrthographicCamera();
  private scene = new THREE.Scene();
  private solid = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false });
  private leafy = new Map<THREE.Texture, THREE.Material>();

  constructor(private size: number) {
    this.target = new THREE.WebGLRenderTarget(size, size, { depthTexture: new THREE.DepthTexture(size, size, THREE.UnsignedIntType), magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
  }

  /** a square of `r` metres either side, moving in whole texels so edges never crawl */
  around(at: THREE.Vector3, r: number, dir: THREE.Vector3) {
    const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0.01, 0, 1)).normalize(), up = new THREE.Vector3().crossVectors(right, dir).normalize(), texel = (2 * r) / this.size;
    const mid = new THREE.Vector3().addScaledVector(right, Math.round(at.dot(right) / texel) * texel).addScaledVector(up, Math.round(at.dot(up) / texel) * texel).addScaledVector(dir, at.dot(dir));
    this.cam.position.copy(mid).addScaledVector(dir, 420);
    this.cam.up.copy(up);
    this.cam.lookAt(mid);
    this.cam.updateMatrixWorld();
    Object.assign(this.cam, { left: -r, right: r, bottom: -r, top: r, near: 1, far: 800 });
    this.finish();
  }

  whole(box: THREE.Box3, dir: THREE.Vector3) {
    const mid = box.getCenter(new THREE.Vector3());
    this.cam.position.copy(mid).addScaledVector(dir, 4000);
    this.cam.up.set(0, 0, 1);
    this.cam.lookAt(mid);
    this.cam.updateMatrixWorld();
    const inv = this.cam.matrixWorldInverse;
    const b = new THREE.Box3();
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) b.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(inv));
    Object.assign(this.cam, { left: b.min.x, right: b.max.x, bottom: b.min.y, top: b.max.y, near: Math.max(1, -b.max.z - 200), far: -b.min.z + 20 });
    this.finish();
  }

  private finish() {
    this.cam.updateProjectionMatrix();
    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(this.cam.projectionMatrix).multiply(this.cam.matrixWorldInverse);
  }

  /** `fine`: thin things such as fence posts are worth drawing too */
  render(r: THREE.WebGLRenderer, casters: THREE.Object3D[], dir: THREE.Vector3, fine: boolean) {
    const undo: (() => void)[] = [];
    for (const root of casters) {
      const parent = root.parent;
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const mat = m.material, vis = m.visible;
        undo.push(() => { m.material = mat; m.visible = vis; });
        if (m.name === "fence" || (m.name === "posts" && !fine) || m.userData.noShadow) { m.visible = false; return; }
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
