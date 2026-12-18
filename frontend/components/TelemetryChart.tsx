"use client";

import { useMemo } from "react";
import {
  Area,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { TelemetryComparison } from "@/lib/api";
import Panel from "./Panel";

const AXIS_TICK = { fill: "#777", fontSize: 11, fontFamily: "monospace" } as const;
const TOOLTIP_STYLE = {
  backgroundColor: "#12121a",
  border: "1px solid #23232f",
  borderRadius: 6,
  fontFamily: "monospace",
  fontSize: 12,
} as const;

const fmtKm = (d: number) => `${(d / 1000).toFixed(1)}km`;

/**
 * Speed trace of the selected lap vs the driver's best lap (by distance), plus
 * throttle/brake for the selected lap. Selected lap wears the team colour,
 * the best lap is a neutral ghost — matching the track map's dot scheme.
 */
export default function TelemetryChart({ data }: { data: TelemetryComparison | null }) {
  // Two laps sample distance differently; merge into one distance-sorted array
  // and let recharts connect each series across the other's nulls.
  const speedRows = useMemo(() => {
    if (!data) return [];
    const rows: { d: number; sel?: number; best?: number }[] = data.selected.samples.map(
      (s) => ({ d: s.distance_m, sel: s.speed_kmh })
    );
    for (const s of data.best?.samples ?? []) rows.push({ d: s.distance_m, best: s.speed_kmh });
    return rows.sort((a, b) => a.d - b.d);
  }, [data]);

  const pedalRows = useMemo(
    () =>
      data?.selected.samples.map((s) => ({
        d: s.distance_m,
        throttle: s.throttle_pct,
        brake: s.brake ? 100 : 0,
      })) ?? [],
    [data]
  );

  if (!data) {
    return (
      <Panel title="Telemetry">
        <p className="text-sm text-neutral-500">
          Speed, throttle and brake traces appear here after analyzing a lap.
        </p>
      </Panel>
    );
  }

  const color = data.team_color ?? "#2ee6d6";

  return (
    <Panel
      title={`Telemetry — L${data.selected.lap_number}${
        data.best ? ` vs best (L${data.best.lap_number})` : " (best lap)"
      }`}
    >
      <ResponsiveContainer width="100%" height={180}>
        <ComposedChart data={speedRows} margin={{ top: 4, right: 8, bottom: 0, left: 8 }} syncId="tel">
          <XAxis dataKey="d" type="number" domain={[0, "dataMax"]} tickFormatter={fmtKm} stroke="#555" tick={AXIS_TICK} />
          <YAxis unit="" width={44} stroke="#555" tick={AXIS_TICK} domain={["dataMin - 10", "dataMax + 10"]} />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelFormatter={(d) => `${Math.round(d as number)}m`}
            formatter={(v, name) => [`${Math.round(v as number)} km/h`, name === "sel" ? `Lap ${data.selected.lap_number}` : "Best"]}
          />
          <Line dataKey="best" stroke="#6a6a7a" strokeWidth={1.3} strokeDasharray="5 3" dot={false} connectNulls isAnimationActive={false} />
          <Line dataKey="sel" stroke={color} strokeWidth={1.6} dot={false} connectNulls isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>

      <ResponsiveContainer width="100%" height={100}>
        <ComposedChart data={pedalRows} margin={{ top: 4, right: 8, bottom: 0, left: 8 }} syncId="tel">
          <XAxis dataKey="d" type="number" domain={[0, "dataMax"]} tickFormatter={fmtKm} stroke="#555" tick={AXIS_TICK} />
          <YAxis width={44} domain={[0, 100]} ticks={[0, 100]} stroke="#555" tick={AXIS_TICK} />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelFormatter={(d) => `${Math.round(d as number)}m`}
            formatter={(v, name) => [`${Math.round(v as number)}%`, name === "throttle" ? "Throttle" : "Brake"]}
          />
          <Area dataKey="brake" type="step" fill="#e10600" fillOpacity={0.35} stroke="none" isAnimationActive={false} />
          <Line dataKey="throttle" stroke="#a3e635" strokeWidth={1.3} dot={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>

      <div className="flex gap-4 mt-1 font-mono text-xs text-neutral-500">
        <span className="flex items-center gap-1.5">
          <span className="w-4 h-0.5" style={{ backgroundColor: color }} /> L{data.selected.lap_number}
        </span>
        {data.best && (
          <span className="flex items-center gap-1.5">
            <span className="w-4 h-0.5 bg-neutral-500 [background:repeating-linear-gradient(90deg,#6a6a7a_0_4px,transparent_4px_7px)]" /> best
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <span className="w-4 h-0.5 bg-lime" /> throttle
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-4 h-2 bg-signal/40" /> brake
        </span>
      </div>
    </Panel>
  );
}
