/**
 * What the bodywork mirrors. The road, kerbs, walls, trees, sky and other cars around
 * the car being watched are drawn into a small cube, a face or two per picture, and
 * the paint looks its reflections up in there.
 */
import * as THREE from "three";
import type { CarPose } from "./field";
import type { WorldUniforms } from "./shared";

/** layer of everything worth seeing in the paint */
export const SHINE = 1;

/** direction and upward side of each face, as WebGL expects them */
const FACES = [[1, 0, 0, 0, 1, 0], [-1, 0, 0, 0, 1, 0], [0, 1, 0, 0, 0, -1], [0, -1, 0, 0, 0, 1], [0, 0, 1, 0, 1, 0], [0, 0, -1, 0, 1, 0]];
/** how high above the road the cube is drawn from, and how far from it the reflections hold, metres */
const HEIGHT = 0.75, REACH = 14;

export class Shine {
  private target: THREE.WebGLCubeRenderTarget;
  private cams: THREE.PerspectiveCamera[];
  private next = 0;
  private still = 0;
  private last = new THREE.Vector3(1e9, 0, 0);

  /** `disc` hides the sun itself, whose highlight is worked out separately */
  constructor(private r: THREE.WebGLRenderer, private scene: THREE.Scene, private W: WorldUniforms, size: number, private faces: number, private disc: (on: boolean) => void) {
    this.target = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    this.cams = FACES.map(([x, y, z, a, b, c]) => {
      const cam = new THREE.PerspectiveCamera(-90, 1, 0.08, 6000);
      cam.up.set(a, b, c);
      cam.lookAt(x, y, z);
      cam.layers.set(SHINE);
      return cam;
    });
    W.uShineK.value.set(0, size, REACH, 0);
  }

  /** `fresh`: what the cube holds was seen from somewhere else entirely */
  update(car: CarPose | null, fresh: boolean) {
    const { W, r, scene } = this, K = W.uShineK.value;
    if (!car) { K.x = 0; return; }
    const at = P.copy(car.pos).addScaledVector(car.up, HEIGHT);
    fresh ||= K.x === 0 || at.distanceToSquared(this.last) > 40 * 40;
    // a parked car needs its surroundings only once
    this.still = fresh || at.distanceToSquared(this.last) > 1e-4 ? 0 : this.still + 1;
    this.last.copy(at);
    W.uShineNow.value.copy(at);
    W.uShineUp.value.set(car.up.x, car.up.y, car.up.z, HEIGHT);
    if (this.still > 12 && this.still % 30) return;

    const target = r.getRenderTarget(), auto = r.shadowMap.autoUpdate, clear = r.autoClear, tex = W.uShine.value, most = W.uMost.value;
    scene.updateMatrixWorld();
    scene.matrixWorldAutoUpdate = false;
    r.shadowMap.autoUpdate = false;
    r.autoClear = true;
    W.uShine.value = null; // a picture cannot be read while it is being painted
    W.uMost.value = 14;
    K.x = 0;
    this.disc(false);
    for (let n = fresh ? 6 : this.faces; n > 0; n--) {
      const f = this.next, cam = this.cams[f];
      this.next = (f + 1) % 6;
      cam.position.copy(at);
      cam.updateMatrixWorld();
      this.target.texture.generateMipmaps = n === 1;
      r.setRenderTarget(this.target, f);
      r.render(scene, cam);
      W.uShineAt.value[f].copy(at);
    }
    this.disc(true);
    W.uShine.value = tex ?? this.target.texture;
    W.uMost.value = most;
    K.x = 1;
    scene.matrixWorldAutoUpdate = true;
    r.shadowMap.autoUpdate = auto;
    r.autoClear = clear;
    r.setRenderTarget(target);
  }

  dispose() { this.target.dispose(); }
}
const P = new THREE.Vector3();

/** Reflections from the cube where it holds, from the general sky elsewhere. */
export const SHINE_PARS = /* glsl */ `
uniform samplerCube uShine; uniform vec3 uShineAt[6], uShineNow; uniform vec4 uShineUp, uShineK;
int faceOf(vec3 d){ vec3 a = abs(d); return a.x > max(a.y, a.z) ? (d.x > 0.0 ? 0 : 1) : a.y > a.z ? (d.y > 0.0 ? 2 : 3) : (d.z > 0.0 ? 4 : 5); }
vec3 surroundings(vec3 V, vec3 N, float rough){
  vec3 sky = getIBLRadiance(V, N, rough);
  float w = uShineK.x * smoothstep(uShineK.z, uShineK.z * 0.55, distance(vW, uShineNow)) * smoothstep(0.72, 0.5, rough);
  if (w < 0.004) return sky;
  vec3 r = inverseTransformDirection(normalize(mix(reflect(-V, N), N, rough * rough)), viewMatrix), p = vW - uShineNow;
  // the ray ends on the road, or on things some way off
  float b = dot(p, r), t = sqrt(max(b * b - dot(p, p) + 400.0, 1.0)) - b, down = -dot(r, uShineUp.xyz);
  if (down > 0.0) t = min(t, max(0.02, dot(p, uShineUp.xyz) + uShineUp.w) / down);
  // each face was drawn from where the car was at that moment
  vec3 hit = vW + r * t, d = hit - uShineNow; int k = faceOf(d); d = hit - uShineAt[k]; int j = faceOf(d); if (j != k) d = hit - uShineAt[j];
  return mix(sky, textureLod(uShine, d, clamp(log2(rough * rough * 1.4 * uShineK.y), 0.0, 6.0)).rgb, w);
}
`;
