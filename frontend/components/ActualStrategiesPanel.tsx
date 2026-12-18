"use client";

import type { RaceStintsResponse } from "@/lib/api";
import Panel from "./Panel";

const COMPOUND_COLORS: Record<string, string> = {
  SOFT: "#e10600",
  MEDIUM: "#f5d33c",
  HARD: "#e8e8e8",
  INTERMEDIATE: "#2ee66a",
  WET: "#2e8fe6",
};

/**
 * The ground truth: what every driver actually did, winner at the top.
 * Click a row to select that driver everywhere else; the selected driver
 * gets a written stint-by-stint breakdown under the chart.
 */
export default function ActualStrategiesPanel({
  data,
  status,
  selected,
  onSelect,
}: {
  data: RaceStintsResponse | null;
  status: string | null;
  selected: string | null;
  onSelect: (code: string) => void;
}) {
  if (!data) {
    return (
      <Panel title="Race Strategies — As Raced">
        <p className="text-sm text-neutral-500">
          {status ?? "Available once the race has been run."}
        </p>
      </Panel>
    );
  }

  const sel = data.drivers.find((d) => d.driver_code === selected) ?? null;

  return (
    <Panel title={`Race Strategies — As Raced · ${data.event_name}`}>
      <div className="space-y-[3px]">
        {data.drivers.map((d) => (
          <button
            key={d.driver_code}
            onClick={() => onSelect(d.driver_code)}
            className={`flex items-center gap-2 w-full text-left group ${
              selected === d.driver_code ? "bg-edge/50" : "hover:bg-edge/25"
            }`}
          >
            <span className="font-mono text-[10px] text-neutral-600 w-5 text-right shrink-0">
              {d.position ?? "—"}
            </span>
            <span
              className="w-1 h-3.5 shrink-0"
              style={{ backgroundColor: d.team_color ?? "#666" }}
            />
            <span
              className={`font-mono text-xs w-9 shrink-0 ${
                selected === d.driver_code ? "text-neutral-100" : "text-neutral-400"
              }`}
            >
              {d.driver_code}
            </span>
            <span className="flex h-3.5 flex-1 min-w-0">
              {d.stints.map((s, i) => (
                <span
                  key={i}
                  className="h-full"
                  style={{
                    width: `${(s.laps / data.total_laps) * 100}%`,
                    backgroundColor: COMPOUND_COLORS[s.compound ?? ""] ?? "#555",
                    marginLeft: i > 0 ? 1.5 : 0,
                  }}
                  title={`${s.compound ?? "?"} L${s.from_lap}-${s.to_lap} (${s.laps})`}
                />
              ))}
              {d.laps_completed < data.total_laps && (
                <span className="font-mono text-[9px] text-signal pl-1.5 self-center shrink-0">
                  {d.status && !d.status.startsWith("+") && d.status !== "Finished"
                    ? "DNF"
                    : `+${data.total_laps - d.laps_completed}L`}
                </span>
              )}
            </span>
          </button>
        ))}
      </div>

      {/* legend */}
      <div className="flex gap-4 mt-3 font-mono text-[10px] text-neutral-500">
        {Object.entries(COMPOUND_COLORS)
          .filter(([c]) => data.drivers.some((d) => d.stints.some((s) => s.compound === c)))
          .map(([c, color]) => (
            <span key={c} className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5" style={{ backgroundColor: color }} /> {c}
            </span>
          ))}
      </div>

      {/* selected driver breakdown */}
      {sel && (
        <div className="border-t border-edge mt-3 pt-3 font-mono text-xs">
          <span className="text-neutral-100">{sel.driver_code}</span>
          <span className="text-neutral-600"> · {sel.team} · </span>
          <span className="text-neutral-400">
            {sel.stints.length - 1}-stop
            {sel.pit_laps.length ? ` (box L${sel.pit_laps.join(", L")})` : ""}
          </span>
          <div className="mt-1.5 text-neutral-300 flex flex-wrap items-center gap-y-1">
            {sel.stints.map((s, i) => (
              <span key={i} className="flex items-center">
                {i > 0 && <span className="text-neutral-600 px-2">→</span>}
                <span
                  className="w-2 h-2 mr-1.5"
                  style={{ backgroundColor: COMPOUND_COLORS[s.compound ?? ""] ?? "#555" }}
                />
                {s.compound ?? "?"} L{s.from_lap}–{s.to_lap}{" "}
                <span className="text-neutral-500 ml-1">({s.laps} laps)</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </Panel>
  );
}
