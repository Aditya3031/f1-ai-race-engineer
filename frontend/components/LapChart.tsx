"use client";

import {
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  ReferenceDot,
} from "recharts";
import type { Lap } from "@/lib/api";
import Panel from "./Panel";

/** Format 92.34 -> "1:32.340" for axis/tooltip readability. */
function fmtLapTime(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(3).padStart(6, "0")}`;
}

const COMPOUND_COLORS: Record<string, string> = {
  SOFT: "#e10600",
  MEDIUM: "#f5d33c",
  HARD: "#e8e8e8",
  INTERMEDIATE: "#2ee66a",
  WET: "#2e8fe6",
};

/**
 * Lap time evolution with pit stops marked. In/out laps are excluded from the
 * line (they'd dwarf the real pace trend) but pit-in laps get a red dot.
 */
export default function LapChart({ laps, driver }: { laps: Lap[]; driver: string }) {
  const data = laps
    .filter((l) => l.lap_time_s !== null && !l.is_pit_out && !l.is_pit_in)
    .map((l) => ({ lap: l.lap_number, time: l.lap_time_s!, compound: l.compound }));

  const pitLaps = laps.filter((l) => l.is_pit_in && l.lap_time_s !== null);

  if (data.length === 0) {
    return (
      <Panel title={`Lap Times — ${driver}`}>
        <p className="text-sm text-neutral-500">No lap data.</p>
      </Panel>
    );
  }

  return (
    <Panel title={`Lap Times — ${driver}`}>
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
          <XAxis
            dataKey="lap"
            stroke="#555"
            tick={{ fill: "#777", fontSize: 11, fontFamily: "monospace" }}
          />
          <YAxis
            domain={["dataMin - 0.5", "dataMax + 0.5"]}
            tickFormatter={fmtLapTime}
            stroke="#555"
            tick={{ fill: "#777", fontSize: 11, fontFamily: "monospace" }}
            width={70}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: "#12121a",
              border: "1px solid #23232f",
              borderRadius: 6,
              fontFamily: "monospace",
              fontSize: 12,
            }}
            labelFormatter={(lap) => `Lap ${lap}`}
            formatter={(value, _name, item) => [
              `${fmtLapTime(value as number)} (${item?.payload?.compound ?? "?"})`,
              "Time",
            ]}
          />
          <Line
            type="monotone"
            dataKey="time"
            stroke="#2ee6d6"
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
          />
          {pitLaps.map((l) => (
            <ReferenceDot
              key={l.lap_number}
              x={l.lap_number}
              y={l.lap_time_s!}
              r={4}
              fill="#e10600"
              stroke="none"
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
      <div className="flex gap-4 mt-2 font-mono text-xs text-neutral-500">
        {Object.entries(COMPOUND_COLORS)
          .filter(([c]) => data.some((d) => d.compound === c))
          .map(([c, color]) => (
            <span key={c} className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: color }} />
              {c}
            </span>
          ))}
        <span className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-signal" /> PIT
        </span>
      </div>
    </Panel>
  );
}
