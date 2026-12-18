"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { TelemetryComparison, TelemetrySample } from "@/lib/api";
import Panel from "./Panel";

const W = 460;
const H = 330;
const PAD = 26;

function fmtLapTime(s: number | null): string {
  if (s === null) return "—";
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(3).padStart(6, "0")}`;
}

/** Interpolated value at time t from samples sorted by t. */
function lerpAt(samples: TelemetrySample[], t: number, key: "x" | "y" | "distance_m"): number {
  if (t <= samples[0].t) return samples[0][key];
  const last = samples[samples.length - 1];
  if (t >= last.t) return last[key];
  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const f = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
  return a[key] + f * (b[key] - a[key]);
}

/** Time at which a lap reached a given distance — for the live gap readout. */
function timeAtDistance(samples: TelemetrySample[], d: number): number {
  if (d <= samples[0].distance_m) return samples[0].t;
  const last = samples[samples.length - 1];
  if (d >= last.distance_m) return last.t;
  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].distance_m <= d) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const f = b.distance_m === a.distance_m ? 0 : (d - a.distance_m) / (b.distance_m - a.distance_m);
  return a.t + f * (b.t - a.t);
}

const SPEEDS = [1, 2, 4, 8];

/**
 * Animated circuit map: the outline is the best lap's GPS trace; two dots
 * replay the selected lap vs the driver's best lap on real timing, both in
 * team colour (solid = selected, hollow = best/ghost).
 */
export default function TrackMap({
  data,
  loading,
}: {
  data: TelemetryComparison | null;
  loading: string | null;
}) {
  const [clock, setClock] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speedIdx, setSpeedIdx] = useState(2); // default 4×: a ~90s lap loops in ~22s
  const rafRef = useRef<number>(0);
  const lastTsRef = useRef<number | null>(null);

  const sel = data?.selected ?? null;
  const best = data?.best ?? null;
  const color = data?.team_color ?? "#2ee6d6";

  // Map raw track coordinates into the SVG viewport (y inverted for screen).
  const geo = useMemo(() => {
    if (!sel || sel.samples.length < 2) return null;
    const pts = [...(best?.samples ?? sel.samples)];
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const scale = Math.min((W - 2 * PAD) / (maxX - minX || 1), (H - 2 * PAD) / (maxY - minY || 1));
    const ox = (W - (maxX - minX) * scale) / 2;
    const oy = (H - (maxY - minY) * scale) / 2;
    const px = (x: number) => ox + (x - minX) * scale;
    const py = (y: number) => H - (oy + (y - minY) * scale);
    const path = pts.map((p, i) => `${i === 0 ? "M" : "L"}${px(p.x).toFixed(1)} ${py(p.y).toFixed(1)}`).join(" ") + " Z";
    return { px, py, path, start: pts[0] };
  }, [sel, best]);

  const selDur = sel?.lap_time_s ?? sel?.samples[sel.samples.length - 1]?.t ?? 0;
  const bestDur = best?.lap_time_s ?? best?.samples[best.samples.length - 1]?.t ?? 0;
  const duration = Math.max(selDur, bestDur, 1);

  // Drive the clock with requestAnimationFrame; loop with a 1s hold at the end.
  useEffect(() => {
    if (!playing || !data) return;
    const step = (ts: number) => {
      const dt = lastTsRef.current === null ? 0 : (ts - lastTsRef.current) / 1000;
      lastTsRef.current = ts;
      setClock((c) => (c > duration + 1 ? 0 : c + dt * SPEEDS[speedIdx]));
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafRef.current);
      lastTsRef.current = null;
    };
  }, [playing, speedIdx, duration, data]);

  // Restart the replay when a different lap arrives.
  useEffect(() => setClock(0), [data]);

  if (!data || !sel || !geo) {
    return (
      <Panel title="Track Map — Lap Replay">
        <p className="text-sm text-neutral-500">
          {loading ?? "Analyze a lap to replay it against the driver's best lap."}
        </p>
      </Panel>
    );
  }

  const tSel = Math.min(clock, selDur);
  const selX = geo.px(lerpAt(sel.samples, tSel, "x"));
  const selY = geo.py(lerpAt(sel.samples, tSel, "y"));

  let bestDot = null;
  let gap: number | null = null;
  if (best && best.samples.length > 1) {
    const tBest = Math.min(clock, bestDur);
    bestDot = {
      x: geo.px(lerpAt(best.samples, tBest, "x")),
      y: geo.py(lerpAt(best.samples, tBest, "y")),
    };
    // Gap = how much later the selected lap reached its current distance.
    const dSel = lerpAt(sel.samples, tSel, "distance_m");
    gap = tSel - timeAtDistance(best.samples, dSel);
  }

  return (
    <Panel title={`Track Map — ${data.event_name}, ${data.driver_code} lap replay`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-2 font-mono text-xs">
        <span className="flex items-center gap-1.5 text-neutral-300">
          <span className="w-3 h-3 rounded-full border border-white/60" style={{ backgroundColor: color }} />
          L{sel.lap_number} · {fmtLapTime(sel.lap_time_s)}
        </span>
        {best ? (
          <span className="flex items-center gap-1.5 text-neutral-400">
            <span className="w-3 h-3 rounded-full border-2" style={{ borderColor: color }} />
            BEST L{best.lap_number} · {fmtLapTime(best.lap_time_s)}
          </span>
        ) : (
          <span className="text-lime">★ this IS the best lap</span>
        )}
        {gap !== null && (
          <span className={gap > 0.05 ? "text-signal" : "text-lime"}>
            {gap >= 0 ? "+" : ""}
            {gap.toFixed(2)}s
          </span>
        )}
        <span className="ml-auto flex items-center gap-2">
          <span className="text-neutral-600">{Math.min(clock, duration).toFixed(1)}s</span>
          <button
            onClick={() => setSpeedIdx((i) => (i + 1) % SPEEDS.length)}
            className="border border-edge rounded px-1.5 py-0.5 text-neutral-300 hover:border-neutral-500"
          >
            {SPEEDS[speedIdx]}×
          </button>
          <button
            onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? "Pause replay" : "Play replay"}
            className="border border-edge rounded px-1.5 py-0.5 text-neutral-300 hover:border-neutral-500 w-8"
          >
            {playing ? "❚❚" : "▶"}
          </button>
        </span>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
        {/* circuit outline traced from the best lap's racing line */}
        <path d={geo.path} fill="none" stroke="#2a2a38" strokeWidth={7} strokeLinejoin="round" />
        <path d={geo.path} fill="none" stroke="#4a4a5a" strokeWidth={1.5} strokeLinejoin="round" />
        {/* start/finish */}
        <circle cx={geo.px(geo.start.x)} cy={geo.py(geo.start.y)} r={3.5} fill="#e8e8e8" />
        {/* ghost (best lap) — hollow team-coloured dot */}
        {bestDot && (
          <circle cx={bestDot.x} cy={bestDot.y} r={6.5} fill="#12121a" stroke={color} strokeWidth={2.5} opacity={0.9} />
        )}
        {/* selected lap — solid team-coloured dot */}
        <circle cx={selX} cy={selY} r={7} fill={color} stroke="#ffffff" strokeWidth={1.5} />
      </svg>
    </Panel>
  );
}
