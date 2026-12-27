/** Timing-screen state at a moment, read from the recorded feeds. */
import type { Gap, Manifest, ReplayDriver, TrackStatus } from "./types";

/** Last entry of a time-sorted series at or before t. */
export function lastAt<T extends { [0]: number }>(series: T[], t: number): T | null {
  let lo = -1, hi = series.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (series[mid][0] <= t) lo = mid;
    else hi = mid;
  }
  return lo >= 0 ? series[lo] : null;
}

export interface TowerRow {
  d: ReplayDriver;
  pos: number;
  lap: number;
  gap: Gap;
  interval: Gap;
  compound: string | null;
  tyreAge: number;
  stops: number;
  pit: boolean;
  out: boolean;
  finished: boolean;
  /** set by the player: the car's position signal has failed */
  lost?: boolean;
}

/** Lap a driver is on (1-based), and seconds into it. */
export function lapAt(d: ReplayDriver, t: number): { lap: number; into: number } {
  const L = d.lap_start;
  if (!L.length) return { lap: 0, into: 0 };
  let k = 0;
  while (k + 1 < L.length && L[k + 1] <= t) k++;
  return { lap: k + 1, into: t - L[k] };
}

export function pitAt(d: ReplayDriver, t: number) {
  return d.pits.find((p) => t >= p.t && t < p.t + (p.lane_s ?? 25)) ?? null;
}

/** When a retired car stopped being classified as running. */
export function retiredAt(d: ReplayDriver): number {
  if (d.status === "DNS") return -Infinity;
  const L = d.lap_start;
  if (d.status !== "DNF") return Infinity;
  return L.length ? L[L.length - 1] + 25 : 0;
}

export function finishAt(m: Manifest, d: ReplayDriver): number {
  const flag = m.status.find((s) => s[1] === "FINISHED");
  if (!flag || d.status === "DNF" || d.status === "DNS") return Infinity;
  return d.lap_start[d.lap_start.length - 1] ?? Infinity;
}

export function towerAt(m: Manifest, t: number): TowerRow[] {
  const rows = m.drivers.map((d): TowerRow => {
    const { lap } = lapAt(d, t);
    const p = lastAt(d.positions, t) ?? d.positions[0];
    const g = lastAt(d.gaps, t);
    const stint = d.stints.find((s) => lap >= s.from && lap <= s.to) ?? d.stints[d.stints.length - 1] ?? null;
    const fin = finishAt(m, d);
    return {
      d,
      pos: p ? p[1] : 99,
      lap,
      gap: g ? g[1] : null,
      interval: g ? g[2] : null,
      compound: stint?.compound ?? null,
      tyreAge: stint ? stint.age + lap - stint.from : 0,
      stops: d.pits.filter((s) => s.t <= t && (s.lane_s ?? 0) < 60).length,
      pit: !!pitAt(d, t),
      out: t > retiredAt(d),
      finished: t >= fin,
    };
  });
  return rows.sort((a, b) => Number(a.out) - Number(b.out) || a.pos - b.pos);
}

export function statusAt(m: Manifest, t: number): TrackStatus {
  return lastAt(m.status, t)?.[1] ?? "GRID";
}

export function leaderLap(m: Manifest, t: number): number {
  let lap = 1;
  for (const d of m.drivers) lap = Math.max(lap, lapAt(d, t).lap);
  return Math.min(lap, m.total_laps);
}

export function wetnessAt(m: Manifest, t: number): { wet: number; rain: number } {
  const w = m.wetness;
  let i = 0;
  while (i + 1 < w.length && w[i + 1][0] <= t) i++;
  const a = w[i], b = w[Math.min(i + 1, w.length - 1)];
  if (!a) return { wet: 0, rain: 0 };
  const u = b[0] > a[0] ? Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0]))) : 0;
  // Rain falling soaks the road even before the field changes tyres.
  return { wet: Math.max(a[1] + (b[1] - a[1]) * u, (a[2] + (b[2] - a[2]) * u) * 0.45), rain: a[2] + (b[2] - a[2]) * u };
}

/** Recorded track temperature and wind (m/s towards east and north), blended between the feed's one-minute rows. */
export function airAt(m: Manifest, t: number): { track: number; east: number; north: number } {
  const w = m.weather;
  if (!w.length) return { track: 25, east: 0, north: 0 };
  let i = 0;
  while (i + 1 < w.length && w[i + 1][0] <= t) i++;
  const a = w[i], b = w[Math.min(i + 1, w.length - 1)], u = b[0] > a[0] ? Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0]))) : 0;
  // the feed gives the direction the wind comes from
  const at = (r: typeof a, f: (x: number) => number) => -r[5] * f((r[6] * Math.PI) / 180);
  const mix = (x: number, y: number) => x + (y - x) * u;
  return { track: mix(a[2], b[2]), east: mix(at(a, Math.sin), at(b, Math.sin)), north: mix(at(a, Math.cos), at(b, Math.cos)) };
}

export function fmtTime(t: number): string {
  const s = Math.max(0, Math.floor(Math.abs(t)));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return `${t < 0 ? "-" : ""}${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s % 60).padStart(2, "0")}`;
}

export function fmtLap(s: number | null | undefined): string {
  if (s == null) return "";
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(3).padStart(6, "0")}`;
}

export function fmtGap(g: Gap): string {
  if (g == null) return "";
  if (typeof g === "string") return g.replace("+", "+").replace(/LAPS?/i, "L").trim();
  return `+${g.toFixed(3)}`;
}

/**
 * Cloud cover, estimated: sunshine heats tarmac well above the air, so the
 * recorded track-minus-air temperature says how much sun got through. (Weather
 * archives were checked and contradict the track sensors, e.g. Spa 2024.)
 */
export function cloudAt(m: Manifest, t: number, sunElevationDeg: number): number {
  const { rain, wet } = wetnessAt(m, t);
  const w = m.weather;
  if (rain > 0.4) return 0.97;
  if (!w.length || sunElevationDeg < 15) return Math.max(0.18, wet * 0.9);
  let sum = 0, n = 0;
  for (const row of w) if (Math.abs(row[0] - t) < 600) { sum += row[2] - row[1]; n++; }
  if (!n) return 0.4;
  const clear = 24 * Math.sin((sunElevationDeg * Math.PI) / 180);
  const share = Math.min(1, Math.max(0, sum / n / clear));
  return Math.min(0.97, Math.max(0.3 + (0.95 - 0.3) * Math.min(1, (1 - share) * 1.4), wet * 0.85, rain * 0.97));
}
