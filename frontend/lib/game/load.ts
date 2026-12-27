/** Fetches a circuit and works out everything the simulation needs from it. The last one is kept. */
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { Track } from "./track";

let kept: { key: number; track: Promise<Track> } | null = null;
export function loadTrack(key: number): Promise<Track> {
  if (kept?.key === key) return kept.track;
  const track = (async () => {
    const res = await fetch(`/replay/circuits/${key}.json.gz`);
    if (!res.ok) throw new Error(`The circuit could not be loaded (${res.status}). Check your connection and try again.`);
    return new Track(JSON.parse(new TextDecoder().decode(await gunzip(await res.arrayBuffer()))) as CircuitFile);
  })();
  kept = { key, track };
  track.catch(() => { if (kept?.track === track) kept = null; });
  return track;
}
