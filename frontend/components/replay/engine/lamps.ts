/**
 * The floodlights as light sources. Every lamp reaches the ground through a map
 * worked out once; the eight that matter most where the camera is looking are
 * also handed to the shaders one by one, so paint and tarmac carry a separate
 * glint for each and every car throws several faint shadows that swing round as
 * it passes under them. Where the masts stand is modelled, not mapped.
 */
import * as THREE from "three";
import type { WorldUniforms } from "./shared";
import type { Lamp } from "./surfaces";

export const LAMPS = 8;

export interface LampHit { lamp: number; e: number }

export class Lamps {
  private dirs: THREE.Vector3[];
  private hits: LampHit[] = [];

  /** `gain` turns the falloff below into the units of the ground's flood map (1 = the usual level on the road). */
  constructor(readonly list: Lamp[], private gain: number, private W: WorldUniforms) {
    this.dirs = list.map((l) => l.aim.clone().sub(l.p).normalize());
  }

  /** The strongest lamps at a point, brightest first, with the light each gives there. */
  at(p: THREE.Vector3, n: number): LampHit[] {
    const out = this.hits;
    out.length = 0;
    this.list.forEach((l, i) => {
      const x = l.p.x - p.x, y = l.p.y - p.y, z = l.p.z - p.z, d2 = x * x + y * y + z * z;
      if (d2 > 200 * 200) return;
      const d = Math.sqrt(d2), a = this.dirs[i], beam = Math.max(0, -(x * a.x + y * a.y + z * a.z) / d);
      out.push({ lamp: i, e: ((beam ** 5 + 0.05) * this.gain) / d2 });
    });
    out.sort((a, b) => b.e - a.e);
    if (out.length > n) out.length = n;
    return out;
  }

  private sum = new THREE.Vector3();
  /** Fill the shaders' list for this spot and return the average direction light comes from. */
  update(focus: THREE.Vector3, power: number): THREE.Vector3 {
    const hits = this.at(focus, LAMPS + 1), cut = hits.length > LAMPS ? hits[LAMPS].e : 0;
    this.sum.set(0, 0, 0);
    for (let i = 0; i < LAMPS; i++) {
      const h = hits[i], u = this.W.uLamps.value[i], a = this.W.uLampDir.value[i];
      if (!h) { u.w = 0; continue; }
      const l = this.list[h.lamp], d = this.dirs[h.lamp];
      // the last of the eight fades out before another takes its place
      u.set(l.p.x, l.p.y, l.p.z, this.gain * power * Math.min(1, (h.e / Math.max(cut, 1e-6) - 1) * 2.5));
      a.set(d.x, d.y, d.z, 0);
      this.sum.addScaledVector(V.copy(l.p).sub(focus).normalize(), (h.e - cut) ** 2);
    }
    if (this.sum.lengthSq() < 1e-12) return this.sum.set(0.2, 0.95, 0.2).normalize();
    return this.sum.normalize();
  }
}
const V = new THREE.Vector3();

/** Shader side: adds each lamp's own highlight, and for bodywork (`full`) its share of the light too. */
export const lampLight = (full: boolean) => /* glsl */ `
#ifndef LITE
if (uFlood > 0.01) {
  for (int i = 0; i < ${LAMPS}; i++) {
    float w = uLamps[i].w; if (w <= 0.0) continue;
    vec3 L = uLamps[i].xyz - vW; float d2 = dot(L, L); L *= inversesqrt(d2);
    float b = max(0.0, -dot(L, uLampDir[i].xyz)), b2 = b * b;
    float e = (b2 * b2 * b + 0.05) * w / d2 * uFlood;
    vec3 l = (viewMatrix * vec4(L, 0.0)).xyz;
    float nl = saturate(dot(geometryNormal, l));
    ${full ? `
    float open = lampShade;
    reflectedLight.directDiffuse += 0.5 * e * nl * open * BRDF_Lambert(material.diffuseColor);
    reflectedLight.directSpecular += e * nl * open * BRDF_GGX(l, geometryViewDir, geometryNormal, material);
    #ifdef USE_CLEARCOAT
      // a bank of lamps a few metres wide, so its image in the lacquer is a small patch and not a point
      vec3 hv = normalize(l + geometryViewDir);
      float nh = saturate(dot(geometryClearcoatNormal, hv)), vh = saturate(dot(geometryViewDir, hv));
      float k = nh * nh * (0.0012 - 1.0) + 1.0, D = 0.0012 / (3.14159 * k * k);
      clearcoatSpecularDirect += min(e * saturate(dot(geometryClearcoatNormal, l)) * open * D * (0.04 + 0.96 * pow(1.0 - vh, 5.0)) * 0.25 / max(vh * vh, 0.1), 24.0);
    #endif` : `
    reflectedLight.directSpecular += e * nl * BRDF_GGX(l, geometryViewDir, geometryNormal, material);`}
  }
}
#endif`;
