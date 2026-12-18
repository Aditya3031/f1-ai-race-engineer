"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { RaceReplayResponse } from "@/lib/api";
import Panel from "./Panel";

const SIZE = 420;
const R = 165;
const CX = SIZE / 2;
const CY = SIZE / 2;
const SPEEDS = [30, 60, 120, 240];

/** Race progress in laps (e.g. 23.4) at wall-clock second T. */
function progressAt(clocks: number[], t: number): number {
  if (t <= 0) return 0;
  const last = clocks[clocks.length - 1];
  if (t >= last) return clocks.length;
  let lo = -1;
  let hi = clocks.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (clocks[mid] <= t) lo = mid;
    else hi = mid;
  }
  const start = lo >= 0 ? clocks[lo] : 0;
  return lo + 1 + (t - start) / (clocks[hi] - start);
}

/**
 * Full-field replay on a timing ring: each dot is a car, its angle is the
 * position within the current lap, laps completed separate the leaders from
 * the lapped. Pure timing data — works instantly for any completed race.
 */
export default function RaceReplayPanel({
  data,
  status,
}: {
  data: RaceReplayResponse | null;
  status: string | null;
}) {
  const [clock, setClock] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speedIdx, setSpeedIdx] = useState(1);
  const rafRef = useRef(0);
  const lastRef = useRef<number | null>(null);

  const raceEnd = useMemo(
    () => Math.max(1, ...(data?.drivers.map((d) => d.clocks[d.clocks.length - 1] ?? 0) ?? [1])),
    [data]
  );

  useEffect(() => {
    setClock(0);
    setPlaying(false);
  }, [data]);

  useEffect(() => {
    if (!playing || !data) return;
    const step = (ts: number) => {
      const dt = lastRef.current === null ? 0 : (ts - lastRef.current) / 1000;
      lastRef.current = ts;
      setClock((c) => Math.min(c + dt * SPEEDS[speedIdx], raceEnd));
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafRef.current);
      lastRef.current = null;
    };
  }, [playing, speedIdx, raceEnd, data]);

  if (!data) {
    return (
      <Panel title="Race Replay">
        <p className="text-sm text-neutral-500">{status ?? "Available once the race has been run."}</p>
      </Panel>
    );
  }

  const standings = data.drivers
    .map((d) => ({ d, p: progressAt(d.clocks, clock) }))
    .sort((a, b) => b.p - a.p);
  const leaderLap = Math.min(Math.floor(standings[0]?.p ?? 0) + 1, data.total_laps);

  return (
    <Panel title={`Race Replay — ${data.event_name}`}>
      <div className="flex flex-wrap items-center gap-3 mb-2 font-mono text-xs">
        <span className="text-neutral-100">
          LAP {leaderLap}/{data.total_laps}
        </span>
        <span className="text-neutral-600">{(clock / 60).toFixed(1)} min race time</span>
        <span className="ml-auto flex items-center gap-2">
          <button
            onClick={() => setSpeedIdx((i) => (i + 1) % SPEEDS.length)}
            className="border border-edge px-1.5 py-0.5 text-neutral-300 hover:border-neutral-500"
          >
            {SPEEDS[speedIdx]}×
          </button>
          <button
            onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? "Pause replay" : "Play replay"}
            className="border border-edge px-1.5 py-0.5 text-neutral-300 hover:border-neutral-500 w-8"
          >
            {playing ? "❚❚" : "▶"}
          </button>
        </span>
      </div>

      <input
        type="range"
        min={0}
        max={raceEnd}
        step={raceEnd / 500}
        value={clock}
        onChange={(e) => setClock(Number(e.target.value))}
        className="w-full accent-[#e10600] mb-2"
      />

      <div className="grid lg:grid-cols-[1fr_130px] gap-3 items-start">
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="w-full max-w-[440px] mx-auto">
          {/* the lap ring */}
          <circle cx={CX} cy={CY} r={R} fill="none" stroke="#1a1a24" strokeWidth={16} />
          <circle cx={CX} cy={CY} r={R} fill="none" stroke="#4a4a5c" strokeWidth={1.2} />
          {/* start/finish at 12 o'clock */}
          <line x1={CX} y1={CY - R - 11} x2={CX} y2={CY - R + 11} stroke="#e8e8e8" strokeWidth={2.5} />
          {standings.map(({ d, p }, rank) => {
            const angle = (p % 1) * 2 * Math.PI - Math.PI / 2;
            const x = CX + R * Math.cos(angle);
            const y = CY + R * Math.sin(angle);
            const leader = rank === 0;
            return (
              <g key={d.driver_code}>
                <circle
                  cx={x}
                  cy={y}
                  r={leader ? 8 : 6.5}
                  fill={d.team_color ?? "#666"}
                  stroke={leader ? "#fff" : "#0a0a0f"}
                  strokeWidth={leader ? 2 : 1}
                  opacity={0.95}
                />
                {rank < 3 && (
                  <text
                    x={x}
                    y={y - 11}
                    textAnchor="middle"
                    fontSize={9}
                    fontFamily="monospace"
                    className="fill-neutral-300"
                  >
                    {d.driver_code}
                  </text>
                )}
              </g>
            );
          })}
          <text
            x={CX}
            y={CY + 4}
            textAnchor="middle"
            fontSize={30}
            fontFamily="monospace"
            fontWeight="bold"
            className="fill-neutral-200"
          >
            L{leaderLap}
          </text>
        </svg>

        {/* live tower */}
        <div className="font-mono text-[11px] space-y-0.5 max-h-[380px] overflow-y-auto">
          {standings.map(({ d, p }, rank) => (
            <div key={d.driver_code} className="flex items-center gap-1.5">
              <span className="text-neutral-600 w-5 text-right">{rank + 1}</span>
              <span className="w-1 h-3" style={{ backgroundColor: d.team_color ?? "#666" }} />
              <span className="text-neutral-300">{d.driver_code}</span>
              <span className="text-neutral-600 ml-auto">
                {rank === 0 ? `L${Math.floor(p) + (p >= data.total_laps ? 0 : 1)}` : `-${(standings[0].p - p).toFixed(1)}L`}
              </span>
            </div>
          ))}
        </div>
      </div>
    </Panel>
  );
}
