"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { fetchRaceIndex } from "@/lib/replay/data";
import type { RaceIndexEntry } from "@/lib/replay/types";

export default function RacePicker() {
  const [races, setRaces] = useState<RaceIndexEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { fetchRaceIndex().then((r) => setRaces([...r].sort((a, b) => b.year - a.year || b.round - a.round))).catch(() => setFailed(true)); }, []);
  return (
    <main className="mx-auto min-h-screen max-w-5xl px-5 py-10 sm:py-16">
      <Link href="/dashboard" className="text-sm text-neutral-400 hover:text-white">Back to the pit wall</Link>
      <h1 className="mt-6 font-display text-5xl font-black sm:text-7xl">Race replays</h1>
      <p className="mt-3 max-w-xl text-lg text-neutral-400">Real races rebuilt in 3D from F1&apos;s own timing and position data. Pick one and the cameras follow the action, or take over and follow any driver.</p>
      {failed && <p className="mt-10 text-neutral-300">The race list could not be loaded. Check your connection and reload the page.</p>}
      <ul className="mt-10 divide-y divide-edge border-y border-edge">
        {races?.map((r) => (
          <li key={`${r.year}-${r.round}`}>
            <Link href={`/replay?year=${r.year}&round=${r.round}`} className="group grid grid-cols-[4.5rem_1fr] items-baseline gap-x-5 py-5 hover:bg-white/5 sm:grid-cols-[6rem_1fr_auto] sm:px-3">
              <span className="font-display text-3xl font-bold tabular-nums text-neutral-500 group-hover:text-signal">{r.year}</span>
              <span className="font-display text-3xl font-bold leading-tight">{r.event_name}</span>
              <span className="col-start-2 text-neutral-400 sm:col-start-3 sm:text-right">{r.circuit_name}, {r.laps} laps{r.wet ? ", wet" : ""}{r.winner ? <><br className="hidden sm:inline" /><span className="sm:hidden">. </span>Won by {r.winner}</> : null}</span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-8 max-w-xl text-sm text-neutral-500">Position data exists from 2023 onwards. A desktop or laptop with a graphics chip gives the best picture; phones use a lighter setting.</p>
    </main>
  );
}
