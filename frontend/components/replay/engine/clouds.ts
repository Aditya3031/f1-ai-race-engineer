/**
 * Clouds. A layer of three-dimensional noise is lit by the sun and the sky and
 * painted, a tile at a time, into a picture of the whole sky dome; two such pictures
 * take turns so the sky keeps moving. How much of the sky is covered comes from the
 * race's weather record. The shapes themselves are illustrative.
 */
import * as THREE from "three";
import { SKY_PARS } from "./atmosphere";

/** direction <-> place in the picture: horizon on the rim, straight up in the middle */
export const DOME_UV = /* glsl */ `vec2 domeUv(vec3 d){ return d.xz / (1.0 + max(d.y, -0.02)) * 0.488 + 0.5; }`;

const NOISE = /* glsl */ `
varying vec2 vUv; uniform float uZ;
vec3 h3(ivec3 p, int n){ p = ((p % n) + n) % n; uvec3 q = uvec3(p) * uvec3(1597334673u, 3812015801u, 2798796415u); q = (q.x ^ q.y ^ q.z ^ uint(n * 7919)) * uvec3(1597334673u, 3812015801u, 2798796415u); return vec3(q) / 4294967295.0; }
float cells(vec3 p, int n){ p *= float(n); ivec3 i = ivec3(floor(p)); vec3 f = fract(p); float d = 9.0; for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { ivec3 o = ivec3(x, y, z); vec3 r = vec3(o) + h3(i + o, n) - f; d = min(d, dot(r, r)); } return 1.0 - min(1.0, sqrt(d)); }
float grad(vec3 p, int n){ p *= float(n); ivec3 i = ivec3(floor(p)); vec3 f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); float s = 0.0;
  for (int k = 0; k < 8; k++) { ivec3 o = ivec3(k & 1, (k >> 1) & 1, k >> 2); vec3 w = mix(1.0 - u, u, vec3(o)); s += w.x * w.y * w.z * dot(normalize(h3(i + o, n) * 2.0 - 1.0), f - vec3(o)); } return s; }
void main(){
  vec3 p = vec3(vUv, uZ);
  float n = 0.5 + 0.5 * (grad(p, 4) + 0.5 * grad(p, 8) + 0.25 * grad(p, 16)) * 1.25, a = cells(p, 4), b = cells(p, 8), c = cells(p, 16), w = a * 0.625 + b * 0.25 + c * 0.125;
  gl_FragColor = vec4(clamp((mix(w, 1.0, clamp(n, 0.0, 1.0)) - 0.5) / 0.45, 0.0, 1.0), a, b, c);
}`;

/** How thick the cloud is at a point (km, y above the ground): shared by the picture and by the shadows on the ground. */
const FIELD = /* glsl */ `
uniform highp sampler3D uVol; uniform sampler2D uNoise; uniform vec2 uWind; uniform float uCover, uBase, uTop, uThick;
float cover(vec2 q){ float w = textureLod(uNoise, q * 0.021, 3.0).r * 0.66 + textureLod(uNoise, q * 0.063 + 0.37, 3.5).g * 0.34; float t = mix(0.79, 0.02, uCover); return max(smoothstep(t, t + mix(0.3, 0.42, uCover), w), smoothstep(0.86, 0.97, uCover) * (0.72 + 0.28 * w)); }
float body(vec3 p, float c, bool fine){
  float h = (p.y - uBase) / (uTop - uBase); if (h <= 0.0 || h >= 1.0 || c <= 0.0) return 0.0;
  // small clouds stay shallow, big ones tower
  float top = mix(0.24, 1.0, c * c), shape = smoothstep(0.0, 0.08, h) * (1.0 - smoothstep(top * 0.3, top, h));
  vec3 q = vec3(p.x + uWind.x, p.y, p.z + uWind.y);
  float n = textureLod(uVol, q * 0.21, 0.0).r * 0.72 + textureLod(uVol, q * 0.57 + 0.17, 0.0).r * 0.28, deck = smoothstep(0.86, 0.97, uCover);
  float d = max(n * shape * 1.12 - (1.0 - c), deck * shape * (0.12 + 0.6 * n * n)); if (d <= 0.0) return 0.0;
  if (fine) {
    // billows eaten into the outside, wisps underneath
    float w = dot(textureLod(uVol, q * vec3(1.13, 1.3, 1.13) + 0.31, 0.0).gba, vec3(0.55, 0.3, 0.15)) * 0.68 + dot(textureLod(uVol, q * 4.3 + 0.7, 0.0).gb, vec2(0.62, 0.38)) * 0.32;
    d -= (1.0 - mix(1.0 - w, w, smoothstep(0.0, 0.25, h))) * mix(0.34, 0.12, deck) * exp(-d * 2.2);
  }
  return max(d, 0.0) * 1.5;
}`;

const PAINT = (steps: number, toSun: number) => /* glsl */ `
varying vec2 vUv; ${SKY_PARS} ${FIELD}
uniform vec3 uSunC, uSunHigh, uAmb, uLow, uFade; uniform float uGrey, uSalt, uSeen, uHigh;
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float shell(float y, float H){ const float R = 6360.0; return -R * y + sqrt(R * R * y * y + 2.0 * R * H + H * H); }
void main(){
  vec2 q = (vUv - 0.5) / 0.488; float r2 = dot(q, q);
  if (r2 > 1.09) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec3 d = normalize(vec3(2.0 * q.x, max(1.0 - r2, 0.004), 2.0 * q.y));
  float a = shell(d.y, uBase), b = min(shell(d.y, uTop), a + 16.0), mu = dot(d, uSun), T = 1.0, seen = 0.0, w = 0.0; vec3 L = vec3(0.0);
  // long strides through clear air; back up and take short ones once there is cloud
  float far = clamp((b - a) / ${Math.round(steps * 0.5)}.0, 0.06, ${steps > 40 ? 0.13 : 0.24}), near = min(far, 0.03 + 0.0016 * a), dt = far, t = a + 0.5 * far; int clear = 0;
  if (a < 95.0) for (int i = 0; i < ${steps * 3}; i++) {
    if (t > b) break;
    vec3 p = d * t; p.y = p.y + t * t / 12720.0; // the ground curves away
    float c = cover(p.xz + uWind), k = c > 0.0 ? body(p, c, true) : 0.0;
    if (k <= 0.002) { clear++; if (clear > 8) dt = far; t += dt; continue; }
    if (dt > near) { t -= dt - near; dt = near; clear = 0; continue; }
    clear = 0;
    float h = (p.y - uBase) / (uTop - uBase), sig = k * uThick, od = 0.0, s = 0.05;
    for (int j = 0; j < ${toSun}; j++) { vec3 o = p + uSun * s; od += body(o, cover(o.xz + uWind), j < 2) * s * 0.9; s *= 2.05; }
    od *= uThick;
    // light that has been turned many times inside the cloud goes further and in all directions
    float lit = 0.0, g = 1.0, x = 1.0, e = 1.0;
    for (int n = 0; n < 3; n++) { lit += x * (0.75 * ring(mu, 0.8 * g) + 0.25 * ring(mu, -0.35 * g)) * exp(-od * e); x *= 0.6; g *= 0.5; e *= 0.27; }
    // seen from the sun's side, the folds between billows are darker than their tops
    lit *= mix(1.0, 1.0 - exp(-(od + sig * 0.05) * 1.6), 0.55 * (0.5 - 0.5 * mu) + 0.15);
    float over = uThick * c * (1.0 - h) * (uTop - uBase) * 0.55, down = 1.0 / (1.0 + 0.105 * over);
    vec3 glow = uSunC * (lit * 2.5 + max(uSun.y, 0.0) * 0.2 * down) + uAmb * (0.25 + 0.75 * h) * mix(down, 1.0, 0.45) + uLow * (1.0 - h);
    float st = exp(-sig * dt); L += T * glow * (1.0 - st); T *= st; seen += t * (1.0 - st); w += 1.0 - st; t += dt;
    if (T < 0.012) { T = 0.0; break; }
  }
  // distance pales a cloud into the air in front of it
  float dist = w > 0.0 ? seen / w : a, pale = exp(-dist / uSeen);
  vec3 air = mix(clearSky(d), uFade, uGrey * uGrey);
  L = L * pale + air * (1.0 - T) * (1.0 - pale);
  // thin ice clouds, far above
  if (uHigh > 0.0) {
    float t = shell(d.y, 9.0); vec2 o = d.xz * t + uWind * 1.7; vec2 bend = vec2(textureLod(uNoise, o * 0.0031, 4.0).r, textureLod(uNoise, o * 0.0031 + 0.5, 4.0).r) * 9.0;
    float n = texture2D(uNoise, (o + bend) * vec2(0.0075, 0.021)).r * 0.6 + texture2D(uNoise, (o + bend * 1.7) * vec2(0.021, 0.075)).g * 0.4;
    float c = smoothstep(0.5, 1.0, n) * smoothstep(0.3, 0.75, textureLod(uNoise, o * 0.0045 + 0.2, 3.0).r) * uHigh * exp(-t / 90.0);
    L += T * c * (uSunHigh * (0.085 + 0.5 * ring(mu, 0.7)) + uAmb * 0.4); T *= 1.0 - c * 0.7;
  }
  gl_FragColor = vec4(sqrt(clamp(L / 12.0, 0.0, 1.0)) + (ign(gl_FragCoord.yx + 17.0) - 0.5) / 255.0, T);
}`;

/** How much sun gets down to each place on the ground. */
const SHADE = /* glsl */ `
varying vec2 vUv; uniform vec3 uSun; uniform vec4 uRect; ${FIELD}
void main(){
  vec2 g = (uRect.xy + (vUv * 1.5 - 0.25) / uRect.zw) * 0.001; vec3 s = uSun / max(uSun.y, 0.12); float od = 0.0;
  for (int i = 0; i < 12; i++) { float y = mix(uBase, uTop, (float(i) + 0.5) / 12.0); vec3 p = vec3(g.x + s.x * y, y, g.y + s.z * y); od += body(p, cover(p.xz + uWind), true) * (uTop - uBase) / 12.0 * length(s); }
  gl_FragColor = vec4(vec3(exp(-od * uThick * 0.32)), 1.0);
}`;

export interface CloudLight { sun: THREE.Vector3; sunC: THREE.Color; high: THREE.Color; amb: THREE.Color; low: THREE.Color; fade: THREE.Color; cover: number; grey: number }

const u = <T>(value: T) => ({ value });

export class Clouds {
  /** for the dome: the two pictures, how far the wind has carried each since, and the mix */
  readonly show = { uCloudA: u<THREE.Texture | null>(null), uCloudB: u<THREE.Texture | null>(null), uDrift: u(new THREE.Vector4()), uCloudMix: u(0), uCloudH: u(1.3) };
  /** sun on the ground under them, and how far that has moved (in the class map's units) */
  readonly ground: THREE.WebGLRenderTarget;
  readonly shift = new THREE.Vector2();
  /** counts finished pictures */
  done = 0;
  private rt: THREE.WebGLRenderTarget[];
  private at = [new THREE.Vector2(), new THREE.Vector2()];
  private shadeAt = new THREE.Vector2();
  private vol: THREE.WebGL3DRenderTarget;
  private f = { uVol: u<THREE.Texture | null>(null), uNoise: u<THREE.Texture | null>(null), uWind: u(new THREE.Vector2()), uCover: u(0.3), uBase: u(1.3), uTop: u(3.2), uThick: u(50) };
  private p: Record<string, THREE.IUniform>;
  private paint: THREE.ShaderMaterial;
  private shade: THREE.ShaderMaterial;
  private quad: THREE.Mesh;
  private flat = new THREE.Scene();
  private eye = new THREE.Camera();
  /** which picture is being painted, and how many of its tiles are finished; -1 waits */
  private slot = 0;
  private tile = -1;
  private fade = 1;
  private paintedAt = -1e9;
  private now = new THREE.Vector2();

  constructor(private r: THREE.WebGLRenderer, noise: THREE.Texture, ray: THREE.Texture, mie: THREE.Texture, private size: number, private tiles: number, steps: number, toSun: number, private rect: THREE.Vector4, private drift: THREE.Vector2) {
    const full = `varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`, base = { vertexShader: full, depthTest: false, depthWrite: false, toneMapped: false, fog: false };
    const N = 64;
    this.vol = new THREE.WebGL3DRenderTarget(N, N, N, { depthBuffer: false });
    const t = this.vol.texture;
    t.format = THREE.RGBAFormat;
    t.type = THREE.UnsignedByteType;
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
    this.f.uVol.value = t;
    this.f.uNoise.value = noise;
    this.p = { ...this.f, uRay: u(ray), uMie: u(mie), uSun: u(new THREE.Vector3(0, 1, 0)), uSunC: u(new THREE.Color()), uSunHigh: u(new THREE.Color()), uAmb: u(new THREE.Color()), uLow: u(new THREE.Color()), uFade: u(new THREE.Color()), uGrey: u(0), uSalt: u(0), uSeen: u(30), uHigh: u(0.5) };
    this.paint = new THREE.ShaderMaterial({ ...base, uniforms: this.p, fragmentShader: PAINT(steps, toSun) });
    this.shade = new THREE.ShaderMaterial({ ...base, uniforms: { ...this.f, uSun: this.p.uSun, uRect: u(rect) }, fragmentShader: SHADE });
    this.rt = [0, 1].map(() => new THREE.WebGLRenderTarget(size, size, { depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, generateMipmaps: false }));
    this.ground = new THREE.WebGLRenderTarget(256, 256, { depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, generateMipmaps: false });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const nm = new THREE.ShaderMaterial({ ...base, uniforms: { uZ: u(0) }, fragmentShader: NOISE });
    this.quad = new THREE.Mesh(g, nm);
    this.quad.frustumCulled = false;
    this.flat.add(this.quad);
    this.flat.matrixWorldAutoUpdate = false;
    this.keep(() => { for (let z = 0; z < N; z++) { nm.uniforms.uZ.value = (z + 0.5) / N; r.setRenderTarget(this.vol, z); r.render(this.flat, this.eye); } });
    nm.dispose();
    this.show.uCloudA.value = this.rt[0].texture;
    this.show.uCloudB.value = this.rt[1].texture;
  }

  private keep(f: () => void) {
    const { r } = this, old = r.getRenderTarget(), auto = r.autoClear, sh = r.shadowMap.autoUpdate;
    r.autoClear = false;
    r.shadowMap.autoUpdate = false;
    f();
    r.setRenderTarget(old);
    r.autoClear = auto;
    r.shadowMap.autoUpdate = sh;
  }

  /** New light or cover. */
  set(l: CloudLight, humid: number) {
    const p = this.p;
    p.uSun.value.copy(l.sun);
    p.uSunC.value.copy(l.sunC);
    p.uSunHigh.value.copy(l.high);
    p.uAmb.value.copy(l.amb);
    p.uLow.value.copy(l.low);
    p.uFade.value.copy(l.fade);
    p.uGrey.value = l.grey;
    p.uCover.value = l.cover;
    p.uBase.value = 1.35 - 0.6 * l.grey;
    p.uTop.value = 3.5 - 1.3 * l.grey;
    p.uThick.value = 46 - 18 * l.grey;
    p.uSeen.value = 34 - 22 * humid;
    p.uHigh.value = 0.7 * (1 - l.grey);
    this.show.uCloudH.value = p.uBase.value as number;
    this.shade.uniforms.uRect.value = this.rect;
  }

  private start(t: number) {
    this.p.uWind.value.copy(this.wind(t, this.now));
    this.at[this.slot].copy(this.now);
    this.tile = 0;
    this.paintedAt = t;
  }
  private wind(t: number, out: THREE.Vector2) { return out.copy(this.drift).multiplyScalar(t * 0.001); }

  private step(n: number) {
    const k = this.tiles, rt = this.rt[this.slot], edge = (i: number) => Math.round((i * this.size) / k); // whole pixels, or a seam stays unpainted
    this.quad.material = this.paint;
    for (; n > 0 && this.tile < k * k; n--, this.tile++) {
      const x = this.tile % k, y = Math.floor(this.tile / k);
      rt.scissorTest = true;
      rt.scissor.set(edge(x), edge(y), edge(x + 1) - edge(x), edge(y + 1) - edge(y));
      this.r.setRenderTarget(rt);
      this.r.render(this.flat, this.eye);
    }
    if (this.tile < k * k) return;
    this.tile = -1;
    this.done++;
    this.fade = 0;
    // shadows on the ground move with the same wind
    this.quad.material = this.shade;
    this.r.setRenderTarget(this.ground);
    this.r.render(this.flat, this.eye);
    this.shadeAt.copy(this.at[this.slot]);
  }

  /** Paint the whole sky for this moment at once. */
  all(t: number) {
    this.start(t);
    this.keep(() => this.step(1e9));
    this.fade = 1;
    this.settle();
    this.place(t);
  }
  /** the picture just finished is the one on show; the other one is painted next */
  private settle() { this.show.uCloudMix.value = this.slot; this.slot = 1 - this.slot; }

  private place(t: number) {
    const w = this.wind(t, this.now), d = this.show.uDrift.value;
    d.set(w.x - this.at[0].x, w.y - this.at[0].y, w.x - this.at[1].x, w.y - this.at[1].y);
    this.shift.set((w.x - this.shadeAt.x) * 1000 * this.rect.z, (w.y - this.shadeAt.y) * 1000 * this.rect.w);
  }

  /** A little more paint every picture. `dt`: real seconds. */
  update(t: number, dt: number, perFrame: number) {
    if (this.fade < 1) {
      this.fade = Math.min(1, this.fade + dt / 1.5);
      const f = this.fade * this.fade * (3 - 2 * this.fade);
      this.show.uCloudMix.value = this.slot ? f : 1 - f;
      if (this.fade >= 1) this.settle();
    } else if (this.tile < 0) { if (Math.abs(t - this.paintedAt) > 2) this.start(t); } else this.keep(() => this.step(perFrame));
    this.place(t);
  }

  dispose() {
    for (const x of [...this.rt, this.ground, this.vol]) x.dispose();
    this.paint.dispose();
    this.shade.dispose();
    this.quad.geometry.dispose();
  }
}

/** For the dome: light of the clouds in this direction (RGB) and how much of the sky behind comes through (A). */
export const CLOUDS_AT = /* glsl */ `
uniform sampler2D uCloudA, uCloudB; uniform vec4 uDrift; uniform float uCloudMix, uCloudH; ${DOME_UV}
vec4 cloudsAt(vec3 d){
  float t = uCloudH / (max(d.y, 0.0) + 0.012); vec3 p = d * t;
  vec4 a = texture2D(uCloudA, domeUv(normalize(p + vec3(uDrift.x, 0.0, uDrift.y)))), b = texture2D(uCloudB, domeUv(normalize(p + vec3(uDrift.z, 0.0, uDrift.w))));
  a.rgb *= a.rgb * 12.0; b.rgb *= b.rgb * 12.0; return mix(a, b, uCloudMix);
}`;
