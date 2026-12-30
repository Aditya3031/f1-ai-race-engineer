/** Shapes of the files under /replay (see backend/app/services/replay). */

export type TrackStatus = "GRID" | "GREEN" | "YELLOW" | "SC" | "VSC" | "RED" | "FINISHED";
export type Gap = number | string | null;

export interface Stint { from: number; to: number; compound: string; age: number }
export interface PitStop { t: number; lap: number | null; lane_s: number | null; stop_s: number | null }

export interface ReplayDriver {
  number: number;
  code: string;
  name: string;
  team: string;
  color: string;
  grid: number | null;
  result: number | null;
  laps: number | null;
  status: "FIN" | "DNF" | "DNS" | "DSQ";
  /** race clock at the start of each lap, then at the last line crossing */
  lap_start: number[];
  lap_first: number | null;
  sectors: (number | null)[][];
  stints: Stint[];
  pits: PitStop[];
  positions: [number, number][];
  gaps: [number, Gap, Gap][];
}

export interface Overtake { t: number; by: number; on: number; pos: number | null; kind: "track" | "start" | "pit" | "neutral" }
export interface Battle { t0: number; t1: number; ahead: number; behind: number; pos: number; min_gap: number }
export interface RaceMessage { t: number; lap: number | null; flag: string | null; category: string | null; text: string }

export interface Manifest {
  format: number;
  year: number;
  round: number;
  event_name: string;
  session_key: number;
  circuit: number;
  circuit_name: string;
  start_epoch: number;
  t_min: number;
  t_max: number;
  chunk_s: number;
  chunks: number;
  total_laps: number;
  drivers: ReplayDriver[];
  status: [number, TrackStatus][];
  pauses: [number, number][];
  overtakes: Overtake[];
  battles: Battle[];
  /** [t, share of field on wet tyres, raining] */
  wetness: [number, number, number][];
  /** [t, air, track, humidity, rain, wind m/s, wind deg] */
  weather: [number, number, number, number, number, number, number][];
  /** hourly cloud cover, [t, %], from the Open-Meteo archive when available */
  clouds?: [number, number][];
  messages: RaceMessage[];
  /** team pit boxes: [team, metres along the pit lane, recorded stops that agree] */
  boxes?: [string, number, number][];
  source: string;
  accuracy?: { crossings: number; used: number; before_median_s: number; before_p95_s: number; after_median_s: number; after_p95_s: number };
}

export interface CircuitFile {
  key: number;
  name: string;
  lat: number;
  lon: number;
  north_deg: number;
  step_m: number;
  altitude_m: number;
  /** height of the sea above the lowest point of the road, where there is a sea */
  sea_m?: number;
  /** stretches of road underneath buildings, metres from the finish line */
  tunnels?: [number, number][];
  centre_cm: number[];
  z_cm: number[];
  left_cm: number[];
  right_cm: number[];
  line_cm: number[];
  line_length_m: number;
  pit_cm: number[] | null;
  pit_z_cm: number[] | null;
  terrain: { n: number; size_m: number; centre_m: [number, number]; z_dm: number[] };
  buildings: { k: "building" | "house" | "grandstand" | "pit"; p: number[]; h: number | null; n?: string; /** colour of the roof on the aerial photograph */ c?: number; /** the road runs underneath: 1 a building, 2 a bridge */ o?: 1 | 2 }[];
  areas: { k: "wood" | "scrub" | "water" | "gravel" | "paved" | "grass" | "farmland" | "urban" | "city" | "sea" | /** seen on an aerial photograph, painted last and in this order */ "lawn" | "tarmac"; p: number[]; /** its water level, m */ z?: number }[];
  lines: { k: "barrier" | "raceway" | "kart" | "major" | "road" | "minor" | "track"; p: number[]; w?: number; b?: number }[];
  accuracy: { map_match_median_m: number; map_match_p90_m: number; width_source: "satellite" | "nominal"; /** where the middle of the road comes from */ road_source?: "photo" | "map" | "recorded"; line_to_centre_median_m?: number; roadside?: { share: number; rows: number; fir?: number } };
  credits: string[];
  /** trees seen on an aerial photograph: x, y, height (all in dm), 1 for a palm */
  trees?: number[];
  /** the circuit has surroundings of its own under /replay/places; x0 y0 x1 y1 of its ground pictures, m */
  own?: { ground?: [number, number, number, number]; paint?: [number, number, number, number]; /** colours of the paint, linear */ tones?: number[][]; /** has structures of its own */ parts?: number; /** the land's colour at the picture's edge, linear */ rim?: number[] };
}

export interface RaceIndexEntry { year: number; round: number; event_name: string; circuit: number; circuit_name: string; laps: number; winner: string | null; wet: boolean }
