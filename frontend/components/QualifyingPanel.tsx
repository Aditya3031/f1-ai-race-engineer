"use client";

import { useEffect, useState } from "react";
import { api, type DriverResult } from "@/lib/api";
import Panel from "./Panel";

interface QualiRow {
  position: number;
  driver_code: string;
  gap_to_pole_s: number | null;
}

/** Saturday's story: the grid with real gaps to pole, colored by team. */
export default function QualifyingPanel({
  year,
  round,
  results,
}: {
  year: number;
  round: number;
  results: DriverResult[];
}) {
  const [rows, setRows] = useState<QualiRow[] | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    setRows(null);
    setStatus("Loading qualifying…");
    api
      .qualifying(year, round)
      .then((r) => {
        setRows(r);
        setStatus(null);
      })
      .catch(() => setStatus("Qualifying not available yet."));
  }, [year, round]);

  const colorOf = (code: string) =>
    results.find((r) => r.driver_code === code)?.team_color ?? "#3a3a4a";

  if (!rows) {
    return (
      <Panel title="Qualifying">
        <p className="text-sm text-neutral-500">{status}</p>
      </Panel>
    );
  }

  const maxGap = Math.max(...rows.map((r) => r.gap_to_pole_s ?? 0), 0.5);

  return (
    <Panel title="Qualifying — Gaps to Pole">
      <div className="space-y-[3px] font-mono text-xs">
        {rows.map((r) => (
          <div key={r.driver_code} className="flex items-center gap-2">
            <span className="text-neutral-600 w-5 text-right">{r.position}</span>
            <span className="w-1 h-3" style={{ backgroundColor: colorOf(r.driver_code) }} />
            <span className="text-neutral-200 w-9">{r.driver_code}</span>
            <div className="flex-1 h-2 bg-edge/40 relative">
              <div
                className="h-2 bg-cyan/60 absolute left-0"
                style={{ width: `${((r.gap_to_pole_s ?? maxGap) / maxGap) * 100}%` }}
              />
            </div>
            <span className="text-neutral-400 w-16 text-right">
              {r.gap_to_pole_s === null ? "—" : r.position === 1 ? "POLE" : `+${r.gap_to_pole_s.toFixed(3)}`}
            </span>
          </div>
        ))}
      </div>
    </Panel>
  );
}
