"use client";

import type { PacePrediction } from "@/lib/api";
import Panel from "./Panel";

/** Format 92.34 -> "1:32.340", matching the lap chart axis. */
function fmtLapTime(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(3).padStart(6, "0")}`;
}

/**
 * Pace showcase: the learned model's next-lap forecast next to what the
 * baseline linear rules would say. Like StrategyPanel, everything shown comes
 * straight from the API — no client-side computation.
 */
export default function PacePanel({ pace }: { pace: PacePrediction | null }) {
  if (!pace) {
    return (
      <Panel title="Pace Prediction">
        <p className="text-sm text-neutral-500">
          Analyze a lap to forecast the next one. Needs 3+ clean laps in the current stint.
        </p>
      </Panel>
    );
  }

  const isML = pace.engine.includes("regression");
  const delta = pace.predicted_delta_s;

  return (
    <Panel title={`Pace Prediction — ${pace.driver_code}, Lap ${pace.lap + 1} forecast`}>
      <div className="flex items-center gap-4 mb-4">
        <span className="font-mono text-2xl font-bold text-neutral-100">
          {fmtLapTime(pace.predicted_next_lap_s)}
        </span>
        <span
          className={`font-mono text-xs px-2 py-0.5 border rounded ${
            delta > 0.05 ? "text-signal border-signal" : "text-lime border-lime"
          }`}
        >
          {delta >= 0 ? "+" : ""}
          {delta.toFixed(3)}s vs stint baseline
        </span>
        <span
          className={`font-mono text-[10px] uppercase tracking-widest px-2 py-0.5 border rounded ${
            isML ? "text-cyan border-cyan" : "text-neutral-400 border-neutral-500"
          }`}
        >
          {isML ? "ML model" : "rules"}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-3 font-mono text-xs mb-4">
        <div>
          <div className="text-neutral-600">LAST LAP</div>
          <div className="text-neutral-200">{fmtLapTime(pace.last_lap_s)}</div>
        </div>
        <div>
          <div className="text-neutral-600">RULES SAY</div>
          <div className="text-neutral-200">
            {pace.rule_next_lap_s !== null ? fmtLapTime(pace.rule_next_lap_s) : "—"}
          </div>
        </div>
        <div>
          <div className="text-neutral-600">MODEL MAE</div>
          <div className="text-neutral-200">
            {pace.model_mae_s !== null ? `±${pace.model_mae_s.toFixed(3)}s` : "n/a"}
          </div>
        </div>
      </div>

      {/* Confidence bar */}
      <div className="flex items-center gap-2 mb-4">
        <div className="h-1 bg-edge rounded flex-1">
          <div
            className="h-1 bg-cyan rounded transition-all"
            style={{ width: `${pace.confidence * 100}%` }}
          />
        </div>
        <span className="font-mono text-xs text-neutral-400">
          {Math.round(pace.confidence * 100)}%
        </span>
      </div>

      <h3 className="font-mono text-xs uppercase tracking-widest text-neutral-500 mb-2">
        Reasoning
      </h3>
      <ul className="space-y-1.5 mb-3">
        {pace.reasoning.map((r, i) => (
          <li key={i} className="text-sm text-neutral-300 flex gap-2">
            <span className="text-cyan shrink-0">›</span> {r}
          </li>
        ))}
      </ul>

      <p className="font-mono text-[11px] text-neutral-600">
        Assumes: {pace.assumptions.join(" · ")}
      </p>
    </Panel>
  );
}
