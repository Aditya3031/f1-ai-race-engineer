/**
 * What colour the sky is, worked out from how air, haze and ozone scatter and
 * swallow sunlight (after S. Hillaire, "A Scalable and Production Ready Sky and
 * Atmosphere Rendering Technique", 2020). Small tables, computed here and handed
 * to the sky's shader; the same tables give the colour of the sun and of distant air.
 */
import * as THREE from "three";

type V3 = [number, number, number];
/** km */
const RG = 6360, RT = 6460, H2 = RT * RT - RG * RG;
/** per km at sea level, for red, green and blue; ozone takes orange-red light too, which keeps twilight blue instead of pink */
const RAY = [6.1e-3, 13.5e-3, 32.2e-3], MIE = 3.996e-3, MIE_LOST = 0.444e-3, OZONE = [2.1e-3, 1.95e-3, 0.09e-3];
const TW = 64, TH = 24, MW = 24, MH = 10;
export const SKY_W = 32, SKY_H = 48;

export class Atmosphere {
  /** scattered by the air itself, all orders; and by haze, without the bright ring around the sun (the shader adds that) */
  readonly ray: THREE.DataTexture;
  readonly mie: THREE.DataTexture;
  private through = new Float32Array(TW * TH * 3);
  private again = new Float32Array(MW * MH * 3);
  private a = new Float32Array(SKY_W * SKY_H * 4);
  private m = new Float32Array(SKY_W * SKY_H * 4);
  private s: V3 = [0, 0, 0];
  private e: V3 = [0, 0, 0];

  /** `haze`: 1 is clear country air; `alt`: height above the sea in km */
  constructor(private haze: number, private alt: number) {
    const tex = (d: Float32Array) => {
      const t = new THREE.DataTexture(new Uint16Array(d.length), SKY_W, SKY_H, THREE.RGBAFormat, THREE.HalfFloatType);
      t.magFilter = t.minFilter = THREE.LinearFilter;
      return t;
    };
    this.ray = tex(this.a);
    this.mie = tex(this.m);
    this.fillThrough();
    this.fillAgain();
  }

  /** what is in the air at height h: scattered by air (3) and haze, and everything lost (3) */
  private med(h: number) {
    const r = Math.exp(-h / 8), m = Math.exp(-h / 1.2) * this.haze, o = Math.max(0, 1 - Math.abs(h - 25) / 15);
    this.rs = r;
    this.ms = MIE * m;
    for (let c = 0; c < 3; c++) this.e[c] = RAY[c] * r + (MIE + MIE_LOST) * m + OZONE[c] * o;
  }
  private rs = 0;
  private ms = 0;

  private fillThrough() {
    for (let j = 0; j < TH; j++) for (let i = 0; i < TW; i++) {
      const rho = (Math.sqrt(H2) * j) / (TH - 1), r = Math.sqrt(rho * rho + RG * RG), near = RT - r, d = near + (i / (TW - 1)) * (rho + Math.sqrt(H2) - near), mu = d < 1e-6 ? 1 : (H2 - rho * rho - d * d) / (2 * r * d);
      const N = 40, sum = [0, 0, 0];
      for (let k = 0; k < N; k++) {
        const t = (d * (k + 0.5)) / N;
        this.med(Math.max(0, Math.sqrt(r * r + t * t + 2 * r * mu * t) - RG));
        for (let c = 0; c < 3; c++) sum[c] += this.e[c];
      }
      for (let c = 0; c < 3; c++) this.through[(j * TW + i) * 3 + c] = Math.exp((-sum[c] * d) / N);
    }
  }

  /** How much light from direction `mu` (cosine from straight up) reaches height h (km). */
  light(h: number, mu: number, out: V3): V3 {
    const r = RG + Math.min(99.9, Math.max(0.001, h)), rho = Math.sqrt(Math.max(0, r * r - RG * RG)), dip = -rho / r;
    if (mu < dip) { out[0] = out[1] = out[2] = 0; return out; }
    const d = -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + RT * RT)), near = RT - r;
    const x = Math.min(TW - 1.001, Math.max(0, ((d - near) / (rho + Math.sqrt(H2) - near)) * (TW - 1))), y = Math.min(TH - 1.001, (rho / Math.sqrt(H2)) * (TH - 1));
    const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, T = this.through, q = (j * TW + i) * 3;
    // the sun is a disc: it sets over half a degree, not at once
    const rise = Math.min(1, (mu - dip) / 0.0093);
    for (let c = 0; c < 3; c++) out[c] = rise * ((T[q + c] * (1 - u) + T[q + 3 + c] * u) * (1 - v) + (T[q + TW * 3 + c] * (1 - u) + T[q + TW * 3 + 3 + c] * u) * v);
    return out;
  }

  /** Light that has been scattered twice and more. */
  private fillAgain() {
    const D = 48, N = 10;
    for (let j = 0; j < MH; j++) for (let i = 0; i < MW; i++) {
      const h0 = 0.02 + 60 * (j / (MH - 1)) ** 2, r0 = RG + h0, mu0 = -0.25 + (1.25 * i) / (MW - 1), sx = Math.sqrt(1 - mu0 * mu0), L = [0, 0, 0], F = [0, 0, 0];
      for (let k = 0; k < D; k++) {
        const y = 1 - (2 * (k + 0.5)) / D, q = Math.sqrt(1 - y * y), a = k * 2.399963, x = Math.cos(a) * q;
        const floor = r0 * r0 * (y * y - 1) + RG * RG, hit = y < 0 && floor > 0, far = hit ? -r0 * y - Math.sqrt(floor) : -r0 * y + Math.sqrt(r0 * r0 * (y * y - 1) + RT * RT);
        const T = [1, 1, 1];
        for (let n = 0; n < N; n++) {
          const f0 = n / N, f1 = (n + 1) / N, t = far * ((f0 + f1) / 2) ** 2, dt = far * (f1 * f1 - f0 * f0), r = Math.sqrt(r0 * r0 + t * t + 2 * r0 * y * t), h = Math.max(0, r - RG);
          this.light(h, (r0 * mu0 + t * (x * sx + y * mu0)) / r, this.s);
          this.med(h);
          for (let c = 0; c < 3; c++) {
            const scat = RAY[c] * this.rs + this.ms, e = Math.max(1e-7, this.e[c]), step = Math.exp(-e * dt), w = (T[c] * scat * (1 - step)) / e;
            L[c] += (w * this.s[c]) / (4 * Math.PI);
            F[c] += w;
            T[c] *= step;
          }
        }
        if (hit) { this.light(0.001, mu0, this.s); for (let c = 0; c < 3; c++) L[c] += (T[c] * this.s[c] * Math.max(0, mu0) * 0.25) / Math.PI; }
      }
      for (let c = 0; c < 3; c++) this.again[(j * MW + i) * 3 + c] = L[c] / D / (1 - F[c] / D);
    }
  }

  /** Work out the sky for a sun at this height above the horizon (radians). */
  sky(elevation: number) {
    const r0 = RG + Math.max(0.01, this.alt), sy = Math.sin(elevation), sx = Math.cos(elevation), N = 28, s = this.s;
    for (let j = 0; j < SKY_H; j++) {
      const el = (j / (SKY_H - 1)) ** 2 * (Math.PI / 2), y = Math.sin(el), q = Math.cos(el), far = -r0 * y + Math.sqrt(r0 * r0 * (y * y - 1) + RT * RT);
      for (let i = 0; i < SKY_W; i++) {
        const x = q * Math.cos((Math.PI * i) / (SKY_W - 1)), nu = x * sx + y * sy, pr = (3 / (16 * Math.PI)) * (1 + nu * nu), T = [1, 1, 1], A = [0, 0, 0], M = [0, 0, 0];
        for (let n = 0; n < N; n++) {
          const f0 = n / N, f1 = (n + 1) / N, t = far * ((f0 + f1) / 2) ** 2, dt = far * (f1 * f1 - f0 * f0), r = Math.sqrt(r0 * r0 + t * t + 2 * r0 * y * t), h = Math.max(0, r - RG), mu = (r0 * sy + t * nu) / r;
          this.light(h, mu, s);
          this.med(h);
          const v = Math.min(MW - 1.001, Math.max(0, ((mu + 0.25) / 1.25) * (MW - 1))), w = Math.min(MH - 1.001, Math.sqrt(Math.min(60, h) / 60) * (MH - 1)), a = Math.floor(v), b = Math.floor(w), fv = v - a, fw = w - b, G = this.again, o = (b * MW + a) * 3;
          for (let c = 0; c < 3; c++) {
            const e = Math.max(1e-7, this.e[c]), step = Math.exp(-e * dt), k = (T[c] * (1 - step)) / e;
            const more = (G[o + c] * (1 - fv) + G[o + 3 + c] * fv) * (1 - fw) + (G[o + MW * 3 + c] * (1 - fv) + G[o + MW * 3 + 3 + c] * fv) * fw;
            A[c] += k * (RAY[c] * this.rs * (s[c] * pr + more) + this.ms * more);
            M[c] += k * this.ms * s[c];
            T[c] *= step;
          }
        }
        const p = (j * SKY_W + i) * 4;
        for (let c = 0; c < 3; c++) { this.a[p + c] = A[c]; this.m[p + c] = M[c]; }
        this.a[p + 3] = this.m[p + 3] = 1;
      }
    }
  }

  /** Bring the tables to the scene's brightness and hand them over. `night`: the faint light left without a sun, strongest near the horizon. */
  publish(gain: number, night: V3) {
    for (let j = 0; j < SKY_H; j++) {
      const n = 0.4 + 0.6 * (1 - Math.sin((j / (SKY_H - 1)) ** 2 * (Math.PI / 2)));
      for (let i = 0; i < SKY_W; i++) for (let c = 0, p = (j * SKY_W + i) * 4; c < 3; c++) { this.a[p + c] = this.a[p + c] * gain + night[c] * n; this.m[p + c] *= gain; }
    }
    for (const [t, d] of [[this.ray, this.a], [this.mie, this.m]] as const) { const o = t.image.data as unknown as Uint16Array; for (let i = 0; i < d.length; i++) o[i] = THREE.DataUtils.toHalfFloat(Math.min(6e4, d[i])); t.needsUpdate = true; }
  }

  /** Average over the whole sky (weighted by how much each part lights level ground), over a band just above the horizon, and that band on the sun's side. */
  means() {
    const all = [0, 0, 0], low = [0, 0, 0], sun = [0, 0, 0];
    let wa = 0, wl = 0, ws = 0;
    for (let j = 0; j < SKY_H; j++) {
      const el = (j / (SKY_H - 1)) ** 2 * (Math.PI / 2), w = Math.cos(el) * Math.sin(el) * (j / (SKY_H - 1));
      for (let i = 0; i < SKY_W; i++) {
        const p = (j * SKY_W + i) * 4, nu = Math.cos((Math.PI * i) / (SKY_W - 1)), hg = 0.36 / (12.566 * (1.64 - 1.6 * nu * Math.cos(el)) ** 1.5);
        const band = el > 0.02 && el < 0.09 ? 1 : 0, face = band * Math.max(0, nu) ** 6;
        for (let c = 0; c < 3; c++) {
          const v = this.a[p + c] + this.m[p + c] * Math.min(hg, 0.5);
          all[c] += v * w; low[c] += (this.a[p + c] + this.m[p + c] * 0.04) * band; sun[c] += v * face;
        }
        wa += w; wl += band; ws += face;
      }
    }
    return { all: all.map((v) => v / wa) as V3, low: low.map((v) => v / wl) as V3, sun: sun.map((v) => v / ws) as V3 };
  }

  dispose() { this.ray.dispose(); this.mie.dispose(); }
}

/** Looks the tables up. `uSun` points at the sun; the haze's glow around it is added here. */
export const SKY_PARS = /* glsl */ `
uniform sampler2D uRay, uMie; uniform vec3 uSun;
float ring(float c, float g){ float k = 1.0 + g * g - 2.0 * g * c; return (1.0 - g * g) / (12.566 * k * sqrt(k)); }
vec3 clearSky(vec3 d){
  float el = asin(clamp(d.y, 0.0, 1.0)), nu = dot(d, uSun);
  float az = dot(normalize(d.xz + 1e-5), normalize(uSun.xz + 1e-5));
  vec2 uv = (vec2(acos(clamp(az, -1.0, 1.0)) / 3.14159 * ${SKY_W - 1}.0, sqrt(el / 1.5708) * ${SKY_H - 1}.0) + 0.5) / vec2(${SKY_W}.0, ${SKY_H}.0);
  return texture2D(uRay, uv).rgb + texture2D(uMie, uv).rgb * (0.93 * ring(nu, 0.78) + 0.07 * ring(nu, 0.97));
}`;
