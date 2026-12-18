"use client";

/** DRIVER view: classification on the left, per-driver analysis on the right. */
import Leaderboard from "@/components/Leaderboard";
import LapChart from "@/components/LapChart";
import PacePanel from "@/components/PacePanel";
import QualifyingPanel from "@/components/QualifyingPanel";
import StrategyPanel from "@/components/StrategyPanel";
import { useDashboard } from "@/components/dashboard/DashboardContext";

export default function DriverPage() {
  const d = useDashboard();

  return (
    <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 items-start">
      <div className="lg:col-span-2 space-y-4">
        {d.results.length > 0 ? (
          <Leaderboard results={d.results} selected={d.driver} onSelect={d.setDriver} />
        ) : (
          <div className="brackets border border-edge bg-panel/60 p-8 text-center font-mono text-xs uppercase tracking-[0.25em] text-neutral-600">
            {d.round === null ? "Pick a Grand Prix first" : "…"}
          </div>
        )}
        {d.round !== null && (
          <QualifyingPanel year={d.year} round={d.round} results={d.results} />
        )}
      </div>
      <div className="lg:col-span-3 space-y-4">
        {d.driver && d.laps.length > 0 && <LapChart laps={d.laps} driver={d.driver} />}
        <StrategyPanel strategy={d.strategy} tyres={d.tyres} undercut={d.undercut} />
        <PacePanel pace={d.pace} />
      </div>
    </div>
  );
}
