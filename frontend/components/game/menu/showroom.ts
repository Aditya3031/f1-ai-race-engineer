/**
 * The studio behind the menus: the car everybody drives, in the colours of the chosen
 * team, on a polished floor below rows of light bars. The floor mirrors the room from a
 * second, mirrored view; how the car shades it was traced once by scripts/car/blender/studio.py.
 */
import * as THREE from "three";
import { loadCar, type CarLevel } from "@/components/replay/engine/car";
import { Field } from "@/components/replay/engine/field";
import { loadPaint, type CarPaint } from "@/components/replay/engine/paint";
import { QUALITY, type QualityName } from "@/components/replay/engine/quality";
import { setTier, worldUniforms, type WorldUniforms } from "@/components/replay/engine/shared";
import { castOf } from "@/lib/game/cast";
import { circuitFacts } from "@/lib/game/circuits";
import { blank } from "@/lib/game/pose";
import { teamOf, type Racer } from "@/lib/game/teams";
import type { CarState } from "@/lib/replay/motion";
import type { Compound } from "@/lib/game/tyres";
import { OwnCar } from "../own/car";
import type { OwnModel } from "../own/read";

/** where the camera stands: direction and distance from the point it looks at, all in metres and degrees */
interface Spot { yaw: number; pitch: number; far: number; at: [number, number, number]; fov: number }
export type SpotName = "home" | "team" | "tail" | "nose" | "cockpit" | "side";
const SPOTS: Record<SpotName, Spot> = {
  home: { yaw: 40, pitch: 5.5, far: 9.3, at: [0.1, 0.62, 0], fov: 29 },
  team: { yaw: 58, pitch: 6.5, far: 11.6, at: [0.1, 0.55, 0], fov: 30 },
  side: { yaw: 90, pitch: 4, far: 12.6, at: [0.15, 0.55, 0], fov: 30 },
  tail: { yaw: 148, pitch: 9, far: 7.6, at: [-0.7, 0.6, 0], fov: 31 },
  nose: { yaw: 22, pitch: 7, far: 6.6, at: [1.2, 0.42, 0], fov: 30 },
  cockpit: { yaw: 40, pitch: 22, far: 3.6, at: [0.15, 0.72, 0], fov: 32 },
};
const BARS = 15, GAP = 1.7, HIGH = 3.9;

const FLOOR = /* glsl */ `
varying vec3 vW; varying vec4 vM;
uniform sampler2D uMirror, uLight, uGrain; uniform float uOn; uniform vec3 uTint;
// a smooth curve through the coarse texels, or slanted edges would show them as steps
vec3 smoothly(vec2 uv, float lod){
  vec2 size = vec2(textureSize(uMirror, 0)) / exp2(lod), p = uv * size - 0.5, f = fract(p); p -= f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0, w3 = f * f * f / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3, a = (p - 0.5 + w1 / g0 + 0.0) / size, b = (p + 1.5 + w3 / g1) / size;
  return g0.y * (g0.x * textureLod(uMirror, a, lod).rgb + g1.x * textureLod(uMirror, vec2(b.x, a.y), lod).rgb) + g1.y * (g0.x * textureLod(uMirror, vec2(a.x, b.y), lod).rgb + g1.x * textureLod(uMirror, b, lod).rgb);
}
void main(){
  vec2 uv = vec2(vW.x / 11.0 + 0.5, vW.z / 7.0 + 0.5), in_ = clamp(uv, 0.004, 0.996); float s = texture2D(uLight, in_).r;
  float past = length((uv - in_) * vec2(11.0, 7.0)), light = s * s / (1.0 + 0.10 * past * past);
  vec3 g = texture2D(uGrain, vW.xz * 0.11).rgb; float rub = 0.55 * g.r + 0.45 * texture2D(uGrain, vW.xz * vec2(0.9, 0.05)).g;
  vec3 v = normalize(cameraPosition - vW); float f = 0.045 + 0.955 * pow(1.0 - max(v.y, 0.0), 5.0);
  // a polished floor is not a mirror: what stands higher above it is blurred more, and polish marks blur it unevenly
  vec2 m = vM.xy / vM.w; float lod = 2.1 + 1.0 * rub; vec3 r = vec3(0.0); float n = 0.0;
  for (int i = -5; i <= 5; i++) { float w = exp(-0.10 * float(i * i)); r += w * smoothly(m + vec2(0.0, float(i) * 0.0028 * lod), lod); n += w; }
  vec3 col = vec3(0.030, 0.031, 0.034) * (0.8 + 0.4 * rub) * light * uOn + (r / n) * (f * 1.25 + 0.02) * (0.75 + 0.5 * rub);
  float d = length(vW.xz); col = mix(col, uTint * 0.0025, smoothstep(9.0, 26.0, d));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Showroom {
  private r: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 80);
  private below = new THREE.PerspectiveCamera(30, 1, 0.1, 80);
  private mirror: THREE.WebGLRenderTarget;
  private floor!: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private bars: THREE.MeshBasicMaterial[] = [];
  private glow: THREE.MeshBasicMaterial[] = [];
  private W!: WorldUniforms;
  private model!: CarLevel[];
  private field: Field | null = null;
  private paint: CarPaint | null = null;
  private car: CarState = blank(1, null);
  private wanted = 0;
  private raf = 0;
  private last = 0;
  private dead = false;
  private low: boolean;
  /** seconds since the lights began to come on; they dip while another car is rolled in */
  private lit = 0;
  private dip = 0;
  private spot: Spot = { ...SPOTS.home, yaw: 58, far: 9.6 };
  private aim: Spot = SPOTS.home;
  /** added by dragging */
  private turn = 0;
  private tip = 0;
  private spinning = 0;
  /** share of the picture's width the car stands to the right of its middle, and of its height above it */
  private shift = { x: 0, y: 0 };
  private wantShift = { x: 0, y: 0 };
  private readonly still = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  tyre: Compound = "SOFT";
  /** open the flap of the rear wing */
  flap = false;

  constructor(private canvas: HTMLCanvasElement, private quality: QualityName) {
    this.low = quality === "low";
    this.r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.r.toneMapping = THREE.ACESFilmicToneMapping;
    this.r.toneMappingExposure = 1.05;
    this.mirror = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, samples: 0 });
  }

  async open(racer: Racer, own: Promise<OwnModel | null> = Promise.resolve(null)) {
    setTier(this.low ? 0 : 1);
    const flat = (n: number, colour: boolean) => { const t = new THREE.DataArrayTexture(new Uint8Array(4 * n).fill(128), 1, 1, n); t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.needsUpdate = true; return t; };
    this.W = worldUniforms({ colour: flat(5, true), normal: flat(5, false), mean: Array.from({ length: 5 }, () => new THREE.Vector3(1, 1, 1)) });
    this.W.uHazeK.value = 0;
    const light = new THREE.TextureLoader().loadAsync("/replay/car/floor.webp");
    this.model = await loadCar();
    if (this.dead) return;
    this.room(await light);
    await this.show(racer, await own);
    if (this.dead) return;
    this.r.setRenderTarget(this.mirror);
    await this.compiled();
    this.r.setRenderTarget(null);
    await this.compiled();
    if (!this.dead) this.raf = requestAnimationFrame(this.frame);
  }

  /** Wait until the shaders are ready. The car may be changed or the page closed meanwhile, which three's own compileAsync cannot bear. */
  private async compiled() {
    const mats = this.r.compile(this.scene, this.camera);
    for (;;) {
      if (this.dead) return;
      for (const m of mats) { const p = (this.r.properties.get(m) as { currentProgram?: { isReady(): boolean } }).currentProgram; if (!p || p.isReady()) mats.delete(m); }
      if (!mats.size) return;
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  private room(light: THREE.Texture) {
    const { scene } = this;
    light.flipY = false;
    light.colorSpace = THREE.NoColorSpace;
    light.needsUpdate = true;
    scene.background = new THREE.Color(0.0022, 0.0024, 0.003);
    const tube = new THREE.PlaneGeometry(0.22, 6.4).rotateX(Math.PI / 2), halo = new THREE.PlaneGeometry(1.5, 7.6).rotateX(Math.PI / 2), soft = blob();
    for (let i = 0; i < BARS; i++) {
      const x = (5 - i) * GAP + 0, m = new THREE.MeshBasicMaterial({ color: 0, side: THREE.DoubleSide }), g = new THREE.MeshBasicMaterial({ color: 0, map: soft, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, side: THREE.DoubleSide });
      const a = new THREE.Mesh(tube, m), b = new THREE.Mesh(halo, g);
      a.position.set(x, HIGH, 0);
      b.position.set(x, HIGH - 0.01, 0);
      scene.add(a, b);
      this.bars.push(m);
      this.glow.push(g);
    }
    // the wall is a row of dark slats that catch the light from above
    const slat = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 5.2, 0.3), new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.5, metalness: 0.2 }), 150), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < slat.count; i++) { const a = (i / slat.count) * Math.PI * 2; q.setFromAxisAngle(up, -a + Math.PI / 2); m.compose(new THREE.Vector3(Math.cos(a) * 19 - 4, 2.6, Math.sin(a) * 13), q, ONE); slat.setMatrixAt(i, m); }
    scene.add(slat);

    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(70, 70).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      uniforms: { uMirror: { value: this.mirror.texture }, uLight: { value: light }, uGrain: this.W.uNoise, uOn: { value: 0 }, uTint: { value: new THREE.Color("#888") }, uM: { value: new THREE.Matrix4() } },
      vertexShader: "varying vec3 vW; varying vec4 vM; uniform mat4 uM; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vM = uM * w; gl_Position = projectionMatrix * viewMatrix * w; }",
      fragmentShader: FLOOR,
    }));
    scene.add(this.floor);

    // what the paint mirrors: the bars, a lit floor, and two tall soft boxes that draw the flanks
    const e = new THREE.Scene(), lamp = (w: number, h: number, x: number, y: number, z: number, k: number, tint = 0xffffff) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(tint).multiplyScalar(k), side: THREE.DoubleSide })); p.position.set(x, y - 0.6, z); p.lookAt(0, 0, 0); e.add(p); return p; };
    e.background = new THREE.Color(0.012, 0.013, 0.016);
    for (let i = -4; i < 5; i++) lamp(0.3, 6.6, i * GAP, HIGH, 0, 26).rotation.set(Math.PI / 2, 0, 0);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(9, 40), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.05, 0.052, 0.056) }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.6;
    e.add(ground);
    lamp(7, 1.1, 1, 2.3, 9, 5.5, 0xfff4e6);
    lamp(7, 1.1, -1, 2.3, -9, 5.5, 0xe8f1ff);
    lamp(2.4, 2.6, 11, 2.0, 2.2, 3.4);
    lamp(2.4, 2.2, -11, 2.2, -1.5, 3.4);
    const gen = new THREE.PMREMGenerator(this.r);
    scene.environment = gen.fromScene(e, 0.008, 0.1, 50).texture;
    gen.dispose();
    const key = new THREE.DirectionalLight(0xffffff, 1.1);
    key.position.set(2, 6, 2.5);
    scene.add(key);
  }

  private own: OwnCar | null = null;
  /** Roll in another car, from a file of the player's if there is one. */
  async show(racer: Racer, own: OwnModel | null = null) {
    const mine = ++this.wanted, cast = castOf(circuitFacts(63), [racer], 0);
    if (this.field) this.dip = 1;
    const [paint] = await Promise.all([loadPaint(cast, this.low || this.quality === "medium"), this.field && !this.still ? new Promise((r) => setTimeout(r, 230)) : null]);
    if (this.dead || mine !== this.wanted) { paint.sheets.dispose(); paint.detail.dispose(); paint.text.dispose(); return; }
    this.car = blank(racer.number, cast.drivers[0]);
    this.car.shown = this.car.ok = true;
    this.car.gear = 0;
    const q = { ...QUALITY[this.quality], shine: [0, 0] as [number, number], carLod: [60, 90] as [number, number] };
    const field = new Field(cast, { heat: () => 0, tyre: () => this.tyre }, [this.car, blank(241, null)], q, this.W, this.model, paint);
    this.clear();
    this.field = field;
    if (own) field.dress(0, (this.own = new OwnCar(this.r, own, this.W)));
    this.paint = paint;
    this.scene.add(field.group);
    (this.floor.material.uniforms.uTint.value as THREE.Color).set(teamOf(racer.team).color);
    this.dip = 0;
  }

  private clear() {
    if (!this.field) return;
    this.field.dress(0, null);
    this.own?.dispose();
    this.own = null;
    this.scene.remove(this.field.group);
    this.field.group.traverse((o) => { if (o instanceof THREE.InstancedMesh) o.dispose(); });
    for (const t of [this.paint!.sheets, this.paint!.detail, this.paint!.text]) t.dispose();
  }

  go(name: SpotName, x = 0, y = 0) { this.aim = SPOTS[name]; this.wantShift = { x, y }; this.turn = this.tip = 0; }
  /** Turn the car by hand, in pixels dragged. */
  drag(dx: number, dy: number) { this.turn -= dx * 0.28; this.tip = Math.max(-12, Math.min(38, this.tip + dy * 0.12)); this.spinning = 0; }

  resize(w: number, h: number) {
    const dpr = Math.min(QUALITY[this.quality].maxDpr, devicePixelRatio || 1);
    this.r.setPixelRatio(dpr);
    this.r.setSize(w, h, false);
    this.camera.aspect = w / h;
    const k = this.low ? 0.35 : 0.6;
    this.mirror.setSize(Math.max(16, Math.floor(w * dpr * k)), Math.max(16, Math.floor(h * dpr * k)));
  }

  private frame = (now: number) => {
    if (this.dead) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (now - (this.last || now)) / 1000);
    if (now - this.last < 1000 / 70 && this.last) return;
    this.last = now;
    this.lit += dt;
    this.spinning += dt;
    const { spot, aim, camera } = this, k = this.still ? 1 : 1 - Math.exp(-dt * 2.6);
    // the shorter way round
    spot.yaw += ((((aim.yaw + this.turn - spot.yaw) % 360) + 540) % 360 - 180) * k;
    spot.pitch += (Math.max(1.5, aim.pitch + this.tip) - spot.pitch) * k;
    spot.far += (aim.far - spot.far) * k;
    spot.fov += (aim.fov - spot.fov) * k;
    spot.at = spot.at.map((v, i) => v + (aim.at[i] - v) * k) as Spot["at"];
    this.shift.x += (this.wantShift.x - this.shift.x) * k;
    this.shift.y += (this.wantShift.y - this.shift.y) * k;
    // on a narrow picture step back until the car fits
    const a = ((spot.yaw + (this.still ? 0 : 5 * Math.sin(this.spinning * 0.16))) * Math.PI) / 180, p = (spot.pitch * Math.PI) / 180, back = spot.far * Math.max(1, 1.45 / camera.aspect);
    const eye = camera.position.set(spot.at[0] + Math.cos(a) * Math.cos(p) * back, spot.at[1] + Math.sin(p) * back, spot.at[2] + Math.sin(a) * Math.cos(p) * back);
    camera.fov = spot.fov;
    camera.setViewOffset(1000 * camera.aspect, 1000, -this.shift.x * 1000 * camera.aspect, this.shift.y * 1000, 1000 * camera.aspect, 1000);
    camera.lookAt(...spot.at);
    camera.updateMatrixWorld();

    // the bars come on one after the other, from the back of the room to the front
    let sum = 0;
    this.bars.forEach((m, i) => {
      const t = this.still ? 9 : this.lit * 9 - (BARS - i) * 0.55, on = t <= 0 ? 0 : t > 1.4 ? 1 : 0.35 + 0.65 * Math.abs(Math.sin(t * 7)), v = on * (1 - 0.82 * this.fade);
      sum += v / BARS;
      m.color.setScalar(5.5 * v);
      this.glow[i].color.setRGB(0.10 * v, 0.105 * v, 0.115 * v);
    });
    this.fade += (this.dip - this.fade) * (1 - Math.exp(-dt * 14));
    this.scene.environmentIntensity = 0.02 + 0.98 * sum;
    (this.scene.children.find((o) => o instanceof THREE.DirectionalLight) as THREE.DirectionalLight).intensity = 1.1 * sum;
    this.floor.material.uniforms.uOn.value = sum;

    if (this.field) {
      this.car.steer = 0.13;
      this.car.drs = this.flap;
      this.field.place();
      this.field.update(0, 0, camera, this.focus, 0, -1);
    }
    // the same room seen from below the floor
    this.below.position.set(eye.x, -eye.y, eye.z);
    this.below.projectionMatrix.copy(camera.projectionMatrix);
    this.below.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    this.below.lookAt(spot.at[0], -spot.at[1], spot.at[2]);
    this.below.updateMatrixWorld();
    (this.floor.material.uniforms.uM.value as THREE.Matrix4).set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(this.below.projectionMatrix).multiply(this.below.matrixWorldInverse);
    this.floor.visible = false;
    this.r.setRenderTarget(this.mirror);
    this.r.render(this.scene, this.below);
    this.r.setRenderTarget(null);
    this.floor.visible = true;
    this.r.render(this.scene, camera);
  };
  private fade = 0;
  private focus = new THREE.Vector3();

  dispose() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.clear();
    this.mirror.dispose();
    this.scene.environment?.dispose();
    this.scene.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
    this.r.dispose();
    this.r.forceContextLoss();
  }
}
const ONE = new THREE.Vector3(1, 1, 1);

/** Light spilling round a bar. */
function blob() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!, d = g.createImageData(64, 64);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    const u = Math.abs(x - 31.5) / 32, v = Math.max(0, Math.abs(y - 31.5) / 32 - 0.8) / 0.2, k = Math.max(0, 1 - Math.hypot(u, v)) ** 2.4;
    d.data.set([255 * k, 255 * k, 255 * k, 255], (y * 64 + x) * 4);
  }
  g.putImageData(d, 0, 0);
  return new THREE.CanvasTexture(c);
}
