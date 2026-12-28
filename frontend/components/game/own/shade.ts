/**
 * How much of its surroundings every point of a car sees. The graphics card looks at the
 * car from all sides and each point notes from how many of them it was in view, so cockpits,
 * wheel arches and the underside are dark, as they are in life. Takes a fraction of a second.
 */
import * as THREE from "three";
import type { OwnModel, Piece } from "./read";
import { HOLD, SPIN } from "./rig";

const SIDES = 112, BATCH = SIDES / 4, MAP = 768;

export function shade(r: THREE.WebGLRenderer, model: OwnModel) {
  if (model.shaded) return;
  const { pieces } = model, n = pieces.reduce((a, p) => a + p.pos.length / 3, 0), pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), idx: Uint32Array[] = [];
  let at = 0;
  for (const p of pieces) { pos.set(p.pos, at * 3); nor.set(p.nor, at * 3); if (!p.paint.blend) idx.push(p.idx.map((i) => i + at)); at += p.pos.length / 3; }
  const all = new Uint32Array(idx.reduce((a, i) => a + i.length, 0));
  at = 0;
  for (const i of idx) { all.set(i, at); at += i.length; }

  const solid = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(pos, 3)).setIndex(new THREE.BufferAttribute(all, 1));
  const points = new THREE.BufferGeometry().setAttribute("position", solid.getAttribute("position")).setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  const wide = 1024, high = Math.ceil(n / wide), depth = new THREE.DepthTexture(MAP, MAP, THREE.UnsignedIntType);
  const view = new THREE.WebGLRenderTarget(MAP, MAP, { depthTexture: depth, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), sum = new THREE.WebGLRenderTarget(wide, high, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
  const blind = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false });
  const count = new THREE.ShaderMaterial({
    uniforms: { uDepth: { value: depth }, uSee: { value: new THREE.Matrix4() }, uFrom: { value: new THREE.Vector3() }, uSize: { value: new THREE.Vector2(wide, high) }, uPut: { value: new THREE.Vector4() } },
    vertexShader: /* glsl */ `
      uniform highp sampler2D uDepth; uniform mat4 uSee; uniform vec3 uFrom; uniform vec2 uSize; varying float vSeen;
      void main(){
        float c = dot(normalize(normal), uFrom); vSeen = 0.0;
        if (c > 0.0) {
          vec3 p = (uSee * vec4(position + normal * 0.006 + uFrom * 0.004, 1.0)).xyz * 0.5 + 0.5; float open = 0.0;
          for (int i = 0; i < 4; i++) open += step(p.z, textureLod(uDepth, p.xy + (vec2(i & 1, i >> 1) - 0.5) / ${MAP}.0, 0.0).r + 0.0002) * 0.25;
          // the ground lights a car from below, except where the car's own shadow lies
          float ground = 1.0;
          if (uFrom.y < -0.02) { vec2 h = position.xz + uFrom.xz * position.y / -uFrom.y; ground = 1.0 - 0.8 * smoothstep(3.0, 2.4, abs(h.x)) * smoothstep(1.25, 0.8, abs(h.y)); }
          vSeen = c * open * ground;
        }
        int id = gl_VertexID, w = int(uSize.x); gl_Position = vec4((vec2(id % w, id / w) + 0.5) / uSize * 2.0 - 1.0, 0.0, 1.0); gl_PointSize = 1.0;
      }`,
    fragmentShader: "uniform vec4 uPut; varying float vSeen; void main(){ gl_FragColor = uPut * vSeen; }",
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor, depthTest: false, depthWrite: false,
  });
  const car = new THREE.Scene(), dots = new THREE.Scene(), body = new THREE.Mesh(solid, blind), cloud = new THREE.Points(points, count), cam = new THREE.OrthographicCamera(-3.1, 3.1, 3.1, -3.1, 0.5, 9.5), flat = new THREE.Camera(), from = count.uniforms.uFrom.value as THREE.Vector3, mid = new THREE.Vector3(0, 0.55, 0);
  body.frustumCulled = cloud.frustumCulled = false;
  car.add(body);
  dots.add(cloud);
  const before = r.getRenderTarget(), auto = r.autoClear, colour = new THREE.Color(), alpha = r.getClearAlpha();
  r.getClearColor(colour);
  r.autoClear = false;
  r.setClearColor(0, 0);
  r.setRenderTarget(sum);
  r.clear();
  for (let i = 0; i < SIDES; i++) {
    // evenly spread directions, each quarter of them all round
    const y = 1 - (2 * (i + 0.5)) / SIDES, a = i * 2.399963, q = Math.sqrt(1 - y * y);
    from.set(Math.cos(a) * q, y, Math.sin(a) * q);
    cam.up.set(0, 1, 0);
    if (Math.abs(y) > 0.95) cam.up.set(1, 0, 0);
    cam.position.copy(mid).addScaledVector(from, 5);
    cam.lookAt(mid);
    cam.updateMatrixWorld();
    (count.uniforms.uSee.value as THREE.Matrix4).multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    (count.uniforms.uPut.value as THREE.Vector4).set(0, 0, 0, 0).setComponent(Math.floor(i / BATCH), 1 / BATCH);
    r.setRenderTarget(view);
    r.clear();
    r.render(car, cam);
    r.setRenderTarget(sum);
    r.render(dots, flat);
  }
  const half = new Uint16Array(wide * high * 4), h = THREE.DataUtils.fromHalfFloat;
  r.readRenderTargetPixels(sum, 0, 0, wide, high, half);
  r.setRenderTarget(before);
  r.autoClear = auto;
  r.setClearColor(colour, alpha);
  at = 0;
  for (const p of pieces) {
    const m = p.pos.length / 3, ao = (p.ao = new Uint8Array(m));
    // a quarter of all directions, weighed by their angle, would light a point in the open
    for (let i = 0; i < m; i++, at++) ao[i] = Math.round(255 * Math.min(1, (h(half[at * 4]) + h(half[at * 4 + 1]) + h(half[at * 4 + 2]) + h(half[at * 4 + 3]))));
    if (model.wheels && p.part >= SPIN && p.part < HOLD) even(p, model);
  }
  for (const x of [solid, points, view, sum, depth, blind, count]) x.dispose();
  model.shaded = true;
}

/** What turns is lit as the average over a turn. */
function even(p: Piece, model: OwnModel) {
  const w = model.wheels![p.part - SPIN], n = p.ao!.length, R = 28, Z = 14, sum = new Float32Array(R * Z), hits = new Uint32Array(R * Z), bin = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    const x = p.pos[i * 3] - w.at[0], y = p.pos[i * 3 + 1] - w.at[1], z = p.pos[i * 3 + 2] - w.at[2], a = x * w.axle[0] + y * w.axle[1] + z * w.axle[2], d = Math.hypot(x - a * w.axle[0], y - a * w.axle[1], z - a * w.axle[2]);
    const b = (bin[i] = Math.min(R - 1, Math.floor((d / w.r) * R)) * Z + Math.max(0, Math.min(Z - 1, Math.floor((a / 0.56 + 0.5) * Z))));
    sum[b] += p.ao![i];
    hits[b]++;
  }
  for (let i = 0; i < n; i++) p.ao![i] = sum[bin[i]] / hits[bin[i]];
}
