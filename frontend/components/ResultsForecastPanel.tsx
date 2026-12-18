"use client";

import type { DriverResult, ResultsForecast } from "@/lib/api";
import Panel from "./Panel";

const pct = (p: number) => `${Math.round(p * 100)}%`;

/**
 * Race forecast showcase: full-field race outcome forecast with Monte Carlo
 * probabilities. Team colours come from the session results when the race
 * has happened; for future races the code column stays neutral.
 */
export default function ResultsForecastPanel({
  forecast,
  status,
  results,
}: {
  forecast: ResultsForecast | null;
  status: string | null;
  results: DriverResult[];
}) {
  if (!forecast) {
    return (
      <Panel title="Race Forecast">
        <p className="text-sm text-neutral-500">
          {status ?? "Pick a Grand Prix to forecast the finishing order."}
        </p>
      </Panel>
    );
  }

  const colorOf = (code: string) =>
    results.find((r) => r.driver_code === code)?.team_color ?? undefined;

  return (
    <Panel title={`Race Forecast — ${forecast.event_name} ${forecast.year}`}>
      <div className="flex flex-wrap items-center gap-3 mb-3 font-mono text-xs">
        <span className="text-cyan border border-cyan rounded px-2 py-0.5 uppercase tracking-widest text-[10px]">
          LambdaRank · {forecast.drivers.length}-car Monte Carlo
        </span>
        <span
          className={`border rounded px-2 py-0.5 text-[10px] uppercase tracking-widest ${
            forecast.grid_known ? "text-lime border-lime" : "text-neutral-400 border-neutral-500"
          }`}
        >
          {forecast.grid_known ? "grid known" : "pre-quali"}
        </span>
        <span className="text-neutral-400">
          Confidence <span className="text-neutral-100">{pct(forecast.confidence)}</span>
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full font-mono text-xs">
          <thead>
            <tr className="text-neutral-600 text-left">
              <th className="py-1 pr-2 font-normal">#</th>
              <th className="py-1 pr-2 font-normal">DRIVER</th>
              <th className="py-1 pr-2 font-normal">GRID</th>
              <th className="py-1 pr-2 font-normal text-right">EXP</th>
              <th className="py-1 pl-4 font-normal">WIN</th>
              <th className="py-1 pl-4 font-normal">PODIUM</th>
              <th className="py-1 pl-4 font-normal">POINTS</th>
              <th className="py-1 pl-4 font-normal">DNF</th>
            </tr>
          </thead>
          <tbody>
            {forecast.drivers.map((d, i) => (
              <tr key={d.driver_code} className="border-t border-edge/60" title={d.key_factors.join(" · ")}>
                <td className="py-1.5 pr-2 text-neutral-500">{i + 1}</td>
                <td className="py-1.5 pr-2">
                  <span
                    className="inline-block w-1 h-3 rounded-sm mr-2 align-middle"
                    style={{ backgroundColor: colorOf(d.driver_code) ?? "#3a3a4a" }}
                  />
                  <span className="text-neutral-100">{d.driver_code}</span>
                  <span className="text-neutral-600 ml-2 hidden sm:inline">{d.team}</span>
                </td>
                <td className="py-1.5 pr-2 text-neutral-400">{d.grid ? `P${d.grid}` : "—"}</td>
                <td className="py-1.5 pr-2 text-right text-neutral-200">{d.expected_finish.toFixed(1)}</td>
                {[d.p_win, d.p_podium, d.p_points].map((p, j) => (
                  <td key={j} className="py-1.5 pl-4 min-w-[70px]">
                    <div className="flex items-center gap-1.5">
                      <div className="h-1 bg-edge rounded w-9 shrink-0">
                        <div
                          className={`h-1 rounded ${j === 0 ? "bg-lime" : "bg-cyan"}`}
                          style={{ width: `${Math.max(p * 100, 2)}%` }}
                        />
                      </div>
                      <span className="text-neutral-300">{pct(p)}</span>
                    </div>
                  </td>
                ))}
                <td
                  className={`py-1.5 pl-4 ${
                    (d.p_dnf ?? 0) >= 0.15 ? "text-signal" : "text-neutral-600"
                  }`}
                >
                  {d.p_dnf !== null ? pct(d.p_dnf) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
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
        Assumes: {forecast.assumptions.join(" · ")} — hover a row for its key factors
      </p>
    </Panel>
  );
}
