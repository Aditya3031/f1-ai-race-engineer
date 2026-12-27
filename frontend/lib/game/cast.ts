/** The game's field in the shape the scene already understands: who races, in which colours, and whose garage is where. */
import type { Manifest, ReplayDriver } from "@/lib/replay/types";
import type { CircuitFacts } from "./circuits";
import { SEASON, TEAMS, teamOf, type Racer } from "./teams";

export function castOf(f: CircuitFacts, field: Racer[], epoch: number): Manifest {
  const drivers = field.map((r, i): ReplayDriver => ({
    number: r.number, code: r.code, name: r.name, team: r.team, color: teamOf(r.team).color, grid: i + 1, result: null, laps: null, status: "FIN",
    lap_start: [], lap_first: null, sectors: [], stints: [], pits: [], positions: [], gaps: [],
  }));
  return {
    format: 0, year: SEASON, round: 0, event_name: f.event, session_key: 0, circuit: f.key, circuit_name: f.place, start_epoch: epoch, t_min: 0, t_max: 1e9, chunk_s: 1e9, chunks: 0,
    total_laps: f.laps, drivers, status: [[0, "GREEN"]], pauses: [], overtakes: [], battles: [], wetness: [], weather: [], messages: [],
    boxes: TEAMS.map((t, k) => [t.name, f.box + f.boxGap * k, 1]), source: "game",
  };
}
