"use client";

/** MODEL view: the forecast grading itself against every completed race. */
import { useEffect, useState } from "react";
import Panel from "@/components/Panel";
import { useDashboard } from "@/components/dashboard/DashboardContext";
import { api } from "@/lib/api";

interface ScorecardRound {
  round: number;
  event_name: string;
  predicted_winner: string;
  actual_winner: string;
  winner_hit: boolean;
  podium_overlap: number;
  spearman: number;
}

interface Scorecard {
  year: number;
  evaluation?: string;
  rounds: ScorecardRound[];
  summary: { winner_hit_rate: number | null; podium_overlap: number | null; spearman: number | null };
  model_info: {
    selected_model: string | null;
    train_samples: number | null;
    calibrated_sigma: number | null;
    reliability: Record<string, { observed_win_rate: number | null; n: number }> | null;
  };
}

export default function ModelPage() {
  const d = useDashboard();
  const [data, setData] = useState<Scorecard | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setStatus("Grading the model against every completed race… (~30s first time)");
    api
      .scorecard<Scorecard>(d.year)
      .then((s) => {
        setData(s);
        setStatus(null);
      })
      .catch((e) => setStatus(`Scorecard unavailable: ${e.message}`));
  }, [d.year]);

  if (!data) {
    return (
      <Panel title={`Model Scorecard — ${d.year}`}>
        <p className="text-sm text-neutral-500">{status}</p>
      </Panel>
    );
  }

  const s = data.summary;
  return (
    <div className="space-y-4">
      {/* headline numbers */}
      <div className="grid grid-cols-3 gap-px bg-edge">
        {[
          { v: s.winner_hit_rate, label: "winners called" },
          { v: s.podium_overlap, label: "podium overlap" },
          { v: s.spearman, label: "rank correlation", raw: true },
        ].map((t) => (
          <div key={t.label} className="bg-carbon p-5">
            <div className="font-display font-black text-3xl text-neutral-100 tabular-nums">
              {t.v === null ? "—" : t.raw ? t.v.toFixed(2) : `${Math.round(t.v * 100)}%`}
            </div>
            <div className="mt-1 font-mono text-[10px] uppercase tracking-[0.2em] text-neutral-500">
              {t.label}
            </div>
          </div>
        ))}
      </div>

      <Panel title={`Round by Round — pre-race forecast vs reality`}>
        <div className="overflow-x-auto">
          <table className="w-full font-mono text-xs">
            <thead>
              <tr className="text-neutral-600 text-left">
                <th className="py-1 pr-3 font-normal">RND</th>
                <th className="py-1 pr-3 font-normal">GRAND PRIX</th>
                <th className="py-1 pr-3 font-normal">PREDICTED</th>
                <th className="py-1 pr-3 font-normal">ACTUAL</th>
                <th className="py-1 pr-3 font-normal text-right">PODIUM</th>
                <th className="py-1 font-normal text-right">RANK ρ</th>
              </tr>
            </thead>
            <tbody>
              {data.rounds.map((r) => (
                <tr key={r.round} className="border-t border-edge/60">
                  <td className="py-1.5 pr-3 text-neutral-600">R{r.round}</td>
                  <td className="py-1.5 pr-3 text-neutral-300">{r.event_name}</td>
                  <td className={`py-1.5 pr-3 ${r.winner_hit ? "text-lime" : "text-neutral-400"}`}>
                    {r.predicted_winner} {r.winner_hit ? "✓" : ""}
                  </td>
                  <td className="py-1.5 pr-3 text-neutral-200">{r.actual_winner}</td>
                  <td className="py-1.5 pr-3 text-right text-neutral-400">
                    {Math.round(r.podium_overlap * 100)}%
                  </td>
                  <td className="py-1.5 text-right text-neutral-400">{r.spearman.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Calibration — does 25% mean 25%?">
        <div className="font-mono text-xs space-y-1.5">
          {data.model_info.reliability &&
            Object.entries(data.model_info.reliability).map(([bucket, r]) => (
              <div key={bucket} className="flex items-center gap-3">
                <span className="text-neutral-500 w-20">p(win) {bucket}</span>
                <span className="text-neutral-200">
                  observed {r.observed_win_rate === null ? "—" : `${Math.round(r.observed_win_rate * 100)}%`}
                </span>
                <span className="text-neutral-600">n={r.n}</span>
              </div>
            ))}
          <p className="text-neutral-600 pt-2">
            {data.model_info.selected_model} · {data.model_info.train_samples} training entries ·
            calibrated σ {data.model_info.calibrated_sigma}
          </p>
          {data.evaluation && <p className="text-neutral-600">{data.evaluation}</p>}
        </div>
      </Panel>
    </div>
  );
}
