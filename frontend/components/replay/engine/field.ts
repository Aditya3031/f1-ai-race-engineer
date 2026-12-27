/** Draws all cars from a handful of instanced meshes. */
import * as THREE from "three";
import { COMPOUND, liveryFor } from "@/lib/replay/livery";
import type { CarState, Motion } from "@/lib/replay/motion";
import { lapAt } from "@/lib/replay/timing";
import type { Manifest } from "@/lib/replay/types";
import { AXLE_F, AXLE_R, buildCar, FLAP, TRACK_F, TRACK_R, WHEEL_R, type CarGeometry } from "./car";
import { buildSafetyCar } from "./safetycar";
import type { Quality } from "./quality";
import { litePars, WORLD_PARS, type WorldUniforms } from "./shared";

/** Cars take the distant shadow map too, but not ground wetness or land cover. */
function carLight(s: { fragmentShader: string; vertexShader: string; uniforms: Record<string, THREE.IUniform> }, W: WorldUniforms) {
  Object.assign(s.uniforms, W);
  s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace(
    "#include <project_vertex>",
    "#include <project_vertex>\nvW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;",
  );
  s.fragmentShader = s.fragmentShader
    .replace("#include <common>", `#include <common>\n${litePars()}${WORLD_PARS}`)
    .replace(
      "#include <lights_fragment_begin>",
      THREE.ShaderChunk.lights_fragment_begin.replace(
        "getDirectionalLightInfo( directionalLight, directLight );",
        "getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= farShadow(vW + vec3(0.0, 0.4, 0.0)); floodLight(vW, directLight.color, directLight.direction);",
      ),
    )
    .replace("#include <fog_fragment>", "gl_FragColor.rgb = airHaze(gl_FragColor.rgb, vW);");
}

function bodyMaterial(W: WorldUniforms) {
  const m = new THREE.MeshPhysicalMaterial({ roughness: 0.4, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    carLight(s, W);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>
        attribute float aZone; attribute vec3 iA, iB, iC, iH; attribute vec4 iS;
        flat varying float vZone; varying vec3 vA, vB, vC, vH, vP; varying vec4 vS;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vZone = aZone; vA = iA; vB = iB; vC = iC; vH = iH; vS = iS; vP = position;`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
        flat varying float vZone; varying vec3 vA, vB, vC, vH, vP; varying vec4 vS; float zone, cc; vec3 glow;
        float edge(float v){ float w = fwidth(v) * 0.7 + 1e-5; return smoothstep(-w, w, v); }`)
      .replace("#include <color_fragment>", `
        zone = floor(vZone + 0.5); cc = 0.0; glow = vec3(0.0);
        if (vS.w > 0.5 && zone > 5.5 && zone < 7.5 && vP.y > 0.57) discard; // camera is inside this helmet
        vec3 pc = vec3(0.022);
        if (zone < 0.5) { // carbon: twill weave, only up close
          vec2 g = vec2(vP.x + vP.y * 0.6, vP.z + vP.y * 0.8) * 420.0; float lod = clamp(length(fwidth(g)) * 0.7, 0.0, 1.0);
          float tw = step(0.5, fract((floor(g.x) + floor(g.y)) * 0.25)); pc = vec3(mix(mix(0.016, 0.034, tw), 0.024, lod)); cc = 0.55; }
        else if (zone < 1.5) { pc = vA; cc = 1.0; }
        else if (zone < 2.5) { pc = vB; cc = 1.0; }
        else if (zone < 3.5) { pc = vC; cc = 1.0; }
        else if (zone < 4.5) { pc = vec3(0.012); }
        else if (zone < 5.5) { pc = vec3(0.55); }
        else if (zone < 6.5) { pc = mix(vH, vec3(0.85), step(0.79, vP.y)); cc = 1.0; }
        else if (zone < 7.5) { pc = vec3(0.012, 0.014, 0.02); cc = 1.0; }
        else if (zone < 8.5) { pc = vec3(0.12, 0.0, 0.0); glow = vec3(9.0, 0.12, 0.06) * vS.x; }
        else if (zone < 9.5) { pc = mix(vec3(0.012), vec3(0.75, 0.62, 0.03), vS.y); }
        else if (zone < 11.5) { pc = vec3(0.01); 
          float g = step(0.5, fract((vP.z + 0.05) * 62.0)) * step(0.591, vP.y); // shift lights
          float n = step(abs(vP.z), 0.012) * step(0.552, vP.y) * step(vP.y, 0.586);
          glow = vec3(0.03, 0.05, 0.06) + g * vec3(0.25, 1.4, 0.35) + n * vec3(1.1); }
        else {
          // livery bands, drawn from the position on the car so their edges stay clean
          float x = vP.x, y = vP.y, z = abs(vP.z), low = 0.0; pc = vA; cc = 1.0;
          if (zone < 12.5) {
            pc = mix(pc, vB, max(edge(x - 2.5), edge(0.36 - y - (1.9 - x) * 0.05) * edge(x - 0.4)));
            pc = mix(pc, vC, edge(0.052 + 0.03 * (2.5 - x) - z) * edge(x - 1.02) * edge(2.5 - x) * edge(y - 0.33));
            pc = mix(pc, vC, edge(0.012 - abs(y - 0.375 - (1.9 - x) * -0.05)) * edge(x - 0.4) * edge(2.5 - x));
            low = 0.17;
          } else if (zone < 13.5) {
            pc = mix(pc, vB, edge(0.52 - y - (x + 1.35) * 0.35) * edge(-0.7 - x));
            pc = mix(pc, vC, edge(0.014 - abs(0.545 - y - (x + 1.35) * 0.35)) * edge(-0.7 - x));
            pc = mix(pc, vC, edge(y - 0.885) * edge(-0.18 - x) * edge(x + 0.72));
            low = 0.26;
          } else if (zone < 14.5) {
            float sweep = 0.25 + (0.52 - x) * 0.10;
            pc = mix(pc, vB, edge(sweep - y));
            pc = mix(pc, vC, edge(0.011 - abs(y - sweep - 0.012)));
            low = 0.19 - max(0.0, -0.8 - x) * 0.09;
          } else low = 0.62;
          float cb = edge(low - y); pc = mix(pc, vec3(0.022), cb); cc = 1.0 - 0.45 * cb;
        }
        diffuseColor.rgb = pc;`)
      .replace("#include <roughnessmap_fragment>", `float roughnessFactor = zone < 0.5 ? 0.46 : zone < 3.5 ? mix(0.62, 0.36, vS.z) : zone < 4.5 ? 0.9 : zone < 5.5 ? 0.16 : zone < 6.5 ? 0.3 : zone < 11.5 ? 0.22 : mix(0.62, 0.36, vS.z);`)
      .replace("#include <metalnessmap_fragment>", `float metalnessFactor = zone > 4.5 && zone < 5.5 ? 1.0 : zone > 0.5 && zone < 3.5 ? 0.18 * vS.z : 0.0;`)
      .replace("#include <emissivemap_fragment>", `totalEmissiveRadiance += glow;`)
      .replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>
        material.clearcoat = cc * mix(0.55, 1.0, vS.z);`);
  };
  return m;
}

function wheelMaterial(W: WorldUniforms) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.85, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    carLight(s, W);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>
        attribute float aPart; attribute vec4 iTyre; varying float vPart; varying vec4 vT; varying vec2 vU; varying vec3 vL;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vPart = aPart; vT = iTyre; vU = uv; vL = position;`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
        varying float vPart; varying vec4 vT; varying vec2 vU; varying vec3 vL; float part;`)
      .replace("#include <color_fragment>", `
        part = floor(vPart + 0.5);
        float blur = clamp(vT.w, 0.0, 1.0);
        vec3 pc = vec3(0.018);
        float r = length(vL.xy);
        if (part < 0.5) {
          // tread: grooves on wet-weather tyres would need the compound; slicks are plain and dusty
          pc = mix(vec3(0.02), vec3(0.036), smoothstep(0.33, 0.36, r) * (0.5 + 0.5 * texture2D(uNoise, vec2(vU.x * 2.0, vL.z * 2.0)).g));
        } else if (part > 1.5 && part < 2.5) {
          float arc = smoothstep(0.30, 0.33, abs(fract(vU.x / 3.14159) - 0.5));
          pc = mix(vec3(0.02), vT.rgb, mix(1.0 - arc, 0.66, blur) * step(0.0, vL.z));
        } else if (part > 2.5) {
          float sp = abs(fract(vU.x / 6.28318 * 5.0) - 0.5) * 2.0;
          pc = mix(vec3(0.03), vec3(0.055), mix(smoothstep(0.7, 0.8, sp), 0.4, blur));
          if (r < 0.033) pc = vec3(0.5, 0.42, 0.1);
        } else pc = vec3(0.05);
        diffuseColor.rgb = pc;`)
      .replace("#include <roughnessmap_fragment>", `float roughnessFactor = part < 0.5 ? 0.82 : part < 1.5 ? 0.3 : part < 2.5 ? 0.7 : 0.38;`)
      .replace("#include <metalnessmap_fragment>", `float metalnessFactor = part > 0.5 && part < 1.5 ? 0.8 : 0.0;`);
  };
  return m;
}

function numberAtlas(m: Manifest) {
  const S = 128, el = document.createElement("canvas");
  el.width = S * 8;
  el.height = S * 4;
  const g = el.getContext("2d")!;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  m.drivers.forEach((d, i) => {
    const l = liveryFor(d.team, d.color, m.year);
    const x = (i % 8) * S + S / 2, y = Math.floor(i / 8) * S + S / 2;
    const c = new THREE.Color(l.primary);
    const dark = c.r * 0.3 + c.g * 0.59 + c.b * 0.11 < 0.35;
    g.font = "italic 800 84px 'Arial Narrow', Arial, sans-serif";
    g.strokeStyle = dark ? "#0008" : "#fff8";
    g.lineWidth = 8;
    g.strokeText(String(d.number), x, y + 4, S - 14);
    g.fillStyle = dark ? "#fff" : "#0b0c0e";
    g.fillText(String(d.number), x, y + 4, S - 14);
  });
  const t = new THREE.CanvasTexture(el);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

interface Lod { body: THREE.InstancedMesh; flap: THREE.InstancedMesh; wf: THREE.InstancedMesh; wr: THREE.InstancedMesh; num: THREE.InstancedMesh | null; n: number; attrs: Record<string, THREE.InstancedBufferAttribute> }

/** World transform of each car, shared with cameras, audio and effects. */
export interface CarPose { m: THREE.Matrix4; pos: THREE.Vector3; q: THREE.Quaternion; fwd: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3 }

export class Field {
  readonly group = new THREE.Group();
  readonly poses: CarPose[];
  private lods: Lod[] = [];
  private spin: Float32Array;
  private safety: THREE.Object3D;
  private safetyLights: THREE.MeshBasicMaterial;

  constructor(private manifest: Manifest, private motion: Motion, private q: Quality, W: WorldUniforms) {
    const N = manifest.drivers.length;
    this.paint = Field.paintFor(manifest);
    this.spin = new Float32Array(motion.cars.length);
    this.poses = motion.cars.map(() => ({ m: new THREE.Matrix4(), pos: new THREE.Vector3(), q: new THREE.Quaternion(), fwd: new THREE.Vector3(1, 0, 0), right: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0) }));
    const bm = bodyMaterial(W), wm = wheelMaterial(W);
    const nm = new THREE.MeshStandardMaterial({ map: numberAtlas(manifest), transparent: true, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    nm.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float iCell;").replace(
        "#include <uv_vertex>",
        "#include <uv_vertex>\nvMapUv = (uv + vec2(mod(iCell, 8.0), 3.0 - floor(iCell / 8.0))) / vec2(8.0, 4.0);",
      );
    };
    for (const detail of [0, 1] as const) this.lods.push(this.makeLod(buildCar(detail), N, bm, wm, detail === 0 ? nm : null));
    const sc = buildSafetyCar();
    this.safety = sc.group;
    this.safetyLights = sc.lights;
    this.group.add(this.safety);
  }

  private makeLod(g: CarGeometry, N: number, bm: THREE.Material, wm: THREE.Material, nm: THREE.Material | null): Lod {
    const ia = (n: number, size: number) => new THREE.InstancedBufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    const attrs = { iA: ia(N, 3), iB: ia(N, 3), iC: ia(N, 3), iH: ia(N, 3), iS: ia(N, 4), tf: ia(N * 2, 4), tr: ia(N * 2, 4), iCell: ia(N, 1) };
    for (const geo of [g.body, g.flap]) for (const k of ["iA", "iB", "iC", "iH", "iS"] as const) geo.setAttribute(k, attrs[k]);
    g.wheelF.setAttribute("iTyre", attrs.tf);
    g.wheelR.setAttribute("iTyre", attrs.tr);
    g.numbers.setAttribute("iCell", attrs.iCell);
    const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number, shadow = true) => {
      const m = new THREE.InstancedMesh(geo, mat, n);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.castShadow = shadow;
      m.receiveShadow = true;
      m.count = 0;
      this.group.add(m);
      return m;
    };
    return { body: mk(g.body, bm, N), flap: mk(g.flap, bm, N), wf: mk(g.wheelF, wm, N * 2), wr: mk(g.wheelR, wm, N * 2), num: nm ? mk(g.numbers, nm, N, false) : null, n: 0, attrs };
  }

  update(t: number, dtRace: number, cam: THREE.Vector3, wet: number, hideHelmetOf: number) {
    for (const l of this.lods) l.n = 0;
    const m = M1, w = M2, X = new THREE.Vector3();
    this.motion.cars.forEach((c, i) => {
      const pose = this.poses[i];
      if (!c.shown) return;
      place(c, pose);
      const v = Math.hypot(c.vx, c.vy);
      this.spin[i] = (this.spin[i] + (v * dtRace) / WHEEL_R) % (Math.PI * 2);
      if (!c.d) return;
      const near = pose.pos.distanceTo(cam) < this.q.carLod;
      const lod = this.lods[near ? 0 : 1], k = lod.n++;
      lod.body.setMatrixAt(k, pose.m);
      const open = c.drs ? 1 : 0;
      this.flapState[i] += (open - this.flapState[i]) * Math.min(1, Math.abs(dtRace) * 9 + (dtRace === 0 ? 1 : 0));
      m.makeRotationZ(0.62 * this.flapState[i]).setPosition(FLAP[0], FLAP[1], FLAP[2]).premultiply(pose.m);
      lod.flap.setMatrixAt(k, m);
      lod.num?.setMatrixAt(k, pose.m);
      const A = lod.attrs, P = this.paint[i];
      A.iA.setXYZ(k, P.a.r, P.a.g, P.a.b);
      A.iB.setXYZ(k, P.b.r, P.b.g, P.b.b);
      A.iC.setXYZ(k, P.c.r, P.c.g, P.c.b);
      A.iH.setXYZ(k, P.h.r, P.h.g, P.h.b);
      const rainLight = wet > 0.25 || c.inPit ? (Math.sin(t * 25) > 0 ? 1 : 0.05) : 0;
      A.iS.setXYZW(k, rainLight, P.second, P.gloss, i === hideHelmetOf ? 1 : 0);
      A.iCell.setX(k, i);
      // wheels ride on the road: they take the pose without body pitch and roll
      wheelBase(c, w);
      const lap = lapAt(c.d, t).lap;
      const stint = c.d.stints.find((s) => lap >= s.from && lap <= s.to) ?? c.d.stints[c.d.stints.length - 1];
      const col = CC[stint?.compound ?? ""] ?? CC.HARD;
      const blur = Math.min(1, Math.max(0, (v - 5) / 14));
      for (let j = 0; j < 4; j++) {
        const front = j < 2, side = j % 2 ? 1 : -1;
        X.set(front ? AXLE_F : AXLE_R, WHEEL_R, side * (front ? TRACK_F : TRACK_R));
        const steer = front ? c.steer : 0;
        m.makeRotationY(steer + (side < 0 ? Math.PI : 0));
        m.multiply(M3.makeRotationZ(side < 0 ? this.spin[i] : -this.spin[i]));
        m.setPosition(X).premultiply(w);
        (front ? lod.wf : lod.wr).setMatrixAt(k * 2 + (j % 2), m);
        (front ? A.tf : A.tr).setXYZW(k * 2 + (j % 2), col.r, col.g, col.b, blur);
      }
    });
    for (const l of this.lods) {
      l.body.count = l.flap.count = l.n;
      l.wf.count = l.wr.count = l.n * 2;
      if (l.num) l.num.count = l.n;
      for (const im of [l.body, l.flap, l.wf, l.wr, l.num]) if (im) { im.instanceMatrix.needsUpdate = true; im.visible = im.count > 0; }
      for (const a of Object.values(l.attrs)) a.needsUpdate = true;
    }
    const si = this.motion.cars.length - 1, sc = this.motion.cars[si];
    this.safety.visible = sc.shown;
    if (sc.shown) {
      this.safety.position.copy(this.poses[si].pos);
      this.safety.quaternion.copy(this.poses[si].q);
      const on = Math.sin(t * 14) > 0;
      this.safetyLights.color.setRGB(on ? 7 : 1.2, on ? 3 : 0.5, 0.05);
    }
  }

  private flapState = new Float32Array(32);
  private paint: { a: THREE.Color; b: THREE.Color; c: THREE.Color; h: THREE.Color; gloss: number; second: number }[];

  private static paintFor(manifest: Manifest) { return manifest.drivers.map((d, i, all) => {
    const l = liveryFor(d.team, d.color, manifest.year);
    const mate = all.findIndex((o) => o.team === d.team);
    const hue = ((d.number * 47) % 360) / 360;
    return { a: new THREE.Color(l.primary), b: new THREE.Color(l.secondary), c: new THREE.Color(l.accent), h: new THREE.Color().setHSL(hue, 0.75, 0.42), gloss: l.gloss, second: mate === i ? 0 : 1 };
  }); }
}

const CC = Object.fromEntries(Object.entries(COMPOUND).map(([k, v]) => [k, new THREE.Color(v)]));
const M1 = new THREE.Matrix4(), M2 = new THREE.Matrix4(), M3 = new THREE.Matrix4();
const E1 = new THREE.Euler(), ONE = new THREE.Vector3(1, 1, 1), Q1 = new THREE.Quaternion(), V1 = new THREE.Vector3();

/** Circuit frame to world: yaw about up, then the road's slope, then body attitude. */
export function place(c: CarState, out: CarPose) {
  out.pos.set(c.px, c.pz + c.heave, -c.py);
  out.q.setFromEuler(E1.set(c.roll, c.heading, c.grade + c.pitch, "YZX"));
  out.m.compose(out.pos, out.q, ONE);
  out.fwd.set(1, 0, 0).applyQuaternion(out.q);
  out.right.set(0, 0, 1).applyQuaternion(out.q);
  out.up.set(0, 1, 0).applyQuaternion(out.q);
}

function wheelBase(c: CarState, out: THREE.Matrix4) {
  Q1.setFromEuler(E1.set(0, c.heading, c.grade, "YZX"));
  out.compose(V1.set(c.px, c.pz, -c.py), Q1, ONE);
}
