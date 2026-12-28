/**
 * The safety car: a coupe of no real make, modelled by scripts/car/blender/safety.py. In the replay
 * its position is recorded; its shape, colours, lamps and turning wheels are illustrative.
 */
import * as THREE from "three";
import { gunzip } from "@/lib/replay/codec";
import type { CarState } from "@/lib/replay/motion";
import { decodeParts, WHEEL_R } from "./car";
import { carLight } from "./carlook";
import type { CarPose } from "./field";
import { liteTier, type WorldUniforms } from "./shared";

export interface Coupe { body: THREE.BufferGeometry; wheel: THREE.BufferGeometry }

/** axles, and where the middle of a tyre stands */
const FRONT = 1.35, REAR = -1.35, OUT = 0.835, R = 0.345;

/** Colour, roughness, metal, clear coat, and the lamp it is: 1 ahead, 2 behind, 3 and 4 on the roof. In the order of safety.py. */
const LOOK: [r: number, g: number, b: number, rough: number, metal: number, coat: number, lamp: number][] = [
  [0.45, 0.47, 0.49, 0.32, 0.72, 1, 0], [0.90, 0.27, 0.005, 0.4, 0, 1, 0], [0.01, 0.01, 0.01, 0.5, 0, 0.6, 0], [0.75, 0.75, 0.75, 0.5, 0, 0, 0], // paint, stripe, letters, plate
  [0.011, 0.011, 0.012, 0.3, 0, 1, 0], [0.008, 0.010, 0.012, 0.05, 0, 1, 0], [0.012, 0.012, 0.013, 0.55, 0, 0.12, 0], [0.007, 0.007, 0.007, 0.85, 0, 0, 0], // roof, glass, trim, openings
  [0.34, 0.35, 0.37, 0.32, 1, 0, 0], [0.10, 0.10, 0.11, 0.3, 1, 0.3, 0], [0.016, 0.015, 0.015, 0.8, 0, 0, 0], // steel, wheels, rubber
  [0.9, 0.9, 0.85, 0.3, 0, 0, 1], [0.03, 0.035, 0.04, 0.08, 0.2, 1, 0], [0.45, 0.012, 0.01, 0.2, 0, 1, 2], [0.62, 0.20, 0.006, 0.2, 0, 1, 3], [0.62, 0.20, 0.006, 0.2, 0, 1, 4], // lamps
];

let file: Promise<ArrayBuffer> | null = null;

export async function loadCoupe(): Promise<Coupe> {
  file ??= fetch("/replay/car/safety.bin.gz").then(async (r) => {
    if (!r.ok) throw new Error(`The safety car is missing (${r.status})`);
    return gunzip(await r.arrayBuffer());
  });
  const { coupe: body, wheel } = decodeParts(await file.catch((e) => { file = null; throw e; }));
  for (const g of [body, wheel]) {
    const D = g.getAttribute("aD").array, n = D.length / 4, C = new Uint8Array(n * 4), F = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      const [r, gr, b, rough, metal, coat, lamp] = LOOK[D[i * 4]];
      C.set([Math.sqrt(r) * 255, Math.sqrt(gr) * 255, Math.sqrt(b) * 255, D[i * 4 + 1]], i * 4);
      F.set([rough * 255, metal * 255, coat * 255, lamp * 51], i * 4);
    }
    g.deleteAttribute("aD");
    g.setAttribute("aC", new THREE.BufferAttribute(C, 4, true));
    g.setAttribute("aF", new THREE.BufferAttribute(F, 4, true));
  }
  return { body, wheel };
}

export class SafetyCar {
  readonly group = new THREE.Group();
  /** the lamps on its roof: off before it comes in */
  flashing = true;
  private readonly lit = { value: new THREE.Vector4() };
  private readonly body: THREE.InstancedMesh;
  private readonly wheels: THREE.InstancedMesh;

  constructor(W: WorldUniforms, m: Coupe) {
    const look = material(W, this.lit), mk = (g: THREE.BufferGeometry, n: number) => {
      const o = new THREE.InstancedMesh(g, look, n);
      o.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      o.frustumCulled = false;
      o.castShadow = o.receiveShadow = true;
      o.renderOrder = -5;
      this.group.add(o);
      return o;
    };
    this.body = mk(m.body, 1);
    this.wheels = mk(m.wheel, 4);
    this.group.visible = false;
  }

  /** `road`: the car without the lean of its body; `spin`: how far the wheels of a racing car would have turned. */
  place(c: CarState, pose: CarPose, road: THREE.Matrix4, t: number, spin: number) {
    this.body.setMatrixAt(0, pose.m);
    this.body.instanceMatrix.needsUpdate = this.wheels.instanceMatrix.needsUpdate = true;
    const turned = (spin * WHEEL_R) / R, steer = Math.max(-0.42, Math.min(0.42, c.steer));
    for (let j = 0; j < 4; j++) {
      const side = j % 2 ? 1 : -1;
      A.makeRotationY((j < 2 ? steer : 0) + (side < 0 ? Math.PI : 0)).multiply(B.makeRotationZ(side < 0 ? turned : -turned));
      this.wheels.setMatrixAt(j, A.setPosition(j < 2 ? FRONT : REAR, R - 0.006, side * OUT).premultiply(road));
    }
    // two short flashes on one side, then two on the other
    const beat = (t * 1.7) % 1, on = (at: number) => { const b = (beat - at + 1) % 1; return this.flashing && (b < 0.09 || (b > 0.16 && b < 0.25)) ? 14 : 0.05; };
    this.lit.value.set(3.2, Number(c.brake) > 0.08 ? 5 : 1.1, on(0), on(0.5));
  }
}

function material(W: WorldUniforms, uLit: { value: THREE.Vector4 }) {
  const lite = liteTier(), m = lite ? new THREE.MeshStandardMaterial({ roughness: 0.4 }) : new THREE.MeshPhysicalMaterial({ roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.05 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uLit = uLit;
    carLight(s, W, lite);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 aC, aF; varying vec4 vC, vF;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvC = aC; vF = aF;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec4 vC, vF; uniform vec4 uLit;")
      .replace("#include <color_fragment>", /* glsl */ `
        zone = 0.0; bumpH = 0.0; selfAo = vC.a; px = 1e-3; pc = vC.rgb * vC.rgb;
        float film = uWet * 0.8, lamp = floor(vF.w * 5.0 + 0.5);
        rgh = vF.x; mtl = vF.y; cc = max(vF.z, film * 0.9); ccr = 0.045; pc *= 1.0 - 0.16 * film;
        glow = lamp < 0.5 ? vec3(0.0) : pc * (lamp < 1.5 ? uLit.x : lamp < 2.5 ? uLit.y : lamp < 3.5 ? uLit.z : uLit.w);
        diffuseColor.rgb = pc;`);
  };
  m.customProgramCacheKey = () => `coupe-${lite}`;
  return m;
}

const A = new THREE.Matrix4(), B = new THREE.Matrix4();
