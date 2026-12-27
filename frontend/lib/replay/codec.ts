/** Decoder for motion chunks (backend/app/services/replay/codec.py). */

export const FLAG_BRAKE = 16;
export const FLAG_DRS = 32;
export const FLAG_MEASURED = 64;
/** the car's transmitter stopped working; nobody knows where it is */
export const FLAG_LOST = 128;

export interface CarMotion {
  x: Float32Array;
  y: Float32Array;
  speed: Float32Array;
  throttle: Float32Array;
  rpm: Float32Array;
  flags: Uint8Array;
}

export interface MotionChunk {
  t0: number;
  dt: number;
  n: number;
  cars: Map<number, CarMotion>;
}

export async function gunzip(data: ArrayBuffer): Promise<ArrayBuffer> {
  const bytes = new Uint8Array(data);
  // A server may already have undone the gzip while transferring the file.
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return data;
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

export function decodeChunk(raw: ArrayBuffer): MotionChunk {
  const bytes = new Uint8Array(raw);
  const size = new DataView(raw).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + size))) as {
    format: number; t0: number; dt: number; n: number; cars: number[]; pos_step: number; rpm_step: number;
  };
  if (head.format !== 1) throw new Error(`Unknown replay format ${head.format}`);
  let p = 4 + size;
  const n = head.n;

  /** One stream: zigzag varints, `order` times differenced, times `scale`. */
  const read = (out: Float32Array | Uint8Array, order: 1 | 2, scale: number) => {
    let value = 0;
    let slope = 0;
    for (let i = 0; i < n; i++) {
      let z = 0;
      let mul = 1;
      for (;;) {
        const b = bytes[p++];
        z += (b & 0x7f) * mul;
        if (b < 0x80) break;
        mul *= 128;
      }
      const d = z % 2 ? -(z + 1) / 2 : z / 2;
      if (order === 2) {
        slope += d;
        value += slope;
      } else value += d;
      out[i] = value * scale;
    }
    return out;
  };

  const cars = new Map<number, CarMotion>();
  for (const number of head.cars) {
    cars.set(number, {
      x: read(new Float32Array(n), 2, head.pos_step) as Float32Array,
      y: read(new Float32Array(n), 2, head.pos_step) as Float32Array,
      speed: read(new Float32Array(n), 1, 1) as Float32Array,
      throttle: read(new Float32Array(n), 1, 1) as Float32Array,
      rpm: read(new Float32Array(n), 1, head.rpm_step) as Float32Array,
      flags: read(new Uint8Array(n), 1, 1) as Uint8Array,
    });
  }
  return { t0: head.t0, dt: head.dt, n, cars };
}
