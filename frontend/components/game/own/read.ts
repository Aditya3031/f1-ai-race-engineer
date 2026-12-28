/**
 * Opens a car file (.glb) in the browser and gets it ready to drive: turned the right
 * way round, brought to full size, sorted into bodywork and four wheels, one piece per
 * material. The shape and the pictures on it stay as the file has them; only pictures
 * larger than the graphics setting allows, and models of millions of triangles, are
 * made smaller. Nothing is sent anywhere.
 */
import * as THREE from "three";
import { BODY, fit, named, HELM, HOLD, SKIP, SPIN, toCar, toCarDir, type Fit, type Shape, type V3, type WheelFit } from "./rig";

/** What a piece is made of, as the file says. */
export interface Paint {
  name: string;
  map: THREE.Texture | null; bump: THREE.Texture | null; mr: THREE.Texture | null; light: THREE.Texture | null;
  tint: THREE.Color; alpha: number; rough: number; metal: number; coat: number; coatRough: number; shine: number; depth: number; glow: THREE.Color;
  /** see through below this; 0 for solid */
  cut: number; blend: boolean;
  /** tyre rubber: its coloured ring follows the compound fitted */
  rubber: boolean;
  /** the rain light at the back */
  lamp: boolean;
}
/** One material of one part. Points are in car space, wheels too. */
export interface Piece { paint: Paint; part: number; pos: Float32Array; nor: Float32Array; uv: Float32Array; idx: Uint32Array; ao: Uint8Array | null }
export interface OwnModel { pieces: Piece[]; wheels: WheelFit[] | null; helm: Fit["helm"]; cams: Fit["cams"]; size: V3; tris: number; was: number; credit: string; shaded: boolean }

/** more triangles than this are thinned out, for one car close to the camera */
const MOST = 620e3;

export async function readCar(file: Blob, most: { colour: number; other: number }, about = 0): Promise<OwnModel> {
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([import("three/examples/jsm/loaders/GLTFLoader.js"), import("three/examples/jsm/libs/meshopt_decoder.module.js")]);
  const data = await file.arrayBuffer(), head = new DataView(data);
  if (data.byteLength < 20 || head.getUint32(0, true) !== 0x46546c67) throw new Error("This is not a .glb file. In Blender: File, Export, glTF 2.0, format glTF Binary.");
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const g = await loader.parseAsync(data, "").catch((e: Error) => {
    if (/draco/i.test(e.message)) throw new Error("This file is packed with Draco compression, which the game cannot open. Export it again without compression.");
    if (/ktx/i.test(e.message)) throw new Error("The pictures in this file are in KTX2 format, which the game cannot open. Export it with PNG or JPEG pictures.");
    throw new Error(`This file cannot be read: ${e.message}`);
  });
  g.scene.updateMatrixWorld(true);

  // every mesh in the file's own space
  const shapes: (Shape & { nor: Float32Array; uv: Float32Array; mat: THREE.MeshStandardMaterial; of: string })[] = [], v = new THREE.Vector3(), nm = new THREE.Matrix3();
  g.scene.traverse((o) => {
    const m = o as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    if (!m.isMesh || !m.geometry.getAttribute("position")) return;
    const P = m.geometry.getAttribute("position"), I = m.geometry.index, n = P.count, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    if (!m.geometry.getAttribute("normal")) m.geometry.computeVertexNormals();
    const N = m.geometry.getAttribute("normal"), T = m.geometry.getAttribute("uv");
    nm.getNormalMatrix(m.matrixWorld);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(m.matrixWorld).toArray(pos, i * 3);
      v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize().toArray(nor, i * 3);
      if (T) { uv[i * 2] = T.getX(i); uv[i * 2 + 1] = T.getY(i); }
    }
    const idx = I ? Uint32Array.from(I.array) : Uint32Array.from({ length: n }, (_, i) => i);
    if (m.matrixWorld.determinant() < 0) for (let k = 0; k < idx.length; k += 3) { const t = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = t; }
    // the part this belongs to, where the file names it as our own cars do
    let of = "";
    for (let q: THREE.Object3D | null = o; q && !of; q = q.parent) of = /^(Wheel|Upright)_(Front|Rear)_[LR]|^Steering|^Body/.exec(q.name)?.[0] ?? "";
    if (idx.length >= 3) shapes.push({ of, pos, nor, uv, idx, mat: Array.isArray(m.material) ? (m.material as THREE.MeshStandardMaterial[])[0] : m.material });
    m.geometry.dispose();
  });
  const was = shapes.reduce((a, s) => a + s.idx.length / 3, 0);
  if (was < 500) throw new Error("There is no car in this file.");
  if (was > MOST) await thin(shapes, MOST / was);

  const f = named(shapes) ?? fit(shapes, about), pieces = sort(shapes, f, await paints(shapes.map((s) => s.mat), most));
  rubber(pieces, f);
  const extra = (g.asset as { extras?: { author?: string; license?: string } }).extras;
  return { pieces, wheels: f.wheels, helm: f.helm, cams: f.cams, size: f.size, tris: pieces.reduce((a, p) => a + p.idx.length / 3, 0), was, credit: extra?.author ? extra.author.replace(/\s*\(http[^)]*\)/, "").slice(0, 40) : "", shaded: false };
}

/** Fewer triangles, the same shape: small bends go first. */
async function thin(shapes: (Shape & { nor: Float32Array })[], share: number) {
  const { MeshoptSimplifier: S } = await import("meshoptimizer/simplifier");
  await S.ready;
  for (const s of shapes) {
    if (s.idx.length < 600) continue;
    const [idx] = S.simplifyWithAttributes(s.idx, s.pos, 3, s.nor, 3, [0.6, 0.6, 0.6], null, Math.floor((s.idx.length * share) / 3) * 3, 0.02);
    s.idx = idx;
  }
}

/** One piece for every part and material, with only the points it uses. */
function sort(shapes: { pos: Float32Array; nor: Float32Array; uv: Float32Array; idx: Uint32Array }[], f: Fit, look: Paint[]): Piece[] {
  const bins = new Map<string, { paint: Paint; part: number; from: [number, number][] }>();
  shapes.forEach((s, k) => {
    for (let t = 0; t < s.idx.length / 3; t++) {
      const is = f.part[k][t];
      if (is === SKIP) continue;
      const part = f.wheels || is === HELM ? is : BODY, key = `${part}/${look.indexOf(look[k])}`;
      let b = bins.get(key);
      if (!b) bins.set(key, (b = { paint: look[k], part, from: [] }));
      b.from.push([k, t]);
    }
  });
  return [...bins.values()].map(({ paint, part, from }) => {
    const idx = new Uint32Array(from.length * 3), pos: number[] = [], nor: number[] = [], uv: number[] = [], p: V3 = [0, 0, 0];
    let shape = -1, seen = new Map<number, number>();
    from.forEach(([k, t], i) => {
      if (k !== shape) { shape = k; seen = new Map(); }
      const s = shapes[k];
      for (let c = 0; c < 3; c++) {
        const j = s.idx[t * 3 + c];
        let to = seen.get(j);
        if (to === undefined) {
          seen.set(j, (to = pos.length / 3));
          toCar(f, s.pos[j * 3], s.pos[j * 3 + 1], s.pos[j * 3 + 2], p); pos.push(...p);
          toCarDir(f, s.nor[j * 3], s.nor[j * 3 + 1], s.nor[j * 3 + 2], p); nor.push(...p);
          uv.push(s.uv[j * 2], s.uv[j * 2 + 1]);
        }
        idx[i * 3 + c] = to;
      }
    });
    return { paint, part, pos: Float32Array.from(pos), nor: Float32Array.from(nor), uv: Float32Array.from(uv), idx, ao: null };
  });
}

/** The materials in the terms the game's own light works with, their pictures no larger than allowed. */
async function paints(mats: THREE.MeshStandardMaterial[], most: { colour: number; other: number }): Promise<Paint[]> {
  const done = new Map<THREE.Material, Paint>(), sizes = new Map<THREE.Source, Promise<THREE.Source>>();
  // the largest colour picture is the paintwork, which is looked at from closest by
  const colour = mats.filter((m) => m.map).map((m) => (m.map!.image as ImageBitmap).width), top = Math.max(0, ...colour);
  const fitted = async (t: THREE.Texture | null, limit: number) => {
    if (!t?.image) return null;
    const size = (s: THREE.Source) => {
      const im = s.data as ImageBitmap, k = limit / Math.max(im.width, im.height);
      if (k >= 1) return Promise.resolve(s);
      return createImageBitmap(im, { resizeWidth: Math.max(1, Math.round(im.width * k)), resizeHeight: Math.max(1, Math.round(im.height * k)), resizeQuality: "high", premultiplyAlpha: "none", colorSpaceConversion: "none" }).then((b) => new THREE.Source(b));
    };
    if (!sizes.has(t.source)) sizes.set(t.source, size(t.source));
    t.source = await sizes.get(t.source)!;
    t.anisotropy = 8;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.needsUpdate = true;
    return t;
  };
  for (const m of new Set(mats)) {
    const p = m as THREE.MeshPhysicalMaterial, big = m.map && (m.map.image as ImageBitmap).width === top ? most.colour : most.other;
    const [map, bump, mr, light] = await Promise.all([fitted(m.map, big), fitted(m.normalMap, most.other), fitted(m.roughnessMap ?? m.metalnessMap, most.other), fitted(m.emissiveMap, most.other)]);
    done.set(m, {
      name: m.name, map, bump, mr, light, tint: m.color.clone(), alpha: m.opacity, rough: m.roughness ?? 0.6, metal: m.metalness ?? 0, coat: p.clearcoat ?? 0, coatRough: p.clearcoatRoughness ?? 0.05, shine: p.specularIntensity ?? 1,
      depth: Math.abs(m.normalScale?.y ?? 1), glow: (m.emissive ?? new THREE.Color(0)).clone().multiplyScalar(m.emissiveIntensity ?? 1), cut: m.alphaTest ?? 0, blend: !!m.transparent, rubber: false, lamp: false,
    });
  }
  return mats.map((m) => done.get(m)!);
}

/** Rubber is what stands at the rim of a wheel; the rain light is a lamp at the very back. */
function rubber(pieces: Piece[], f: Fit) {
  if (f.wheels) for (const p of pieces) if (p.part >= SPIN && p.part < HOLD && !p.paint.blend) {
    const w = f.wheels[p.part - SPIN];
    let far = 0, near = 1e9;
    for (let i = 0; i < p.pos.length; i += 3) { const x = p.pos[i] - w.at[0], y = p.pos[i + 1] - w.at[1], z = p.pos[i + 2] - w.at[2], a = x * w.axle[0] + y * w.axle[1] + z * w.axle[2], d = Math.hypot(x - a * w.axle[0], y - a * w.axle[1], z - a * w.axle[2]); far = Math.max(far, d); near = Math.min(near, d); }
    if (far > w.r * 0.93 && near > w.r * 0.45) p.paint.rubber = true;
    // lettering on the sidewall goes with the rubber
    if (/^(Compound|Tyre white)$/.test(p.paint.name)) p.paint.rubber = true;
  }
  for (const p of pieces) if (/rear.?light|rain.?light|pack.?led|tail.?light|^red lens$/i.test(p.paint.name)) p.paint.lamp = true;
}
