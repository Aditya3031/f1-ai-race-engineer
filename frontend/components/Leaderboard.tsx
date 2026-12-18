"use client";

import type { DriverResult } from "@/lib/api";
import Panel from "./Panel";

/**
 * Classification table styled like an F1 timing screen.
 * Clicking a row selects that driver for lap/strategy analysis.
 */
export default function Leaderboard({
  results,
  selected,
  onSelect,
}: {
  results: DriverResult[];
  selected: string | null;
  onSelect: (code: string) => void;
}) {
  return (
    <Panel title="Classification">
      <table className="w-full font-mono text-sm">
        <thead>
          <tr className="text-neutral-600 text-xs">
            <th className="text-left pb-2 w-10">POS</th>
            <th className="text-left pb-2">DRIVER</th>
            <th className="text-left pb-2 hidden sm:table-cell">TEAM</th>
            <th className="text-right pb-2">PTS</th>
          </tr>
        </thead>
        <tbody>
          {results.map((r) => (
            <tr
              key={r.driver_code}
              onClick={() => onSelect(r.driver_code)}
              className={`cursor-pointer border-t border-edge/60 transition-colors hover:bg-edge/40 ${
                selected === r.driver_code ? "bg-edge/60" : ""
              }`}
            >
              <td className="py-1.5 text-neutral-400">{r.position ?? "—"}</td>
              <td className="py-1.5">
                <span
                  className="inline-block w-1 h-3 mr-2 rounded-sm align-middle"
                  style={{ backgroundColor: r.team_color ?? "#666" }}
                  aria-hidden
                />
                <span className="text-neutral-100">{r.driver_code}</span>
              </td>
              <td className="py-1.5 text-neutral-500 hidden sm:table-cell">{r.team}</td>
              <td className="py-1.5 text-right text-neutral-300">{r.points ?? 0}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}
