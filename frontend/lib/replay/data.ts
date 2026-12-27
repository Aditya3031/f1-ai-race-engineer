/** Loads a race and answers "where was car N at time t". */
import { decodeChunk, gunzip, FLAG_BRAKE, FLAG_DRS, FLAG_LOST, FLAG_MEASURED, type MotionChunk } from "./codec";
import type { CircuitFile, Manifest, RaceIndexEntry } from "./types";

const KEEP = 7; // chunks held in memory (~35 min)

async function getBytes(url: string): Promise<ArrayBuffer | null> {
  const res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.detail ?? `Could not load ${url} (${res.status})`);
  }
  return res.arrayBuffer();
}

async function getJson<T>(url: string): Promise<T | null> {
  const raw = await getBytes(url);
  if (!raw) return null;
  return JSON.parse(new TextDecoder().decode(await gunzip(raw))) as T;
}

export const fetchRaceIndex = () => fetch("/replay/races/index.json").then((r) => r.json() as Promise<RaceIndexEntry[]>);

export interface CarSample {
  ok: boolean;
  x: number;
  y: number;
  /** metres per second in the ground plane, from the path itself */
  vx: number;
  vy: number;
  speed: number; // km/h, car sensor
  throttle: number; // %
  rpm: number;
  gear: number;
  brake: boolean;
  drs: boolean;
  /** false where the position feed had a hole and the path is estimated */
  measured: boolean;
  /** the car's transmitter had failed, so its position is unknown */
  lost: boolean;
}

export const emptySample = (): CarSample => ({ ok: false, x: 0, y: 0, vx: 0, vy: 0, speed: 0, throttle: 0, rpm: 0, gear: 0, brake: false, drs: false, measured: false, lost: false });

export class ReplayData {
  private chunks = new Map<number, MotionChunk>();
  private loading = new Map<number, Promise<void>>();
  private used = new Map<number, number>();
  private tick = 0;
  failed: string | null = null;
  bytes = 0;

  private constructor(readonly manifest: Manifest, readonly circuit: CircuitFile, private readonly base: string) {}

  /** Races are built ahead of time (scripts/build_replay.py) and streamed as static files. */
  static async load(year: number, round: number, onStage: (s: string) => void): Promise<ReplayData> {
    onStage("Loading timing data");
    const base = `/replay/races/${year}-${round}`;
    const manifest = await getJson<Manifest>(`${base}/manifest.json.gz`);
    if (!manifest) throw new Error(`Round ${round} of ${year} has not been rebuilt in 3D yet.`);
    // A car disqualified during the race stops there; one disqualified afterwards still took the flag.
    const flag = manifest.status.find((s) => s[1] === "FINISHED")?.[0] ?? Infinity;
    for (const d of manifest.drivers) if (d.status === "DSQ" && (d.lap_start[d.lap_start.length - 1] ?? 0) < flag) d.status = "DNF";
    onStage("Loading the circuit");
    const circuit = await getJson<CircuitFile>(`/replay/circuits/${manifest.circuit}.json.gz`);
    if (!circuit) throw new Error(`${manifest.circuit_name} has not been built in 3D yet`);
    const data = new ReplayData(manifest, circuit, base);
    onStage("Loading car positions");
    await data.ensure(0);
    if (data.failed) throw new Error(data.failed);
    return data;
  }

  private indexAt(t: number) {
    const m = this.manifest;
    return Math.min(m.chunks - 1, Math.max(0, Math.floor((t - m.t_min) / m.chunk_s)));
  }

  /** Load the chunk holding t (awaitable) and queue the next one. */
  ensure(t: number): Promise<void> {
    const i = this.indexAt(t);
    const now = this.fetchChunk(i);
    const into = (t - this.manifest.t_min) / this.manifest.chunk_s - i;
    if (into > 0.3 && i + 1 < this.manifest.chunks) void this.fetchChunk(i + 1);
    return now;
  }

  has(t: number) {
    return this.chunks.has(this.indexAt(t));
  }

  /** Any loaded chunk (used to find braking zones). */
  anyChunk(): MotionChunk | undefined {
    return this.chunks.values().next().value;
  }

  private fetchChunk(i: number): Promise<void> {
    if (this.chunks.has(i)) return Promise.resolve();
    const busy = this.loading.get(i);
    if (busy) return busy;
    const url = `${this.base}/${i}.bin`;
    const job = getBytes(url)
      .then(async (raw) => {
        if (!raw) throw new Error("Position data missing for this part of the race");
        this.bytes += raw.byteLength;
        this.chunks.set(i, decodeChunk(await gunzip(raw)));
        this.used.set(i, ++this.tick);
        this.failed = null;
        while (this.chunks.size > KEEP) {
          const oldest = [...this.chunks.keys()].sort((a, b) => (this.used.get(a) ?? 0) - (this.used.get(b) ?? 0))[0];
          this.chunks.delete(oldest);
        }
      })
      .catch((e: Error) => {
        this.failed = e.message;
      })
      .finally(() => this.loading.delete(i));
    this.loading.set(i, job);
    return job;
  }

  /**
   * Car state at race time t. Position is a cubic Hermite through the 5 Hz
   * reconstructed path, so it has continuous velocity: that is what keeps
   * motion smooth at any frame rate or playback speed.
   */
  sample(car: number, t: number, out: CarSample): CarSample {
    out.ok = false;
    out.lost = false;
    const i = this.indexAt(t);
    const c = this.chunks.get(i);
    const m = c?.cars.get(car);
    if (!c || !m) return out;
    this.used.set(i, ++this.tick);
    const f = Math.min(c.n - 1.0001, Math.max(0, (t - c.t0) / c.dt));
    const k = Math.floor(f);
    const u = f - k;
    const a = Math.max(0, k - 1);
    const d = Math.min(c.n - 1, k + 2);
    const u2 = u * u;
    const u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
    const g00 = 6 * u2 - 6 * u, g10 = 3 * u2 - 4 * u + 1, g11 = 3 * u2 - 2 * u;
    const x0 = m.x[k], x1 = m.x[k + 1], y0 = m.y[k], y1 = m.y[k + 1];
    const mx0 = (x1 - m.x[a]) / (k + 1 - a), mx1 = (m.x[d] - x0) / (d - k);
    const my0 = (y1 - m.y[a]) / (k + 1 - a), my1 = (m.y[d] - y0) / (d - k);
    out.x = h00 * x0 + h10 * mx0 + h01 * x1 + h11 * mx1;
    out.y = h00 * y0 + h10 * my0 + h01 * y1 + h11 * my1;
    out.vx = (g00 * (x0 - x1) + g10 * mx0 + g11 * mx1) / c.dt;
    out.vy = (g00 * (y0 - y1) + g10 * my0 + g11 * my1) / c.dt;
    out.speed = m.speed[k] + (m.speed[k + 1] - m.speed[k]) * u;
    out.throttle = m.throttle[k] + (m.throttle[k + 1] - m.throttle[k]) * u;
    out.rpm = m.rpm[k] + (m.rpm[k + 1] - m.rpm[k]) * u;
    const flags = m.flags[u < 0.5 ? k : k + 1];
    out.gear = flags & 15;
    out.brake = (flags & FLAG_BRAKE) !== 0;
    out.drs = (flags & FLAG_DRS) !== 0;
    out.measured = (flags & FLAG_MEASURED) !== 0;
    out.lost = (flags & FLAG_LOST) !== 0;
    out.ok = !out.lost;
    return out;
  }

  carsAt(t: number): number[] {
    const c = this.chunks.get(this.indexAt(t));
    return c ? [...c.cars.keys()] : [];
  }
}
