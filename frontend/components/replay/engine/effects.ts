/**
 * Weather and contact effects. All of these are illustrative: they are triggered
 * by recorded data (wet track, rain flag, braking, speed) but nobody measured
 * the spray or sparks themselves.
 */
import * as THREE from "three";
import type { Motion } from "@/lib/replay/motion";
import { smoothstep } from "@/lib/replay/circuit";
import { AXLE_F, AXLE_R, TRACK_F, TRACK_R, WHEEL_R } from "./car";
import type { Field } from "./field";
import type { Quality } from "./quality";
import type { WorldUniforms } from "./shared";
import type { Sky } from "./sky";

/** Camera-facing soft particles, simulated in race time so pausing freezes them. */
class Puffs {
  readonly mesh: THREE.InstancedMesh;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array; // age, span, size, alpha
  private col: Float32Array;
  private attr: THREE.InstancedBufferAttribute;
  private cattr: THREE.InstancedBufferAttribute;
  private vattr: THREE.InstancedBufferAttribute;
  private next = 0;
  private grow: Float32Array;
  readonly light = { value: new THREE.Color(1, 1, 1) };

  constructor(private n: number, W: WorldUniforms, additive: boolean, streak: boolean) {
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n * 4);
    this.col = new Float32Array(n * 3);
    this.grow = new Float32Array(n);
    const g = new THREE.PlaneGeometry(1, 1);
    this.attr = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    this.cattr = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    this.vattr = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    g.setAttribute("iP", this.attr);
    g.setAttribute("iC", this.cattr);
    g.setAttribute("iV", this.vattr);
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, toneMapped: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uNoise: W.uNoise, uLight: this.light },
      vertexShader: `attribute vec4 iP, iC; attribute vec3 iV; varying vec2 vU; varying vec4 vC; varying float vSeed; varying float vFade;
        void main(){ vU = uv; vC = iC; vSeed = fract(iP.w * 17.3 + iC.a * 3.1);
          vec4 c = viewMatrix * vec4(iP.xyz, 1.0);
          ${streak
            ? "vec3 d = (viewMatrix * vec4(iV, 0.0)).xyz * 0.012; vec2 dir = d.xy; float l = max(length(dir), 0.0001); vec2 a = dir / l; c.xy += a * position.y * (l + iP.w) + vec2(-a.y, a.x) * position.x * iP.w;"
            : "c.xy += position.xy * iP.w;"}
          vFade = smoothstep(1.5, 9.0, -c.z);
          gl_Position = projectionMatrix * c; }`,
      fragmentShader: `varying vec2 vU; varying vec4 vC; varying float vSeed; varying float vFade; uniform sampler2D uNoise; uniform vec3 uLight;
        void main(){ vec2 p = vU * 2.0 - 1.0; float r = dot(p, p);
          ${streak ? "float a = (1.0 - abs(p.x)) * (1.0 - p.y * p.y);" : "float n = texture2D(uNoise, vU * 0.16 + vSeed).g; float a = smoothstep(1.0, 0.0, r + (n - 0.5) * 0.9);"}
          if (a <= 0.003) discard; gl_FragColor = vec4(vC.rgb * uLight, vC.a * a * vFade); }`,
    });
    this.mesh = new THREE.InstancedMesh(g, m, n);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.count = 0;
  }

  emit(p: THREE.Vector3, v: THREE.Vector3, span: number, size: number, grow: number, alpha: number, r: number, g: number, b: number) {
    const i = this.next;
    this.next = (i + 1) % this.n;
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.vel.set([v.x, v.y, v.z], i * 3);
    this.life.set([0, span, size, alpha], i * 4);
    this.col.set([r, g, b], i * 3);
    this.grow[i] = grow;
  }

  clear() { this.life.fill(0); }

  step(dt: number, drag: number, gravity: number) {
    let k = 0;
    const A = this.attr.array as Float32Array, C = this.cattr.array as Float32Array, V = this.vattr.array as Float32Array;
    const f = Math.exp(-drag * dt);
    for (let i = 0; i < this.n; i++) {
      const span = this.life[i * 4 + 1];
      if (!span) continue;
      const age = (this.life[i * 4] += dt);
      if (age >= span || dt < 0) { this.life[i * 4 + 1] = 0; continue; }
      for (let j = 0; j < 3; j++) {
        this.vel[i * 3 + j] *= f;
        this.pos[i * 3 + j] += this.vel[i * 3 + j] * dt;
        A[k * 4 + j] = this.pos[i * 3 + j];
        V[k * 3 + j] = this.vel[i * 3 + j];
        C[k * 4 + j] = this.col[i * 3 + j];
      }
      this.vel[i * 3 + 1] -= gravity * dt;
      const u = age / span;
      A[k * 4 + 3] = this.life[i * 4 + 2] + this.grow[i] * Math.sqrt(u);
      C[k * 4 + 3] = this.life[i * 4 + 3] * (1 - u) * (1 - u) * Math.min(1, u * 12);
      k++;
    }
    this.mesh.count = k;
    this.mesh.visible = k > 0;
    this.attr.needsUpdate = this.cattr.needsUpdate = this.vattr.needsUpdate = true;
  }
}

export class Effects {
  readonly group = new THREE.Group();
  private spray: Puffs;
  private sparks: Puffs;
  private rain: THREE.LineSegments;
  private rainU = { uT: { value: 0 }, uCam: { value: new THREE.Vector3() }, uA: { value: 0 }, uVel: { value: new THREE.Vector3() }, uL: { value: new THREE.Color() } };
  private blobs: THREE.InstancedMesh;
  private carry = new Float32Array(32);
  private seed = 1;

  constructor(private q: Quality, W: WorldUniforms) {
    this.spray = new Puffs(q.particles, W, false, false);
    this.sparks = new Puffs(Math.min(400, q.particles), W, true, true);
    this.group.add(this.spray.mesh, this.sparks.mesh);

    // soft contact shadow under each car, so it sits on the road in any light
    const g = new THREE.PlaneGeometry(6.2, 2.7).rotateX(-Math.PI / 2);
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      vertexShader: `varying vec2 vU; void main(){ vU = uv * 2.0 - 1.0; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec2 vU; void main(){ vec2 d = max(abs(vU) - vec2(0.56, 0.42), 0.0) / vec2(0.44, 0.58); float a = 1.0 - smoothstep(0.0, 1.0, length(d)); gl_FragColor = vec4(0.0, 0.0, 0.0, a * a * 0.72); }`,
    });
    this.blobs = new THREE.InstancedMesh(g, m, 24);
    this.blobs.frustumCulled = false;
    this.blobs.renderOrder = 1;
    this.group.add(this.blobs);

    const N = Math.round(q.particles * 1.6), p = new Float32Array(N * 6), e = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) {
      const x = this.rand(), y = this.rand(), z = this.rand();
      p.set([x, y, z, x, y, z], i * 6);
      e.set([0, 1], i * 2);
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute("position", new THREE.BufferAttribute(p, 3));
    rg.setAttribute("aEnd", new THREE.BufferAttribute(e, 1));
    this.rain = new THREE.LineSegments(rg, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: this.rainU,
      vertexShader: `attribute float aEnd; uniform float uT; uniform vec3 uCam, uVel; varying float vA;
        void main(){ vec3 box = vec3(26.0, 14.0, 26.0); vec3 fall = vec3(1.2, -9.0, 0.6);
          vec3 w = mod(position * box + fall * uT - uCam, box) - box * 0.5;
          vec3 rel = fall - uVel; w += uCam - rel * 0.018 * aEnd;
          vA = (1.0 - aEnd * 0.8) * smoothstep(13.0, 5.0, length(w - uCam)) * smoothstep(0.6, 2.0, length(w - uCam));
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }`,
      fragmentShader: `uniform float uA; uniform vec3 uL; varying float vA; void main(){ gl_FragColor = vec4(uL, vA * uA); }`,
    }));
    this.rain.frustumCulled = false;
    this.rain.renderOrder = 6;
    this.rain.visible = false;
    this.group.add(this.rain);
  }

  private rand() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647; }

  private lastCam = new THREE.Vector3();
  update(t: number, dtReal: number, dtRace: number, motion: Motion, field: Field, cam: THREE.Camera, w: { wet: number; rain: number }, sky: Sky) {
    const P = new THREE.Vector3(), V = new THREE.Vector3(), I = M;
    const jumped = dtRace <= 0 && dtRace !== 0 ? true : Math.abs(dtRace) > 2;
    if (jumped) { this.spray.clear(); this.sparks.clear(); }
    const amb = sky.night ? 0.5 : 0.35 + 0.75 * smoothstep(-2, 25, sky.elevation);
    this.spray.light.value.setRGB(amb, amb * 1.01, amb * 1.04);
    let blob = 0;
    motion.cars.forEach((c, i) => {
      if (!c.shown) return;
      const pose = field.poses[i];
      I.compose(P.copy(pose.pos).addScaledVector(pose.up, 0.03), pose.q, S1);
      this.blobs.setMatrixAt(blob++, I);
      if (dtRace <= 0 || dtRace > 0.5 || !c.d) return;
      const v = Math.hypot(c.vx, c.vy);
      const d = pose.pos.distanceTo(cam.position);
      if (d > 420) return;
      const share = d < 60 ? 1 : d < 160 ? 0.6 : 0.3;
      if (w.wet > 0.12 && v > 14) {
        const rate = w.wet * smoothstep(12, 70, v) * 95 * share * (this.q.particles / 2500);
        this.carry[i] += rate * dtRace;
        while (this.carry[i] > 1) {
          this.carry[i]--;
          const rear = this.rand() < 0.75, s = this.rand() < 0.5 ? 1 : -1;
          P.copy(pose.pos).addScaledVector(pose.fwd, (rear ? AXLE_R - 0.45 : AXLE_F - 0.4) - this.rand() * v * dtRace).addScaledVector(pose.right, s * (rear ? TRACK_R : TRACK_F) * (0.4 + this.rand() * 0.8));
          P.y += 0.15 + this.rand() * 0.45;
          V.copy(pose.fwd).multiplyScalar(v * (0.32 + this.rand() * 0.22));
          V.x += (this.rand() - 0.5) * 3;
          V.z += (this.rand() - 0.5) * 3;
          V.y = 1.6 + this.rand() * 2.6 * (v / 60);
          const g = 0.66 + this.rand() * 0.12;
          this.spray.emit(P, V, 0.8 + this.rand() * 1.1, 0.5, 2.6 + this.rand() * 2.4, 0.13 * w.wet + 0.03, g, g * 1.01, g * 1.03);
        }
      } else if (d < 160 && v > 70 && w.wet < 0.1) {
        // Titanium skids touch where the car is fastest and lowest.
        const compress = Math.max(0, -c.accel) * 0.02 + Math.abs(c.latAccel) * 0.012 + (Math.abs(c.grade) > 0.05 ? 0.5 : 0);
        const chance = smoothstep(74, 92, v) * compress * 26 * dtRace;
        if (this.rand() < chance) {
          const n = 3 + Math.floor(this.rand() * 9);
          for (let k = 0; k < n; k++) {
            P.copy(pose.pos).addScaledVector(pose.fwd, -1.3 - this.rand() * 0.6).addScaledVector(pose.right, (this.rand() - 0.5) * 0.7);
            P.y += 0.03;
            V.copy(pose.fwd).multiplyScalar(v * (0.55 + this.rand() * 0.3)).addScaledVector(pose.right, (this.rand() - 0.5) * 5);
            V.y = this.rand() * 3.4;
            this.sparks.emit(P, V, 0.12 + this.rand() * 0.35, 0.018, 0, 1, 9, 4.4 + this.rand() * 2, 1.2);
          }
        }
      }
    });
    this.blobs.count = blob;
    this.blobs.instanceMatrix.needsUpdate = true;
    const step = Math.max(0, Math.min(0.1, dtRace));
    this.spray.step(step, 1.5, 0.8);
    this.sparks.step(step, 1.1, 9.8);

    this.rain.visible = w.rain > 0.05;
    if (this.rain.visible) {
      const camV = V.copy(cam.position).sub(this.lastCam).divideScalar(Math.max(dtReal, 0.004));
      if (camV.length() > 110) camV.set(0, 0, 0);
      this.rainU.uVel.value.lerp(camV, 0.3);
      this.rainU.uT.value = t % 500;
      this.rainU.uCam.value.copy(cam.position);
      this.rainU.uA.value = 0.34 * w.rain;
      this.rainU.uL.value.setRGB(amb * 0.8, amb * 0.84, amb * 0.9);
    }
    this.lastCam.copy(cam.position);
    void WHEEL_R;
  }
}
const M = new THREE.Matrix4(), S1 = new THREE.Vector3(1, 1, 1);
