"use client";

/** TELEMETRY view: the duel and the lap replay instruments, side by side. */
import DuelPanel from "@/components/DuelPanel";
import TelemetryChart from "@/components/TelemetryChart";
import TrackMap from "@/components/TrackMap";
import { useDashboard } from "@/components/dashboard/DashboardContext";

export default function TelemetryPage() {
  const d = useDashboard();

  if (d.round === null) {
    return (
      <div className="brackets border border-edge bg-panel/60 p-16 text-center font-mono text-xs uppercase tracking-[0.25em] text-neutral-600">
        Pick a season and Grand Prix to begin
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {d.results.length > 0 && <DuelPanel year={d.year} round={d.round} results={d.results} />}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
        <TrackMap data={d.telemetry} loading={d.telStatus} />
        {d.telemetry && <TelemetryChart data={d.telemetry} />}
      </div>
    </div>
  );
}
