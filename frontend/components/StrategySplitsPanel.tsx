"use client";

import type { StrategyForecast } from "@/lib/api";
import Panel from "./Panel";

const COMPOUND_COLORS: Record<string, string> = {
  SOFT: "#e10600",
  MEDIUM: "#f5d33c",
  HARD: "#e8e8e8",
};

/**
 * Strategy showcase: ranked tyre-split plans as proportional stint bars, with the
 * forecast weather the pricing used. Everything comes from the API.
 */
export default function StrategySplitsPanel({
  forecast,
  status,
}: {
  forecast: StrategyForecast | null;
  status: string | null;
}) {
  if (!forecast) {
    return (
      <Panel title="Optimal Tyre Splits">
        <p className="text-sm text-neutral-500">
          {status ?? "Pick a Grand Prix to price pit strategies."}
        </p>
      </Panel>
    );
  }

  const rainy = (forecast.rain_probability ?? 0) >= 0.3;

  return (
    <Panel title={`Optimal Tyre Splits — ${forecast.event_name} · ${forecast.total_laps} laps`}>
      {/* weather strip */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 mb-4 font-mono text-xs">
        <span className="text-neutral-400">
          TRACK{" "}
          <span className="text-neutral-100">
            {forecast.track_temp_c !== null ? `${forecast.track_temp_c}°C` : "?"}
          </span>
        </span>
        <span className="text-neutral-400">
          AIR{" "}
          <span className="text-neutral-100">
            {forecast.air_temp_c !== null ? `${forecast.air_temp_c}°C` : "?"}
          </span>
        </span>
        <span className={rainy ? "text-signal" : "text-neutral-400"}>
          RAIN{" "}
          <span className={rainy ? "text-signal" : "text-neutral-100"}>
            {forecast.rain_probability !== null
              ? `${Math.round(forecast.rain_probability * 100)}%`
              : "?"}
          </span>
        </span>
        <span className="text-neutral-600 text-[10px] uppercase tracking-[0.15em]">
          {forecast.weather_source}
        </span>
      </div>

      {/* ranked plans */}
      <div className="space-y-2.5">
        {forecast.plans.map((p, i) => (
          <div key={i} className="flex items-center gap-3">
            <span className={`font-display font-black italic text-lg w-5 ${i === 0 ? "text-signal" : "text-edge"}`}>
              {i + 1}
            </span>
            <div className="flex-1">
              <div className="flex h-6 w-full overflow-hidden">
                {p.stints.map((s, j) => (
                  <div
                    key={j}
                    className="flex items-center justify-center font-mono text-[10px] font-bold"
                    style={{
                      width: `${(s.laps / forecast.total_laps) * 100}%`,
                      backgroundColor: COMPOUND_COLORS[s.compound] ?? "#666",
                      color: s.compound === "SOFT" ? "#fff" : "#0a0a0f",
                      marginLeft: j > 0 ? 2 : 0,
                    }}
                    title={`${s.compound} ${s.laps} laps`}
                  >
                    {s.compound[0]}
                    {s.laps}
                  </div>
                ))}
              </div>
              <div className="font-mono text-[10px] text-neutral-600 mt-0.5">
                box lap {p.pit_laps.join(" & ")}
              </div>
            </div>
            <div className="w-28 text-right font-mono text-xs">
              <div className={i === 0 ? "text-lime" : "text-neutral-400"}>
                {i === 0 ? "BEST" : `+${p.expected_delta_s.toFixed(2)}s`}
              </div>
              <div className="text-neutral-600">p(best) {Math.round(p.p_best * 100)}%</div>
            </div>
          </div>
        ))}
      </div>

      <h3 className="font-mono text-xs uppercase tracking-widest text-neutral-500 mt-4 mb-2">
        Reasoning
      </h3>
      <ul className="space-y-1.5 mb-3">
        {forecast.reasoning.map((r, i) => (
          <li key={i} className="text-sm text-neutral-300 flex gap-2">
            <span className="text-cyan shrink-0">›</span> {r}
          </li>
        ))}
      </ul>
      <p className="font-mono text-[11px] text-neutral-600">
        Assumes: {forecast.assumptions.join(" · ")}
      </p>
    </Panel>
  );
}
