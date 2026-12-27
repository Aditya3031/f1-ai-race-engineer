/**
 * The car model: a generic 2022-25 Formula 1 chassis drawn by scripts/car (see
 * there for the design) and stored as one half. Loading mirrors it.
 *
 * Car space in metres: +x forward, +y up, +z right, origin on the ground midway
 * between the axles. Wheels are built around their own centre with +z facing out.
 */
import * as THREE from "three";
import { gunzip } from "@/lib/replay/codec";

export const AXLE_F = 1.8, AXLE_R = -1.8, WHEEL_R = 0.36, TRACK_F = 0.835, TRACK_R = 0.785;
/** rear edge of the DRS flap, about which it opens */
export const HINGE = new THREE.Vector3(-2.405, 0.925, 0);

export interface CarLevel { body: THREE.BufferGeometry; flap: THREE.BufferGeometry; wheelF: THREE.BufferGeometry; wheelR: THREE.BufferGeometry }

/** Format written by pack() in scripts/car/kernel.mjs. */
export function decodeParts(raw: ArrayBuffer): Record<string, THREE.BufferGeometry> {
  const all = new Uint8Array(raw), hl = new DataView(raw).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(all.subarray(4, 4 + hl))) as [string, number, number][];
  const out: Record<string, THREE.BufferGeometry> = {};
  let o = 4 + hl;
  const take = (n: number) => all.subarray(o, (o += n));
  for (const [name, n, ni] of head) {
    const half = name.startsWith("body") || name.startsWith("flap");
    const N = half ? n * 2 : n;
    const pos = new Float32Array(N * 3), nor = new Int8Array(N * 4), data = new Uint8Array(N * 4), idx = N > 65535 ? new Uint32Array(half ? ni * 2 : ni) : new Uint16Array(half ? ni * 2 : ni);
    const lo = take(n * 3), hi = take(n * 3);
    for (let k = 0; k < 3; k++) for (let i = 0, v = 0; i < n; i++) {
      const z = lo[k * n + i] | (hi[k * n + i] << 8);
      v += (z >> 1) ^ -(z & 1);
      pos[i * 3 + k] = v / 5000;
    }
    const [nx, ny, nz, zone, ao, kind, weight, mask] = Array.from({ length: 8 }, () => take(n));
    for (let i = 0; i < n; i++) {
      nor.set([nx[i], ny[i], nz[i], 0], i * 4);
      data.set([zone[i] + kind[i] * 32, ao[i], mask[i], weight[i]], i * 4);
    }
    const il = take(ni), ih = take(ni);
    for (let i = 0, top = 0; i < ni; i++) {
      const d = il[i] | (ih[i] << 8);
      idx[i] = top - d;
      if (!d) top++;
    }
    // the flap is stored about its hinge; everything else here is in car space
    if (name.startsWith("flap")) for (let i = 0; i < n; i++) { pos[i * 3] += HINGE.x; pos[i * 3 + 1] += HINGE.y; }
    if (half) {
      for (let i = 0; i < n; i++) {
        pos.set([pos[i * 3], pos[i * 3 + 1], -pos[i * 3 + 2]], (n + i) * 3);
        nor.set([nor[i * 4], nor[i * 4 + 1], -nor[i * 4 + 2], 0], (n + i) * 4);
        data.copyWithin((n + i) * 4, i * 4, i * 4 + 4);
      }
      for (let i = 0; i < ni; i += 3) idx.set([idx[i] + n, idx[i + 2] + n, idx[i + 1] + n], ni + i);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(nor, 4, true));
    // zone + 32 * rig, ambient shading, mask, rig weight
    g.setAttribute("aD", new THREE.BufferAttribute(data, 4));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    out[name] = g;
  }
  return out;
}

let file: Promise<ArrayBuffer> | null = null;

/** Three levels of detail, finest first. */
export async function loadCar(): Promise<CarLevel[]> {
  file ??= fetch("/replay/car/car.bin.gz").then(async (r) => {
    if (!r.ok) throw new Error(`The car model is missing (${r.status})`);
    return gunzip(await r.arrayBuffer());
  });
  const parts = decodeParts(await file.catch((e) => { file = null; throw e; }));
  return [0, 1, 2].map((l) => ({ body: parts[`body${l}`], flap: parts[`flap${l}`], wheelF: parts[`wheelF${l}`], wheelR: parts[`wheelR${l}`] }));
}
