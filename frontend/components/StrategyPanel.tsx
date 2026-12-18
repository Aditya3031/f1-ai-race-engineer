"use client";

import type { StrategyRecommendation, TyreAnalysis, UndercutAnalysis } from "@/lib/api";
import Panel from "./Panel";

const ACTION_STYLE: Record<string, string> = {
  PIT_NOW: "text-signal border-signal",
  UNDERCUT: "text-lime border-lime",
  OVERCUT: "text-cyan border-cyan",
  STAY_OUT: "text-neutral-300 border-neutral-500",
};

const VERDICT_STYLE: Record<string, string> = {
  UNDERCUT_WORKS: "text-lime",
  MARGINAL: "text-yellow-300",
  UNDERCUT_FAILS: "text-signal",
  NO_TARGET: "text-neutral-500",
};

/**
 * The explainable-AI showcase: recommendation + confidence + reasoning +
 * assumptions, exactly as the API returns them. Nothing is computed here.
 */
export default function StrategyPanel({
  strategy,
  tyres,
  undercut,
}: {
  strategy: StrategyRecommendation | null;
  tyres: TyreAnalysis | null;
  undercut: UndercutAnalysis | null;
}) {
  if (!strategy) {
    return (
      <Panel title="Pit Strategy">
        <p className="text-sm text-neutral-500">Select a driver and lap to get a recommendation.</p>
      </Panel>
    );
  }

  return (
    <Panel title={`Pit Strategy — ${strategy.driver_code}, Lap ${strategy.lap}`}>
      <div className="flex items-center gap-4 mb-4">
        <span
          className={`font-mono text-lg font-bold px-3 py-1 border rounded ${ACTION_STYLE[strategy.recommendation]}`}
        >
          {strategy.recommendation.replace("_", " ")}
        </span>
        <div className="font-mono text-xs text-neutral-400">
          <div>
            Confidence{" "}
            <span className="text-neutral-100">{Math.round(strategy.confidence * 100)}%</span>
          </div>
          {strategy.expected_gain_s !== null && (
            <div>
              Est. gain <span className="text-lime">+{strategy.expected_gain_s}s</span>
            </div>
          )}
        </div>
      </div>

      {/* Confidence bar */}
      <div className="h-1 bg-edge rounded mb-4">
        <div
          className="h-1 bg-cyan rounded transition-all"
          style={{ width: `${strategy.confidence * 100}%` }}
        />
      </div>

      <h3 className="font-mono text-xs uppercase tracking-widest text-neutral-500 mb-2">Reasoning</h3>
      <ul className="space-y-1.5 mb-4">
        {strategy.reasoning.map((r, i) => (
          <li key={i} className="text-sm text-neutral-300 flex gap-2">
            <span className="text-cyan shrink-0">›</span> {r}
          </li>
        ))}
      </ul>

      {tyres && (
        <div className="grid grid-cols-3 gap-3 font-mono text-xs border-t border-edge pt-3 mb-3">
          <div>
            <div className="text-neutral-600">TYRE</div>
            <div className="text-neutral-200">
              {tyres.compound ?? "?"} · {tyres.tyre_age_laps} laps
            </div>
          </div>
          <div>
            <div className="text-neutral-600">LIFE USED</div>
            <div className={tyres.life_used_pct > 85 ? "text-signal" : "text-neutral-200"}>
              {tyres.life_used_pct}%
            </div>
          </div>
          <div>
            <div className="text-neutral-600">DEG RATE</div>
            <div className="text-neutral-200">{tyres.degradation_s_per_lap} s/lap</div>
          </div>
        </div>
      )}

      {/* Learned check on the baseline rule: is the undercut actually priced in? */}
      {undercut && undercut.verdict !== "NO_TARGET" && (
        <div className="border-t border-edge pt-3 mb-3 font-mono text-xs space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-neutral-600 uppercase tracking-[0.2em] text-[10px]">
              Undercut check
            </span>
            <span className={`font-bold ${VERDICT_STYLE[undercut.verdict]}`}>
              {undercut.verdict.replace("_", " ")}
            </span>
            {undercut.ev_s !== null && (
              <span className="text-neutral-300">
                {undercut.ev_s >= 0 ? "+" : ""}
                {undercut.ev_s.toFixed(2)}s vs {undercut.rival_ahead}
              </span>
            )}
            {undercut.best_compound && (
              <span className="text-neutral-500">on fresh {undercut.best_compound}</span>
            )}
          </div>
          {undercut.reasoning.slice(0, 2).map((r, i) => (
            <p key={i} className="text-neutral-500">
              › {r}
            </p>
          ))}
        </div>
      )}

      <p className="font-mono text-[11px] text-neutral-600">
        Assumes: {strategy.assumptions.join(" · ")}
      </p>
    </Panel>
  );
}
