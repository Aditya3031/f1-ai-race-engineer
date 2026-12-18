"use client";

/** RACE view: everything about the Grand Prix as a whole, two panels wide. */
import ActualStrategiesPanel from "@/components/ActualStrategiesPanel";
import ChampionshipPanel from "@/components/ChampionshipPanel";
import RaceReplayPanel from "@/components/RaceReplayPanel";
import ResultsForecastPanel from "@/components/ResultsForecastPanel";
import StrategySplitsPanel from "@/components/StrategySplitsPanel";
import { useDashboard } from "@/components/dashboard/DashboardContext";

export default function RacePage() {
  const d = useDashboard();

  if (d.round === null) {
    return (
      <div className="space-y-4">
        <div className="brackets border border-edge bg-panel/60 p-12 text-center font-mono text-xs uppercase tracking-[0.25em] text-neutral-600">
          Pick a Grand Prix above for the race view — season outlook below
        </div>
        <ChampionshipPanel year={d.year} />
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
      <ResultsForecastPanel forecast={d.forecast} status={d.forecastStatus} results={d.results} />
      <div className="space-y-4">
        <StrategySplitsPanel forecast={d.splits} status={d.splitsStatus} />
        <ActualStrategiesPanel
          data={d.stints}
          status={d.stintsStatus}
          selected={d.driver}
          onSelect={d.setDriver}
        />
      </div>
      <div className="xl:col-span-2">
        <RaceReplayPanel data={d.replay} status={d.replayStatus} />
      </div>
      <div className="xl:col-span-2">
        <ChampionshipPanel year={d.year} />
      </div>
    </div>
  );
}
