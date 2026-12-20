/**
 * Circuit lab data: types mirroring /api/telemetry/{year}/{round}/lab, the
 * fetcher, and the geometry the 3D scene and charts share.
 *
 * Frames: the API returns metres with x east, y north, z up. Three.js is
 * y-up, so a point (x, y, z) is drawn at (x, z, -y).
 */
import * as THREE from "three";

const API = process.env.NEXT_PUBLIC_API_URL ?? "";

export type SectorFlag = "session" | "personal" | null;

export interface LabSamples {
  t: number[];
  s: number[];
  lat: (number | null)[];
  x: (number | null)[];
  y: (number | null)[];
  z: (number | null)[] | null;
  speed: number[];
  throttle: number[];
  brake: number[];
  gear: number[];
  rpm: number[] | null;
  drs: number[] | null;
}

export interface LabDriver {
  code: string;
  name: string | null;
  team: string | null;
  team_color: string | null;
  best_lap_s: number;
  lap_number: number;
  sectors_s: (number | null)[];
  sector_flags: SectorFlag[];
  delta_to_fastest_s: number;
  max_speed_kmh: number;
  avg_speed_kmh: number;
  strengths?: string[];
  weaknesses?: { corner: string; delta_s: number; vs_driver: string; suggestion: string }[];
  samples: LabSamples;
}

export interface LabCorner {
  number: number;
  letter: string;
  s_m: number;
  direction: "L" | "R";
  angle_deg: number;
}

export interface LabCornerRow extends LabCorner {
  best: string | null;
  drivers: Record<
    string,
    {
      segment_s: number | null;
      brake_m: number | null;
      apex_kmh: number | null;
      full_throttle_m: number | null;
      apex_offset_m: number | null;
    }
  >;
}

export interface LabPayload {
  year: number;
  round: number;
  session: "Q" | "R";
  event_name: string;
  source: string;
  reference_driver: string;
  track: {
    length_m: number;
    points: [number, number, number][];
    has_elevation: boolean;
    rotation_deg: number | null;
    corners: LabCorner[];
    sector_ends_m: number[];
  };
  drivers_available: { code: string; name: string | null; team: string | null; team_color: string | null; best_lap_s: number }[];
  drivers: LabDriver[];
  delta_to_reference: Record<string, { s: number[]; delta: number[] }>;
  corners: LabCornerRow[];
  availability: { measured: string[]; modelled: string[]; limits: string[] };
}

export async function fetchLab(year: number, round: number, session: "Q" | "R", drivers: string[]): Promise<LabPayload> {
  const q = new URLSearchParams({ session });
  if (drivers.length) q.set("drivers", drivers.join(","));
  const path = `/api/telemetry/${year}/${round}/lab`;
  let res: Response | null = null;
  try {
    res = await fetch(`${API}${path}?${q}`, { signal: AbortSignal.timeout(120_000) });
  } catch {
    res = null;
  }
  if (res && res.ok) return res.json();
  // The bundled snapshot only stands in for the exact default view it was exported for.
  if ((!res || res.status >= 500) && drivers.length === 0) {
    const snap = await fetch(`/snapshot${path}-${session}.json`).catch(() => null);
    if (snap && snap.ok) return snap.json();
  }
  const body = res ? await res.json().catch(() => null) : null;
  throw new Error(body?.detail ?? (res ? `API error ${res.status}` : "API unreachable"));
}

// --- geometry -----------------------------------------------------------------

export const TRACK_HALF_WIDTH = 7; // m — modelled (real tracks are 12-15 m wide)

export function toThree(x: number, y: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(x, z, -y);
}

export interface TrackFrame {
  n: number;
  length: number;
  s: Float32Array;
  pos: THREE.Vector3[]; // centreline in three space
  left: THREE.Vector3[]; // unit vector pointing to the driver's left (horizontal)
  tangent: THREE.Vector3[];
  curvature: Float32Array; // signed, 1/m, + = left turn
}

export function buildFrame(points: [number, number, number][], length: number): TrackFrame {
  const n = points.length;
  const pos = points.map(([x, y, z]) => toThree(x, y, z));
  const s = new Float32Array(n);
  for (let i = 1; i < n; i++) s[i] = s[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  const tangent: THREE.Vector3[] = [];
  const left: THREE.Vector3[] = [];
  const heading: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = points[(i - 1 + n) % n];
    const b = points[(i + 1) % n];
    const tx = b[0] - a[0];
    const ty = b[1] - a[1];
    const len = Math.hypot(tx, ty) || 1;
    heading.push(Math.atan2(ty, tx));
    tangent.push(new THREE.Vector3(tx / len, 0, -ty / len));
    // left of travel in map coords is (-ty, tx)
    left.push(new THREE.Vector3(-ty / len, 0, -tx / len));
  }
  const curvature = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let d = heading[(i + 1) % n] - heading[(i - 1 + n) % n];
    d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    curvature[i] = d / (2 * (length / n));
  }
  // light smoothing of curvature so kerbs/run-off don't flicker
  const k = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let j = -6; j <= 6; j++) acc += curvature[(i + j + n) % n];
    k[i] = acc / 13;
  }
  return { n, length, s, pos, left, tangent, curvature: k };
}

/** Index of the centreline point nearest lap distance s. */
export function frameIndex(frame: TrackFrame, s: number): number {
  const L = frame.length;
  const u = ((s % L) + L) % L;
  return Math.min(frame.n - 1, Math.round((u / L) * frame.n)) % frame.n;
}

/** A point on the track surface at lap distance s and lateral offset lat (+ left). */
export function trackPoint(frame: TrackFrame, s: number, lat: number, lift = 0, out = new THREE.Vector3()) {
  const i = frameIndex(frame, s);
  return out.copy(frame.pos[i]).addScaledVector(frame.left[i], lat).setY(frame.pos[i].y + lift);
}

// --- per-driver playback ------------------------------------------------------

export interface Track3D {
  t: Float32Array;
  p: THREE.Vector3[];
  s: Float32Array;
}

/** Valid (non-glitched) samples of a lap as a time-indexed 3D path. */
export function driverPath(d: LabDriver, frame: TrackFrame): Track3D {
  const smp = d.samples;
  const t: number[] = [];
  const p: THREE.Vector3[] = [];
  const s: number[] = [];
  for (let i = 0; i < smp.t.length; i++) {
    const x = smp.x[i];
    const y = smp.y[i];
    if (x == null || y == null) continue;
    // Height from the smoothed centreline: the raw z channel is noisy (± a few m).
    const h = frame.pos[frameIndex(frame, smp.s[i])].y;
    t.push(smp.t[i]);
    p.push(toThree(x, y, 0).setY(h));
    s.push(smp.s[i]);
  }
  return { t: Float32Array.from(t), p, s: Float32Array.from(s) };
}

function lowerIndex(arr: Float32Array | number[], v: number): number {
  let lo = 0;
  let hi = arr.length - 1;
  if (v <= arr[0]) return 0;
  if (v >= arr[hi]) return hi - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= v) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Centripetal-ish Catmull-Rom position at time t (smooth between 4 Hz samples). */
export function positionAt(path: Track3D, t: number, out = new THREE.Vector3()): THREE.Vector3 {
  const n = path.t.length;
  if (n === 0) return out.set(0, 0, 0);
  if (t <= path.t[0]) return out.copy(path.p[0]);
  if (t >= path.t[n - 1]) return out.copy(path.p[n - 1]);
  const i = lowerIndex(path.t, t);
  const u = (t - path.t[i]) / Math.max(1e-6, path.t[i + 1] - path.t[i]);
  const p0 = path.p[Math.max(0, i - 1)];
  const p1 = path.p[i];
  const p2 = path.p[i + 1];
  const p3 = path.p[Math.min(n - 1, i + 2)];
  const u2 = u * u;
  const u3 = u2 * u;
  for (const axis of ["x", "y", "z"] as const) {
    out[axis] =
      0.5 *
      (2 * p1[axis] +
        (-p0[axis] + p2[axis]) * u +
        (2 * p0[axis] - 5 * p1[axis] + 4 * p2[axis] - p3[axis]) * u2 +
        (-p0[axis] + 3 * p1[axis] - 3 * p2[axis] + p3[axis]) * u3);
  }
  return out;
}

/** Linear interpolation of a sample channel at time t. */
export function channelAt(d: LabDriver, key: "speed" | "throttle" | "rpm" | "s", t: number): number | null {
  const arr = d.samples[key];
  if (!arr) return null;
  const ts = d.samples.t;
  const i = lowerIndex(ts, t);
  const a = arr[i];
  const b = arr[Math.min(i + 1, arr.length - 1)];
  if (a == null || b == null) return a ?? b ?? null;
  const u = Math.min(1, Math.max(0, (t - ts[i]) / Math.max(1e-6, ts[i + 1] - ts[i])));
  return a + (b - a) * u;
}

/** Step channel (gear, brake, drs) at time t. */
export function stepAt(d: LabDriver, key: "gear" | "brake" | "drs", t: number): number | null {
  const arr = d.samples[key];
  if (!arr) return null;
  const i = lowerIndex(d.samples.t, t);
  return arr[Math.min(arr.length - 1, t >= d.samples.t[i + 1] ? i + 1 : i)];
}

/** Time at which a driver reached lap distance s. */
export function timeAtDistance(d: LabDriver, s: number): number {
  const ss = d.samples.s;
  const i = lowerIndex(ss, s);
  const u = Math.min(1, Math.max(0, (s - ss[i]) / Math.max(1e-6, ss[i + 1] - ss[i])));
  return d.samples.t[i] + (d.samples.t[i + 1] - d.samples.t[i]) * u;
}

// --- formatting ------------------------------------------------------------------

export function fmtLap(s: number | null | undefined): string {
  if (s == null) return "—";
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return m ? `${m}:${r.toFixed(3).padStart(6, "0")}` : r.toFixed(3);
}

export function sectorColor(flag: SectorFlag): string {
  return flag === "session" ? "#b25bff" : flag === "personal" ? "#3ddc84" : "#f5c518";
}

export const FALLBACK_COLORS = ["#2ee6d6", "#ff8a00", "#b6f542", "#ff4fa3"];

export function driverColor(d: { team_color: string | null }, i: number, all: { team_color: string | null }[]): string {
  // Teammates share a colour; give the second one a distinct fallback so lines stay readable.
  const c = d.team_color;
  if (!c) return FALLBACK_COLORS[i % FALLBACK_COLORS.length];
  const firstWithSame = all.findIndex((o) => o.team_color === c);
  return firstWithSame === i ? c : FALLBACK_COLORS[i % FALLBACK_COLORS.length];
}
