/**
 * The racing line painted on the road ahead, as a help: green where the car can stay
 * flat out, yellow where it is time to lift, red where it has to brake at this speed.
 * It is worked out from the car as it is now, with its tyres, fuel and the water on the road.
 */
import * as THREE from "three";
import type { CircuitModel } from "@/lib/replay/circuit";
import type { Entry } from "@/lib/game/session";
import type { Track } from "@/lib/game/track";

const ROWS = 84, STEP = 3, WIDE = 0.34;
export type GuideMode = "off" | "corners" | "full";

export class Guide {
  readonly mesh: THREE.Mesh;
  mode: GuideMode = "full";
  private pos = new Float32Array(ROWS * 6);
  private how = new Float32Array(ROWS * 6);
  private light = { value: 1 };

  constructor(private track: Track, private c: CircuitModel) {
    const g = new THREE.BufferGeometry(), idx: number[] = [];
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    /** need to slow 0..1, strength, metres along the lap with the side in the sign */
    g.setAttribute("aHow", new THREE.BufferAttribute(this.how, 3).setUsage(THREE.DynamicDrawUsage));
    for (let i = 0; i + 1 < ROWS; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, uniforms: { uLight: this.light },
      vertexShader: `attribute vec3 aHow; varying vec3 vH; varying float vSide; void main(){ vH = vec3(aHow.xy, abs(aHow.z)); vSide = sign(aHow.z); gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
      // chevrons, so it reads as direction and is never mistaken for something painted on the real road
      fragmentShader: `uniform float uLight; varying vec3 vH; varying float vSide;
        void main(){ float f = fract((vH.z - abs(vSide) * 0.9) / 3.0), w = fwidth((vH.z - abs(vSide) * 0.9) / 3.0) + 0.01;
          float mark = smoothstep(0.0, w, f) * smoothstep(0.55, 0.55 - w, f); mark = mix(mark, 0.5, clamp(w * 2.0 - 0.4, 0.0, 1.0));
          vec3 col = mix(vec3(0.03, 0.62, 0.16), vec3(0.95, 0.62, 0.02), smoothstep(0.05, 0.45, vH.x)); col = mix(col, vec3(0.9, 0.02, 0.015), smoothstep(0.5, 0.85, vH.x));
          gl_FragColor = vec4(col * uLight, mark * vH.y * smoothstep(1.0, 0.72, abs(vSide))); }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.name = "guide";
  }

  /** `light` is how bright white paint on the road is now. */
  update(e: Entry, light: number, show: boolean) {
    this.mesh.visible = show && this.mode !== "off" && !e.retired;
    if (!this.mesh.visible) return;
    this.light.value = light;
    const { track, c, pos, how } = this, car = e.car, L = track.line, p = c.centre, n = track.n, plan = e.ai.look(car, 0.95), v = car.speed, s0 = Math.floor((car.mid.s + 5) / STEP) * STEP, reach = Math.max(70, Math.min(ROWS * STEP - 12, v * 3.1));
    let before = 0;
    for (let i = 0; i < ROWS; i++) {
      const s = s0 + i * STEP, f = track.wrap(s) / track.step, a = Math.floor(f) % n, b = (a + 1) % n, u = f - Math.floor(f);
      const lat = L.lat[a] + (L.lat[b] - L.lat[a]) * u, tx = p.tx[a] + (p.tx[b] - p.tx[a]) * u, ty = p.ty[a] + (p.ty[b] - p.ty[a]) * u, x = p.x[a] + (p.x[b] - p.x[a]) * u, y = p.y[a] + (p.y[b] - p.y[a]) * u, z = p.z[a] + (p.z[b] - p.z[a]) * u + 0.045;
      const q = Math.min(plan.length - 1, ((s - car.mid.s) / track.step) / 2), j = Math.max(0, Math.floor(q)), top = plan[j];
      // how much too fast the car would be there if it just kept its speed
      const over = Math.max(0, Math.min(1, (v - top * 0.985) / Math.max(4, v * 0.14)));
      const far = s - car.mid.s, fade = Math.max(0, Math.min(1, (far - 4) / 7)) * Math.min(1, Math.max(0, (reach - far) / 30)), on = this.mode === "full" ? 1 : Math.min(1, over * 5);
      const need = Math.max(over, before * 0.86);
      before = over;
      for (let k = 0; k < 2; k++) {
        const side = k ? -1 : 1, l = lat + side * WIDE, o = (i * 2 + k) * 3;
        pos[o] = x - ty * l; pos[o + 1] = z; pos[o + 2] = -(y + tx * l);
        how[o] = need; how[o + 1] = 0.62 * fade * on; how[o + 2] = side * (s + 1);
      }
    }
    for (const k of ["position", "aHow"]) this.mesh.geometry.getAttribute(k).needsUpdate = true;
  }
}
