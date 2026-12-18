"use client";

import { useEffect, useState } from "react";
import { api, type ChampionshipForecast } from "@/lib/api";
import Panel from "./Panel";

const pct = (p: number) => (p < 0.005 ? "<1%" : `${Math.round(p * 100)}%`);

/**
 * Season-end title odds from thousands of simulated remaining rounds —
 * the same noise model as the per-race forecast, so the stories agree.
 */
export default function ChampionshipPanel({ year }: { year: number }) {
  const [data, setData] = useState<ChampionshipForecast | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setStatus("Simulating the rest of the season… (first run forecasts every remaining round, ~1 min)");
    api
      .championship(year)
      .then((c) => {
        setData(c);
        setStatus(null);
      })
      .catch((e) => setStatus(`Championship projection unavailable: ${e.message}`));
  }, [year]);

  if (!data) {
    return (
      <Panel title={`Championship Projection — ${year}`}>
        <p className="text-sm text-neutral-500">{status}</p>
      </Panel>
    );
  }

  return (
    <Panel
      title={`Championship Projection — ${year} · after round ${data.rounds_completed}, ${data.rounds_remaining} to go`}
    >
      <div className="grid md:grid-cols-[1fr_240px] gap-6">
        <div>
          <h3 className="font-mono text-[10px] uppercase tracking-[0.3em] text-neutral-500 mb-2">
            Drivers
          </h3>
          <table className="w-full font-mono text-xs">
            <thead>
              <tr className="text-neutral-600 text-left">
                <th className="py-1 pr-2 font-normal">#</th>
                <th className="py-1 pr-2 font-normal">DRIVER</th>
                <th className="py-1 pr-2 font-normal text-right">PTS</th>
                <th className="py-1 pr-2 font-normal text-right">EXP</th>
                <th className="py-1 pl-3 font-normal">WDC</th>
              </tr>
            </thead>
            <tbody>
              {data.drivers.slice(0, 8).map((d, i) => (
                <tr key={d.driver_code} className="border-t border-edge/60">
                  <td className="py-1 pr-2 text-neutral-600">{i + 1}</td>
                  <td className="py-1 pr-2">
                    <span className="text-neutral-100">{d.driver_code}</span>
                    <span className="text-neutral-600 ml-2 hidden sm:inline">{d.team}</span>
                  </td>
                  <td className="py-1 pr-2 text-right text-neutral-400">{d.current_points}</td>
                  <td className="py-1 pr-2 text-right text-neutral-200">{d.expected_points}</td>
                  <td className="py-1 pl-3 min-w-[90px]">
                    <div className="flex items-center gap-1.5">
                      <div className="h-1 bg-edge rounded w-12 shrink-0">
                        <div
                          className={`h-1 rounded ${i === 0 ? "bg-lime" : "bg-cyan"}`}
                          style={{ width: `${Math.max(d.p_title * 100, 2)}%` }}
                        />
                      </div>
                      <span className="text-neutral-300">{pct(d.p_title)}</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <h3 className="font-mono text-[10px] uppercase tracking-[0.3em] text-neutral-500 mb-2">
            Constructors
          </h3>
          <div className="space-y-1.5 font-mono text-xs">
            {data.teams.slice(0, 6).map((t) => (
              <div key={t.team} className="flex items-center gap-2">
                <span className="text-neutral-300 truncate flex-1">{t.team}</span>
                <span className="text-neutral-600">{t.current_points}</span>
                <span className="text-neutral-200 w-12 text-right">{pct(t.p_title)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <p className="font-mono text-[11px] text-neutral-600 mt-4">
        Assumes: {data.assumptions.join(" · ")}
      </p>
    </Panel>
  );
}
